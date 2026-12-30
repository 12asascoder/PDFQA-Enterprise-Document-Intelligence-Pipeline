"""HNSW graph over passage vectors: about O(log n) hops per search, O(n) space."""

from __future__ import annotations

import logging
import os
import threading
from pathlib import Path

import numpy as np
from usearch.index import Index

from engine.store import Store

logger = logging.getLogger(__name__)


class VectorIndex:
    """A cache of the vectors in SQLite: a lost or stale file is repaired on open."""

    def __init__(self, path: Path, dims: int, store: Store) -> None:
        self._path, self._store, self._lock = path, store, threading.Lock()
        self._index = Index(ndim=dims, metric="cos", dtype="f16", connectivity=16)
        if path.exists():
            try:
                self._index.load(str(path))
            except Exception as exc:
                logger.warning("Rebuilding the vector index: %s", exc)
                self._index = Index(ndim=dims, metric="cos", dtype="f16", connectivity=16)
        have = {int(k) for k in self._index.keys}
        want = {r["id"] for r in store.all("SELECT id FROM passages")}
        self.replace(list(have - want), sorted(want - have))

    def __len__(self) -> int:
        return len(self._index)

    def replace(self, old: list[int], new: list[int]) -> None:
        with self._lock:
            for key in old:
                self._index.remove(key)
            for i in range(0, len(new), 5000):
                part = new[i:i + 5000]
                self._index.add(np.array(part, np.uint64), self._store.vectors(part))

    def search(self, vector: np.ndarray, limit: int) -> tuple[list[int], int]:
        """Return ``(passage ids, vectors compared)``."""
        with self._lock:
            if not len(self._index):
                return [], 0
            found = self._index.search(vector, limit)
            return [int(k) for k in found.keys], int(found.computed_distances)

    def save(self) -> None:
        tmp = self._path.with_suffix(".tmp")
        with self._lock:
            self._index.save(str(tmp))
            os.replace(tmp, self._path)
