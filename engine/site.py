"""Export the page and the sample library as a static site that searches in the browser."""

from __future__ import annotations

import base64
import json
import shutil
from pathlib import Path

import numpy as np
from huggingface_hub import snapshot_download

from config import CONFIG, PROJECT_ROOT
from engine.api import SAMPLES, create_app
from engine.search import Search


# The same embedding model the server uses, in the small format browsers can run.
BROWSER_MODEL = "Xenova/bge-small-en-v1.5"


def build(out: Path = PROJECT_ROOT / "_site") -> None:
    model = snapshot_download(BROWSER_MODEL, local_dir=CONFIG.models_dir / "browser", allow_patterns=[
        "config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx"])
    ing = create_app().state.ingestor
    names = [p.name for p in sorted(SAMPLES.glob("*.txt"), key=lambda p: p.stat().st_size)]
    for name in names:
        ing.add(SAMPLES / name)
    if ing.acquire():  # otherwise a running server is already reading them
        ing.store.requeue_interrupted()
        ing.drain()

    # Only the bundled samples are ever published, never other documents in this library.
    sample_paths = {str((SAMPLES / n).resolve()) for n in names}
    keep = {d["id"] for d in ing.store.all("SELECT id, path FROM documents WHERE status='ready'")
            if d["path"] in sample_paths}
    if len(keep) != len(names):
        raise SystemExit(f"Only {len(keep)} of {len(names)} sample reports are ready.")
    docs = [d for d in ing.store.documents(limit=100_000) if d["id"] in keep]
    marks = ",".join(map(str, sorted(keep)))
    rows = ing.store.all(f"SELECT id, doc_id, page, ord, text FROM passages WHERE doc_id IN ({marks}) ORDER BY id")
    ids = [r["id"] for r in rows]
    vectors = ing.store.vectors(ids)
    vectors /= np.linalg.norm(vectors, axis=1, keepdims=True)

    search = Search(ing.store, ing.index, ing.models)
    space = search.map()
    where = {i: n for n, i in enumerate(ids)}
    entities: dict[int, list] = {}
    for m in ing.store.all("SELECT e.id, e.name, e.type, m.passage_id FROM mentions m JOIN entities e ON e.id=m.entity_id"):
        if m["passage_id"] in where:
            entities.setdefault(m["id"], [m["id"], m["name"], m["type"], []])[3].append(m["passage_id"])

    shutil.rmtree(out, ignore_errors=True)
    shutil.copytree(PROJECT_ROOT / "web", out)
    shutil.copytree(SAMPLES, out / "samples")
    data = out / "data"
    data.mkdir()
    np.clip(np.round(vectors * 127 / np.abs(vectors).max()), -127, 127).astype(np.int8).tofile(data / "vectors.bin")
    f32 = lambda a: base64.b64encode(np.asarray(a, np.float32).tobytes()).decode()
    (data / "library.json").write_text(json.dumps({
        "model": BROWSER_MODEL, "dims": CONFIG.embedding_dims, "documents": docs,
        "passages": [[r["id"], r["doc_id"], r["page"], r["ord"], r["text"]] for r in rows],
        "positions": search.locate(ids), "entities": list(entities.values()),
        "space": {"mean": f32(space["mean"]), "basis": f32(space["basis"]), "scale": f32(space["scale"])},
    }, ensure_ascii=False, separators=(",", ":")), "utf-8")
    shutil.copytree(model, out / "models" / BROWSER_MODEL, ignore=shutil.ignore_patterns(".cache"))
    page = (out / "index.html").read_text("utf-8")
    (out / "index.html").write_text(page.replace("<head>", '<head>\n<meta name="pdfqa-mode" content="browser">', 1), "utf-8")
    (out / ".nojekyll").touch()
    size = sum(f.stat().st_size for f in out.rglob("*") if f.is_file())
    print(f"Built {out} with {len(docs)} documents and {len(rows)} passages ({size / 1e6:.1f} MB).")
