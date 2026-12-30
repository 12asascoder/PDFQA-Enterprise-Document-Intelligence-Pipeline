"""Local ONNX models. Nothing is sent to an outside service after the first download."""

from __future__ import annotations

import re
import threading
from functools import cached_property

import numpy as np

from config import PipelineConfig

ENTITY_TYPES = {"ORG", "PERSON", "GPE", "LOC", "PRODUCT", "LAW", "EVENT"}

# Reporting jargon the tagger mistakes for organisations and people.
NOT_NAMES = re.compile(r"(scope|table|figure|page|note|section|appendix|fy|tier|phase)\b.*|\W*\d.*|"
                       r"esg|ghg|board|value|carbon|net zero|ceo|cfo|r&d|financial disclosures", re.I)


class Models:
    def __init__(self, cfg: PipelineConfig) -> None:
        self._cfg, self._lock, self.state, self.error = cfg, threading.Lock(), "loading", ""

    def warm(self) -> None:
        try:
            with self._lock:
                self._embedder, self._reranker
            self.state = "ready"
        except Exception as exc:
            self.state, self.error = "failed", str(exc)
            raise

    @cached_property
    def _embedder(self):
        from fastembed import TextEmbedding
        return TextEmbedding(self._cfg.embedding_model, cache_dir=str(self._cfg.models_dir))

    @cached_property
    def _reranker(self):
        from fastembed.rerank.cross_encoder import TextCrossEncoder
        return TextCrossEncoder(self._cfg.rerank_model, cache_dir=str(self._cfg.models_dir))

    @cached_property
    def _nlp(self):
        import spacy
        return spacy.load("en_core_web_sm", disable=["parser", "lemmatizer", "tagger", "attribute_ruler"])

    def ensure(self) -> None:
        if self.state != "ready":
            self.warm()

    def embed(self, texts: list[str]) -> np.ndarray:
        self.ensure()
        return np.array(list(self._embedder.embed(texts, batch_size=self._cfg.embedding_batch_size)), np.float32)

    def embed_query(self, text: str) -> np.ndarray:
        self.ensure()
        return np.asarray(next(iter(self._embedder.query_embed(text))), np.float32)

    def rerank(self, query: str, texts: list[str]) -> list[float]:
        self.ensure()
        return [float(s) for s in self._reranker.rerank(query, texts)]

    def entities(self, texts: list[str]) -> list[set[tuple[str, str]]]:
        out = []
        for doc in self._nlp.pipe(texts, batch_size=32):
            found = set()
            for e in doc.ents:
                name = " ".join(e.text.split()).strip(" .,;:'’\"|-•").removeprefix("the ").removeprefix("The ")
                if e.label_ in ENTITY_TYPES and 2 < len(name) <= 60 and "|" not in name and not NOT_NAMES.fullmatch(name):
                    found.add((name, e.label_))
            out.append(found)
        return out
