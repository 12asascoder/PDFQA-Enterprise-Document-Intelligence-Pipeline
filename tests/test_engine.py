"""End-to-end checks of the engine and API, with small stand-ins for the ML models."""

import dataclasses
import hashlib
import re
import time

import fitz
import numpy as np
import pytest
from fastapi.testclient import TestClient

from config import PipelineConfig
from engine.api import create_app
from engine.ingest import split


class FakeModels:
    """Hashed bag of words: texts that share words end up close together."""

    state, error = "ready", ""

    def ensure(self): ...

    def embed_query(self, text):
        v = np.full(384, 1e-3, np.float32)
        for w in re.findall(r"\w+", text.lower()):
            v[int(hashlib.md5(w.encode()).hexdigest(), 16) % 384] += 1
        return v / np.linalg.norm(v)

    def embed(self, texts):
        return np.array([self.embed_query(t) for t in texts])

    def rerank(self, query, texts):
        q = set(re.findall(r"\w+", query.lower()))
        return [float(len(q & set(re.findall(r"\w+", t.lower())))) for t in texts]

    def entities(self, texts):
        return [{(n, "ORG") for n in ("Acme", "Globex") if n in t} for t in texts]


def pdf(path, pages):
    doc = fitz.open()
    for text in pages:
        doc.new_page().insert_textbox((60, 60, 540, 780), text, fontsize=11)
    doc.save(path)
    return path


PAGES = [
    "Acme and Globex signed a supply agreement for recycled aluminium in the northern region.",
    "Water consumption fell by nineteen percent after the cooling towers were replaced.",
    "The board approved a dividend and thanked every employee for a difficult year.",
]


@pytest.fixture
def cfg(tmp_path):
    return dataclasses.replace(PipelineConfig(), storage_data_dir=tmp_path / "data", logs_dir=tmp_path / "logs",
                               worker_count=2, pages_per_task=1, virus_scan_enabled=False)


def wait(client, timeout=60):
    end = time.time() + timeout
    while client.get("/api/status").json()["active"]:
        assert time.time() < end, client.get("/api/documents").json()
        time.sleep(0.05)
    return client.get("/api/documents").json()


def upload(client, path, name=None):
    return client.post("/api/documents", files=[("files", (name or path.name, path.read_bytes()))]).json()[0]


def test_upload_search_cite_and_delete(cfg, tmp_path):
    with TestClient(create_app(cfg, FakeModels())) as c:
        doc = upload(c, pdf(tmp_path / "report.pdf", PAGES))
        assert wait(c)[0]["status"] == "ready"
        assert upload(c, tmp_path / "report.pdf", "copy.pdf") == {"name": "copy.pdf", "id": doc["id"], "duplicate": True}

        found = c.post("/api/search", json={"query": "How far did water consumption fall?"}).json()
        hit = found["hits"][0]
        assert hit["page"] == 2 and "nineteen percent" in found["answer"]["text"]
        assert c.get(f"/api/passages/{hit['id']}/page.png").content.startswith(b"\x89PNG")
        scoped = c.post("/api/search", json={"query": "water", "doc_ids": [doc["id"]]}).json()
        assert scoped["hits"][0]["page"] == 2

        acme = c.get("/api/entities", params={"q": "acme"}).json()[0]
        assert c.get(f"/api/entities/{acme['id']}").json()["linked"][0]["name"] == "Globex"

        assert c.delete(f"/api/documents/{doc['id']}").status_code == 204
        assert c.post("/api/search", json={"query": "water"}).json()["hits"] == []
        assert c.get("/api/entities").json() == [] and not list(cfg.files_dir.iterdir())


def test_analysis_counts_years_figures_and_names(cfg, tmp_path):
    text = "Acme cut water use by 30 percent in 2024 and aims for half of that by 2030."
    with TestClient(create_app(cfg, FakeModels())) as c:
        upload(c, pdf(tmp_path / "a.pdf", [text, PAGES[2]]))
        upload(c, pdf(tmp_path / "b.pdf", [PAGES[0]]))
        wait(c)
        water, nothing = c.get("/api/analysis", params={"topic": ["water", "zeppelin"]}).json()
        assert {d["name"]: (d["hits"], d["total"]) for d in water["documents"]} == {"a.pdf": (1, 2), "b.pdf": (0, 1)}
        assert water["years"] == [[2024, 1], [2030, 1]]
        assert water["figures"][0]["text"] == text and water["figures"][0]["page"] == 1
        assert water["names"][0]["name"] == "Acme" and nothing["passages"] == 0
        assert c.get("/api/analysis").status_code == 422


def test_interrupted_document_resumes_from_saved_pages(cfg, tmp_path, monkeypatch):
    app = create_app(cfg, FakeModels())
    ing = app.state.ingestor
    doc_id, _ = ing.add(pdf(tmp_path / "r.pdf", PAGES))
    ing.store.claim()
    ing.store.save_pages(doc_id, [(0, "Saved before the crash, about zeppelins and airships.", "pdfplumber")])
    # a new process starts over the same data
    with TestClient(create_app(cfg, FakeModels())) as c:
        assert wait(c)[0]["status"] == "ready"
        assert "zeppelins" in c.post("/api/search", json={"query": "zeppelins"}).json()["hits"][0]["text"]
        assert c.get("/api/status").json()["passages"] == 3


def test_lost_vector_file_is_rebuilt(cfg, tmp_path):
    with TestClient(create_app(cfg, FakeModels())) as c:
        upload(c, pdf(tmp_path / "r.pdf", PAGES))
        wait(c)
    cfg.index_path.write_bytes(b"broken")
    with TestClient(create_app(cfg, FakeModels())) as c:
        assert c.get("/api/status").json()["passages"] == 3


def test_bad_files_are_explained_and_do_not_block_others(cfg, tmp_path):
    bad = tmp_path / "bad.pdf"
    bad.write_bytes(b"%PDF-1.7 not really a pdf" * 20)
    with TestClient(create_app(cfg, FakeModels())) as c:
        assert "Only PDF" in upload(c, bad, "virus.exe")["error"]
        upload(c, bad)
        upload(c, pdf(tmp_path / "good.pdf", PAGES))
        good, failed = wait(c)
        assert good["status"] == "ready" and failed["status"] == "failed" and failed["error"]
        assert c.post(f"/api/documents/{failed['id']}/retry").status_code == 202
        assert c.post(f"/api/documents/{good['id']}/retry").status_code == 409
        wait(c)


def test_other_sites_cannot_write(cfg):
    with TestClient(create_app(cfg, FakeModels())) as c:
        assert c.post("/api/samples", headers={"origin": "https://evil.example"}).status_code == 403


@pytest.mark.parametrize("query", ['"', "AND OR NOT", "a* (b", "100%", "the", "日本"])
def test_awkward_queries_are_safe(cfg, query):
    with TestClient(create_app(cfg, FakeModels())) as c:
        assert c.post("/api/search", json={"query": query}).status_code == 200


def test_split_covers_everything_and_ends():
    text = " ".join(f"word{i}" for i in range(2000))
    parts = split(text, 900, 150)
    assert all(len(p) <= 900 for p in parts)
    assert {w for p in parts for w in p.split()} == set(text.split())
    assert split("x" * 5000, 900, 150)
