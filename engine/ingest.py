"""Reads queued documents: check, extract pages in parallel, split, embed, index.

Each document becomes searchable as soon as it finishes, and each batch of pages is
a checkpoint, so stopping the process never costs more than the batch in flight.
"""

from __future__ import annotations

import json
import logging
import multiprocessing
import re
import shutil
import threading
import time
from collections import Counter
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

import numpy as np

from cleaner.text_cleaner import TextCleaner
from config import PipelineConfig
from engine.models import Models
from engine.store import STOPWORDS, Store
from engine.vectors import VectorIndex
from extraction.metadata_extractor import MetadataExtractor
from extraction.pages import extract_range
from utils.file_utils import compute_sha256
from validation.validator import DocumentValidator

logger = logging.getLogger(__name__)
PAGE_BREAK = "\ue000"  # private-use character, untouched by the cleaner
KINDS = {".pdf": "pdf", ".txt": "txt"}


class Unreadable(Exception):
    """A document problem worth telling the user about, in their words."""


def split(text: str, size: int, overlap: int) -> list[str]:
    """Split on line or sentence ends, repeating a little text between neighbours."""
    text = re.sub(r"^-{5,}$\n?", "", text, flags=re.M).strip()
    text = re.sub(r"\|(?:[ \t]*\|)+", "|", text)  # empty table cells
    out, start = [], 0
    while start < len(text):
        end = min(start + size, len(text))
        if end < len(text):
            cut = max(text.rfind("\n", start + size // 2, end), text.rfind(". ", start + size // 2, end),
                      text.rfind(" ", start + size * 3 // 4, end) if "\n" not in text[start + size // 2:end] else -1)
            end = cut + 1 if cut > 0 else end
        piece = text[start:end].strip()
        if len(re.findall(r"\w", piece)) > 15:
            out.append(piece)
        if end >= len(text):
            break
        nxt = end - overlap
        gap = re.search(r"\s", text[nxt:end])
        start = max(nxt + gap.end() if gap else end, start + 1)
    return out


def topics(text: str, n: int = 5) -> list[str]:
    words = re.findall(r"\b[a-z]{5,20}\b", text.lower())
    skip = STOPWORDS | {"their", "these", "those", "about", "which", "other", "through", "across", "including",
                        "within", "table", "report", "based", "there", "would", "could", "should", "pages"}
    return [w for w, _ in Counter(w for w in words if w not in skip).most_common(n)]


class Ingestor:
    def __init__(self, cfg: PipelineConfig, store: Store, index: VectorIndex, models: Models) -> None:
        self.cfg, self.store, self.index, self.models = cfg, store, index, models
        self._wake, self._stop, self._lock_file = threading.Event(), threading.Event(), None
        self._pool: ProcessPoolExecutor | None = None
        self._thread: threading.Thread | None = None

    # -- adding files ----------------------------------------------------------
    def add(self, path: Path, name: str | None = None) -> tuple[int, bool]:
        path = path.resolve()
        doc_id, created = self.store.add_document(
            name or path.name, compute_sha256(path), KINDS[path.suffix.lower()], path, path.stat().st_size)
        self._wake.set()
        return doc_id, created

    def retry(self, doc_id: int) -> bool:
        with self.store.transaction() as db:
            changed = db.execute("UPDATE documents SET status='queued', error='', done=0 "
                                 "WHERE id=? AND status='failed'", (doc_id,)).rowcount
            # Pages that came back empty may work now (for example, once OCR is installed).
            db.execute("DELETE FROM pages WHERE doc_id=? AND method='empty'", (doc_id,))
        self._wake.set()
        return changed > 0

    def delete(self, doc_id: int) -> bool:
        doc = self.store.one("SELECT path FROM documents WHERE id=?", (doc_id,))
        if not doc:
            return False
        self.index.replace(self.store.delete(doc_id), [])
        path = Path(doc["path"])
        if path.parent == self.cfg.files_dir.resolve():  # only copies we made, never the user's files
            path.unlink(missing_ok=True)
        return True

    # -- running ---------------------------------------------------------------
    def acquire(self) -> bool:
        """Only one process may work the queue; a second one just adds to it."""
        try:
            import fcntl
        except ImportError:  # ponytail: no lock on Windows; run one instance there, or use msvcrt.locking
            return True
        self._lock_file = open(self.cfg.storage_data_dir / "ingest.lock", "w")
        try:
            fcntl.flock(self._lock_file, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return True
        except OSError:
            return False

    def start(self) -> None:
        if self.acquire():
            self.store.requeue_interrupted()
            self._thread = threading.Thread(target=self._run, name="ingest", daemon=True)
            self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._wake.set()
        if self._pool:
            self._pool.shutdown(wait=False, cancel_futures=True)
        if self._thread:
            self._thread.join(timeout=20)
        if self._lock_file:
            self._lock_file.close()

    def _run(self) -> None:
        while not self._stop.is_set():
            self._wake.clear()
            if not self.drain():
                self._wake.wait(timeout=3)  # also notices files queued by the command line

    def drain(self) -> int:
        count = 0
        while not self._stop.is_set() and (doc := self.store.claim()):
            self.process(doc)
            count += 1
        if count:
            self.index.save()
        return count

    def process(self, doc: dict) -> None:
        started = time.time()
        try:
            pages = self._read(doc)
            if pages is not None:
                self._index(doc, pages, started)
        except Unreadable as exc:
            self.store.update(doc["id"], status="failed", error=str(exc))
        except Exception as exc:
            if self._stop.is_set():
                return  # left as 'reading' or 'indexing'; the next start requeues it
            logger.exception("Could not process %s", doc["name"])
            self.store.update(doc["id"], status="failed", error=f"{type(exc).__name__}: {exc}")

    # -- step 1: pages ---------------------------------------------------------
    def _read(self, doc: dict) -> list[str] | None:
        path, doc_id = Path(doc["path"]), doc["id"]
        if not path.exists():
            raise Unreadable("The file has been moved or deleted. Add it again.")
        if doc["kind"] == "txt":
            text = path.read_text("utf-8", errors="replace")
            header = re.match(r"--- Document Metadata ---\n(.*?)--- End Metadata ---\n", text, re.S)
            fields = dict(re.findall(r"^(Title|Author): (.+)$", header[1], re.M)) if header else {}
            self.store.update(doc_id, title=fields.get("Title", ""), author=fields.get("Author", ""))
            return [text[header.end():] if header else text]

        check = DocumentValidator(self.cfg).validate(path)
        if not check.passed:
            raise Unreadable(". ".join(c.message for c in check.failed_checks))
        meta = MetadataExtractor().extract(path)
        self.store.update(doc_id, title=meta.title, author=meta.author, pages=meta.page_count, total=meta.page_count)
        have = {r["page"] for r in self.store.all("SELECT page FROM pages WHERE doc_id=?", (doc_id,))}
        todo = [p for p in range(meta.page_count) if p not in have]
        if todo:
            if self._pool is None:
                self._pool = ProcessPoolExecutor(self.cfg.worker_count, multiprocessing.get_context("spawn"))
            step = self.cfg.pages_per_task
            futures = [self._pool.submit(extract_range, self.cfg, str(path), todo[i:i + step])
                       for i in range(0, len(todo), step)]
            try:
                for f in as_completed(futures):
                    if not self.store.save_pages(doc_id, f.result()):
                        return None  # deleted while reading
            except BaseException:
                self._pool.shutdown(wait=False, cancel_futures=True)  # a broken pool cannot be reused
                self._pool = None
                raise
            finally:
                for f in futures:
                    f.cancel()
        rows = self.store.all("SELECT text, method FROM pages WHERE doc_id=? ORDER BY page", (doc_id,))
        methods = Counter(r["method"] for r in rows)
        self.store.update(doc_id, ocr_pages=methods["ocr"], empty_pages=methods["empty"])
        if methods["empty"] == len(rows):
            raise Unreadable("No text found on any page." if shutil.which("tesseract") else
                             "These pages are scans, and reading scans needs Tesseract. Install it, then retry.")
        return [r["text"] for r in rows]

    # -- step 2: passages --------------------------------------------------------
    def _index(self, doc: dict, pages: list[str], started: float) -> None:
        text = TextCleaner(self.cfg).clean(f"\n{PAGE_BREAK}\n".join(pages), pages)
        passages = []
        for number, page in enumerate(text.split(PAGE_BREAK), 1):
            for piece in split(page, self.cfg.chunk_chars, self.cfg.chunk_overlap_chars):
                passages.append((number if doc["kind"] == "pdf" else 0, piece))
        if not passages:
            raise Unreadable("No readable text found.")
        self.store.update(doc["id"], status="indexing", done=0, total=len(passages))
        vectors = []
        for i in range(0, len(passages), 64):
            if self._stop.is_set():
                return
            vectors.append(self.models.embed([t for _, t in passages[i:i + 64]]))
            if not self.store.update(doc["id"], done=min(i + 64, len(passages))):
                return  # deleted while indexing
        swapped = self.store.replace_passages(
            doc["id"], passages, np.concatenate(vectors), self.models.entities([t for _, t in passages]),
            status="ready", topics=json.dumps(topics(text)), seconds=round(time.time() - started, 1))
        if swapped:
            self.index.replace(*swapped)
            logger.info("Ready: %s (%d passages, %.1fs)", doc["name"], len(passages), time.time() - started)
