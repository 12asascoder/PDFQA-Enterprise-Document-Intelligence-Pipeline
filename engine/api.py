"""HTTP API and product page."""

from __future__ import annotations

import logging
import re
import shutil
import threading
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit

import fitz
from fastapi import FastAPI, HTTPException, Query, Request, Response, UploadFile
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from config import CONFIG, PROJECT_ROOT, PipelineConfig
from engine.analytics import analyse
from engine.ingest import KINDS, Ingestor
from engine.models import Models
from engine.search import Search
from engine.store import Store
from engine.vectors import VectorIndex

logger = logging.getLogger(__name__)
WEB, SAMPLES = PROJECT_ROOT / "web", PROJECT_ROOT / "samples"


class SearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    limit: int = Field(8, ge=1, le=20)
    doc_ids: list[int] | None = Field(None, max_length=50)


def create_app(cfg: PipelineConfig = CONFIG, models: Models | None = None) -> FastAPI:
    cfg.ensure_directories()
    store = Store(cfg.db_path)
    models = models or Models(cfg)
    index = VectorIndex(cfg.index_path, cfg.embedding_dims, store)
    ingestor, search = Ingestor(cfg, store, index, models), Search(store, index, models)

    def warm():
        try:
            models.ensure()
        except Exception:
            logger.exception("Could not load the search models")

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        threading.Thread(target=warm, daemon=True).start()
        ingestor.start()
        yield
        ingestor.stop()
        index.save()

    app = FastAPI(title="PDFQA", version="2.0.0", lifespan=lifespan)
    app.state.ingestor = ingestor
    app.add_middleware(GZipMiddleware, minimum_size=2000)

    @app.middleware("http")
    async def same_origin(request: Request, call_next):
        """Other websites must not be able to change this library through the visitor's browser."""
        origin = request.headers.get("origin")
        if request.method not in ("GET", "HEAD") and origin and urlsplit(origin).netloc != request.headers.get("host"):
            return JSONResponse({"detail": "Requests from other sites are not allowed."}, 403)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    def document(doc_id: int) -> dict:
        doc = store.one("SELECT * FROM documents WHERE id=?", (doc_id,))
        if not doc:
            raise HTTPException(404, "That document is no longer in the library.")
        return doc

    # -- library ---------------------------------------------------------------
    @app.get("/api/status")
    def status():
        by = {r["status"]: r["n"] for r in store.all("SELECT status, count(*) n FROM documents GROUP BY status")}
        return {"documents": sum(by.values()), "ready": by.get("ready", 0), "failed": by.get("failed", 0),
                "active": sum(by.get(s, 0) for s in ("queued", "reading", "indexing")),
                "passages": len(index), "models": models.state, "model_error": models.error,
                "scans": bool(shutil.which("tesseract")), "samples": len(list(SAMPLES.glob("*.txt")))}

    @app.get("/api/documents")
    def documents(limit: int = Query(50, ge=1, le=200), before: int | None = None):
        return store.documents(limit, before)

    @app.post("/api/documents", status_code=202)
    def upload(files: list[UploadFile]):
        if len(files) > cfg.max_upload_files:
            raise HTTPException(413, f"Add up to {cfg.max_upload_files} files at a time.")
        out = []
        for f in files:
            name = Path((f.filename or "document.pdf").replace("\\", "/")).name[:200]
            suffix = Path(name).suffix.lower()
            if suffix not in KINDS:
                out.append({"name": name, "error": "Only PDF and text files can be added."})
                continue
            target, size = cfg.files_dir / f"{uuid.uuid4().hex}{suffix}", 0
            with open(target, "wb") as fh:
                while block := f.file.read(1 << 20):
                    size += len(block)
                    if size > cfg.max_file_size_bytes:
                        break
                    fh.write(block)
            if size > cfg.max_file_size_bytes or not size:
                target.unlink()
                out.append({"name": name, "error": "The file is empty." if not size else
                            f"Larger than {cfg.max_file_size_bytes >> 20} MB."})
                continue
            doc_id, created = ingestor.add(target, name)
            if not created:
                target.unlink()
            out.append({"name": name, "id": doc_id, "duplicate": not created})
        return out

    @app.post("/api/samples", status_code=202)
    def samples():
        added = [ingestor.add(p)[1] for p in sorted(SAMPLES.glob("*.txt"), key=lambda p: p.stat().st_size)]
        return {"added": sum(added)}

    @app.post("/api/documents/{doc_id}/retry", status_code=202)
    def retry(doc_id: int):
        document(doc_id)
        if not ingestor.retry(doc_id):
            raise HTTPException(409, "Only documents that failed can be retried.")
        return {"id": doc_id}

    @app.delete("/api/documents/{doc_id}", status_code=204)
    def delete(doc_id: int):
        document(doc_id)
        ingestor.delete(doc_id)

    @app.get("/api/documents/{doc_id}/file")
    def original(doc_id: int):
        doc = document(doc_id)
        if not Path(doc["path"]).exists():
            raise HTTPException(404, "The original file has been moved or deleted.")
        return FileResponse(doc["path"], filename=doc["name"], content_disposition_type="inline",
                            media_type="application/pdf" if doc["kind"] == "pdf" else "text/plain; charset=utf-8")

    # -- search ------------------------------------------------------------------
    @app.post("/api/search")
    def run_search(req: SearchRequest):
        if not req.query.strip():
            raise HTTPException(422, "Type a question first.")
        if models.state != "ready":
            raise HTTPException(503, f"The search model could not load: {models.error}" if models.state == "failed"
                                else "The search model is still loading. Try again in a moment.")
        return search(req.query.strip(), req.limit, req.doc_ids)

    @app.get("/api/analysis")
    def analysis(topic: list[str] = Query(min_length=1, max_length=3)):
        """How up to three topics are covered across the library."""
        return [analyse(store, t.strip()[:80]) for t in topic]

    def passage_row(pid: int) -> dict:
        row = store.passages([pid]).get(pid)
        if not row:
            raise HTTPException(404, "That passage is no longer in the library.")
        return row

    @app.get("/api/passages/{pid}")
    def passage(pid: int):
        row = passage_row(pid)
        near = store.all("SELECT ord, text FROM passages WHERE doc_id=? AND ord IN (?,?)",
                         (row["doc_id"], row["ord"] - 1, row["ord"] + 1))
        row["before"] = next((n["text"] for n in near if n["ord"] < row["ord"]), "")
        row["after"] = next((n["text"] for n in near if n["ord"] > row["ord"]), "")
        row["entities"] = store.all("SELECT e.id, e.name, e.type FROM mentions m JOIN entities e ON e.id=m.entity_id "
                                    "WHERE m.passage_id=? LIMIT 20", (pid,))
        return row

    @app.get("/api/passages/{pid}/page.png")
    def page_image(pid: int):
        """The source page, with the passage marked."""
        row = passage_row(pid)
        doc = document(row["doc_id"])
        if doc["kind"] != "pdf" or not Path(doc["path"]).exists():
            raise HTTPException(404, "There is no page image for this document.")
        with fitz.open(doc["path"]) as pdf:
            page = pdf[row["page"] - 1]
            for line in (s.strip() for s in row["text"].split("\n")):
                if len(line) > 12 and "|" not in line:
                    if quads := page.search_for(line, quads=True)[:2]:
                        mark = page.add_highlight_annot(quads)
                        mark.set_colors(stroke=(1, 0.88, 0.4))
                        mark.update()
            zoom = min(2.0, 1400 / max(page.rect.width, 1))
            png = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False).tobytes("png")
        return Response(png, media_type="image/png", headers={"Cache-Control": "private, max-age=3600"})

    @app.get("/api/map")
    def scene_map():
        return {"points": search.map()["points"]}

    # -- names ---------------------------------------------------------------------
    @app.get("/api/entities")
    def entities(type: str | None = None, q: str = "", limit: int = Query(40, ge=1, le=100)):
        like = "%" + re.sub(r"([\\%_])", r"\\\1", q) + "%"
        return store.all(
            "SELECT e.id, e.name, e.type, count(*) passages, count(DISTINCT p.doc_id) documents "
            "FROM entities e JOIN mentions m ON m.entity_id=e.id JOIN passages p ON p.id=m.passage_id "
            "WHERE (? IS NULL OR e.type=?) AND e.name LIKE ? ESCAPE '\\' "
            "GROUP BY e.id ORDER BY documents DESC, passages DESC LIMIT ?", (type, type, like, limit))

    @app.get("/api/entities/{eid}")
    def entity(eid: int):
        row = store.one("SELECT * FROM entities WHERE id=?", (eid,))
        if not row:
            raise HTTPException(404, "That name is no longer in the library.")
        row["linked"] = store.all(
            "SELECT e.id, e.name, e.type, count(*) together FROM mentions a "
            "JOIN mentions b ON b.passage_id=a.passage_id AND b.entity_id<>a.entity_id "
            "JOIN entities e ON e.id=b.entity_id WHERE a.entity_id=? GROUP BY e.id ORDER BY together DESC LIMIT 14",
            (eid,))
        row["passages"] = store.all(
            "SELECT p.id, p.page, substr(p.text,1,220) text, d.name FROM mentions m JOIN passages p ON p.id=m.passage_id "
            "JOIN documents d ON d.id=p.doc_id WHERE m.entity_id=? LIMIT 6", (eid,))
        return row

    app.mount("/", StaticFiles(directory=WEB, html=True), name="web")
    return app
