"""Page-range extraction. Runs in worker processes, so it stays free of search imports."""

from __future__ import annotations

from pathlib import Path

import pdfplumber

from config import PipelineConfig
from extraction.hybrid_extractor import HybridExtractor


def extract_range(cfg: PipelineConfig, path: str, pages: list[int]) -> list[tuple[int, str, str]]:
    """Return ``(page_index, text, method)`` for each requested page."""
    extractor, out = HybridExtractor(cfg), []
    with pdfplumber.open(path) as pdf:
        for i in pages:
            page = pdf.pages[i]
            result = extractor._extract_page(Path(path), page, i)
            out.append((i, result.text, result.method))
            page.close()  # pdfplumber caches every character otherwise
    return out
