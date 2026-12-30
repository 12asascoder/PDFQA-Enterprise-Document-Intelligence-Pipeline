"""Measure how much work one search does as the library grows. Writes web/benchmark.json."""

from __future__ import annotations

import json
import time

import numpy as np
from usearch.index import Index

from config import PROJECT_ROOT

SIZES = [1_000, 3_000, 10_000, 30_000, 100_000]


def run() -> list[dict]:
    rng = np.random.default_rng(7)
    # Text embeddings vary along far fewer directions than their 384 dimensions, so mimic that.
    basis = rng.normal(size=(24, 384)).astype(np.float32)

    def make(n: int) -> np.ndarray:
        x = rng.normal(size=(n, 24)).astype(np.float32) @ basis
        return x / np.linalg.norm(x, axis=1, keepdims=True)

    data, queries = make(SIZES[-1]), make(200)
    index, rows, start = Index(ndim=384, metric="cos", dtype="f16", connectivity=16), [], 0
    for n in SIZES:
        index.add(np.arange(start, n), data[start:n])
        start = n
        compared, elapsed, right = 0, 0.0, 0
        exact = np.argsort(-(queries @ data[:n].T), axis=1)[:, :10]
        for q, truth in zip(queries, exact):
            t = time.perf_counter()
            found = index.search(q, 10)
            elapsed += time.perf_counter() - t
            compared += found.computed_distances
            right += len(set(found.keys.tolist()) & set(truth.tolist()))
        rows.append({"passages": n, "compared": round(compared / len(queries)),
                     "ms": round(elapsed / len(queries) * 1000, 3), "recall": round(right / len(queries) / 10, 3),
                     "vector_mb": round(n * (384 * 2 + 4 * 16 * 2) / 1e6, 1)})
        print(rows[-1])
    (PROJECT_ROOT / "web" / "benchmark.json").write_text(json.dumps(rows, indent=1))
    return rows
