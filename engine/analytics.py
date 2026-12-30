"""Topic analysis: who writes about something, which years and figures come with it."""

from __future__ import annotations

import re
from collections import Counter

from engine.search import sentences
from engine.store import Store, terms

FIGURE = re.compile(r"\d[\d,.]*\s?(?:%|percent\b|per cent\b|million\b|billion\b|(?:metric )?tons?\b|tonnes?\b|"
                    r"[kMGT]Wh?\b|MtCO|tCO|litres\b|liters\b|gallons\b|acres\b|hectares\b)", re.I)
YEAR = re.compile(r"\b(?:19[89]\d|20[0-6]\d)\b")


def analyse(store: Store, topic: str) -> dict:
    """Every passage containing all the topic's words counts; the cost follows the number of matches."""
    words = terms(topic)
    if not words:
        return {"topic": topic, "passages": 0, "documents": [], "years": [], "figures": [], "names": []}
    match = " AND ".join(f'"{w}"' for w in words)
    rows = store.all(
        "SELECT p.id, p.doc_id, p.page, p.text, d.name FROM passages_fts f JOIN passages p ON p.id=f.rowid "
        "JOIN documents d ON d.id=p.doc_id WHERE passages_fts MATCH ? ORDER BY f.rank", (match,))
    hits, years, figures, per_doc, seen = Counter(), Counter(), [], Counter(), set()
    stems = [w[:max(4, len(w) - 3)] for w in words]
    for r in rows:
        hits[r["doc_id"]] += 1
        years.update({int(y) for y in YEAR.findall(r["text"])})
        if len(figures) >= 9 or per_doc[r["doc_id"]] >= 2:
            continue
        for s in sentences(r["text"]):
            low = s.lower()
            if (40 < len(s) < 280 and "|" not in s and low not in seen and FIGURE.search(s)
                    and all(w in low for w in stems)):
                seen.add(low)
                per_doc[r["doc_id"]] += 1
                figures.append({"passage_id": r["id"], "page": r["page"], "name": r["name"], "text": s})
                break
    documents = store.all(
        "SELECT d.id, d.name, count(p.id) total FROM documents d JOIN passages p ON p.doc_id=d.id GROUP BY d.id")
    names = store.all(
        "SELECT e.id, e.name, count(*) passages FROM passages_fts f JOIN mentions m ON m.passage_id=f.rowid "
        "JOIN entities e ON e.id=m.entity_id WHERE passages_fts MATCH ? "
        "GROUP BY e.id ORDER BY passages DESC, e.name LIMIT 8", (match,))
    return {"topic": topic, "passages": len(rows),
            "documents": [{**d, "hits": hits[d["id"]]} for d in documents],
            "years": sorted(years.items()), "figures": figures, "names": names}
