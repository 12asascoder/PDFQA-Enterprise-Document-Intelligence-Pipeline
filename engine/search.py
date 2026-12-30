"""Hybrid search: meaning (HNSW) + keywords (FTS5), fused, then re-read by a cross-encoder."""

from __future__ import annotations

import re
import threading
import time
from collections import defaultdict

import numpy as np

from engine.models import Models
from engine.store import Store
from engine.vectors import VectorIndex

CANDIDATES = 24
RRF_K = 60


def sentences(text: str) -> list[str]:
    flat = " ".join(text.split())
    return [s.strip() for s in re.split(r"(?<=[.!?])\s+(?=[A-Z0-9“\"])", flat) if len(s.strip()) > 25]


class Search:
    def __init__(self, store: Store, index: VectorIndex, models: Models) -> None:
        self.store, self.index, self.models = store, index, models
        self._map_lock, self._map_key, self._map = threading.Lock(), None, None

    def __call__(self, query: str, limit: int = 8, doc_ids: list[int] | None = None) -> dict:
        t0 = time.perf_counter()
        vector = self.models.embed_query(query)
        t1 = time.perf_counter()
        if doc_ids:  # a chosen document is small enough to compare exactly
            marks = ",".join("?" * len(doc_ids))
            ids = [r["id"] for r in self.store.all(f"SELECT id FROM passages WHERE doc_id IN ({marks})", doc_ids)]
            compared = len(ids)
            if ids:
                m = self.store.vectors(ids)
                sims = m @ vector / (np.linalg.norm(m, axis=1) * np.linalg.norm(vector) + 1e-9)
                ids = [ids[i] for i in np.argsort(-sims)[:CANDIDATES]]
            by_meaning = ids
        else:
            by_meaning, compared = self.index.search(vector, CANDIDATES)
        t2 = time.perf_counter()
        by_keyword = self.store.keyword_search(query, CANDIDATES, doc_ids)
        t3 = time.perf_counter()

        fused: dict[int, float] = defaultdict(float)
        for ranking in (by_meaning, by_keyword):
            for rank, pid in enumerate(ranking, 1):
                fused[pid] += 1 / (RRF_K + rank)
        top = sorted(fused, key=fused.get, reverse=True)[:CANDIDATES]
        rows = self.store.passages(top) if top else {}
        hits = [rows[i] for i in top if i in rows]
        answer = None
        if hits:
            for hit, score in zip(hits, self.models.rerank(query, [h["text"] for h in hits]), strict=True):
                hit["score"] = round(score, 3)
                hit["found_by"] = [n for n, r in (("meaning", by_meaning), ("keywords", by_keyword)) if hit["id"] in r]
            hits = sorted(hits, key=lambda h: h["score"], reverse=True)[:limit]
            pool = [(h["id"], s) for h in hits[:3] for s in sentences(h["text"])[:12]]
            if pool:
                scores = self.models.rerank(query, [s for _, s in pool])
                best = int(np.argmax(scores))
                answer = {"passage_id": pool[best][0], "text": pool[best][1], "score": round(scores[best], 3)}
            positions = self.locate([h["id"] for h in hits])
            for hit, pos in zip(hits, positions, strict=True):
                hit["position"] = pos
        t4 = time.perf_counter()
        ms = lambda a, b: round((b - a) * 1000, 1)
        return {
            "query": query, "answer": answer, "hits": hits,
            "stats": {"total_ms": ms(t0, t4), "understand_ms": ms(t0, t1), "meaning_ms": ms(t1, t2),
                      "keyword_ms": ms(t2, t3), "rerank_ms": ms(t3, t4),
                      "compared": compared, "passages": len(self.index)},
        }

    # -- 3D map: principal components of a bounded sample ----------------------
    def map(self, limit: int = 2400) -> dict:
        with self._map_lock:
            row = self.store.one("SELECT count(*) n, coalesce(max(id),0) top FROM passages")
            key = (row["n"], row["top"])
            if key != self._map_key:
                step = max(1, -(-row["n"] // limit))
                rows = self.store.all("SELECT id, doc_id FROM passages WHERE id % ? = 0 LIMIT ?", (step, limit))
                if len(rows) < 4:
                    self._map = {"points": [], "mean": None}
                else:
                    x = self.store.vectors([r["id"] for r in rows])
                    mean = x.mean(0)
                    basis = np.linalg.svd(x - mean, full_matrices=False)[2][:3]
                    p = (x - mean) @ basis.T
                    scale = np.percentile(np.abs(p), 98, axis=0) + 1e-9
                    self._map = {"mean": mean, "basis": basis, "scale": scale}
                    self._map["points"] = [
                        [r["id"], r["doc_id"], *(round(float(v), 3) for v in q)]
                        for r, q in zip(rows, np.clip(p / scale, -1.4, 1.4), strict=True)]
                self._map_key = key
            return self._map

    def locate(self, ids: list[int]) -> list[list[float] | None]:
        m = self.map()
        if m["mean"] is None:
            return [None] * len(ids)
        p = np.clip((self.store.vectors(ids) - m["mean"]) @ m["basis"].T / m["scale"], -1.4, 1.4)
        return [[round(float(v), 3) for v in q] for q in p]
