"""SQLite is the single source of truth: documents, pages, passages, vectors, entities.

The documents table doubles as the job queue, so a stopped run resumes by itself.
Every lookup below is served by a B-tree or the FTS5 index.
"""

from __future__ import annotations

import json
import re
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path

import numpy as np

SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL, sha256 TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL,
    title TEXT DEFAULT '', author TEXT DEFAULT '', topics TEXT DEFAULT '[]',
    pages INTEGER DEFAULT 0, ocr_pages INTEGER DEFAULT 0, empty_pages INTEGER DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'queued',
    done INTEGER DEFAULT 0, total INTEGER DEFAULT 0, error TEXT DEFAULT '',
    seconds REAL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS documents_status ON documents(status, id);

CREATE TABLE IF NOT EXISTS pages (
    doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page INTEGER NOT NULL, text TEXT NOT NULL, method TEXT NOT NULL,
    PRIMARY KEY (doc_id, page)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS passages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page INTEGER NOT NULL, ord INTEGER NOT NULL, text TEXT NOT NULL, vector BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS passages_doc ON passages(doc_id, ord);

CREATE VIRTUAL TABLE IF NOT EXISTS passages_fts USING fts5(
    text, content='passages', content_rowid='id', tokenize='porter unicode61');
CREATE TRIGGER IF NOT EXISTS passages_ai AFTER INSERT ON passages BEGIN
    INSERT INTO passages_fts(rowid, text) VALUES (new.id, new.text);
END;
CREATE TRIGGER IF NOT EXISTS passages_ad AFTER DELETE ON passages BEGIN
    INSERT INTO passages_fts(passages_fts, rowid, text) VALUES ('delete', old.id, old.text);
END;

CREATE TABLE IF NOT EXISTS entities (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, UNIQUE (name, type)
);
CREATE TABLE IF NOT EXISTS mentions (
    entity_id INTEGER NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
    passage_id INTEGER NOT NULL REFERENCES passages(id) ON DELETE CASCADE,
    PRIMARY KEY (entity_id, passage_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS mentions_passage ON mentions(passage_id);
"""

STOPWORDS = set(
    "a an and are as at be by did do does for from had has have how in is it its many much of on or "
    "that the their this to was were what when where which who why will with".split()
)


def terms(query: str) -> list[str]:
    words = re.findall(r"\w+", query.lower())
    return [w for w in words if w not in STOPWORDS] or words


class Store:
    def __init__(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self._path, self._local, self._write = path, threading.local(), threading.RLock()
        self.db.executescript(SCHEMA)

    @property
    def db(self) -> sqlite3.Connection:
        conn = getattr(self._local, "conn", None)
        if conn is None:
            conn = sqlite3.connect(self._path, timeout=30, isolation_level=None)
            conn.row_factory = sqlite3.Row
            conn.executescript(
                "PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;"
            )
            self._local.conn = conn
        return conn

    @contextmanager
    def transaction(self):
        with self._write:
            self.db.execute("BEGIN IMMEDIATE")
            try:
                yield self.db
            except BaseException:
                self.db.execute("ROLLBACK")
                raise
            self.db.execute("COMMIT")

    def all(self, sql: str, args=()) -> list[dict]:
        return [dict(r) for r in self.db.execute(sql, args)]

    def one(self, sql: str, args=()) -> dict | None:
        row = self.db.execute(sql, args).fetchone()
        return dict(row) if row else None

    # -- documents and queue ------------------------------------------------
    def add_document(self, name: str, sha: str, kind: str, path: Path, size: int) -> tuple[int, bool]:
        """Queue a file. Returns ``(id, created)``; identical content is never stored twice."""
        with self.transaction() as db:
            row = db.execute(
                "INSERT INTO documents(name, sha256, kind, path, size) VALUES (?,?,?,?,?) "
                "ON CONFLICT(sha256) DO NOTHING RETURNING id", (name, sha, kind, str(path), size),
            ).fetchall()
            if row:
                return row[0]["id"], True
            return db.execute("SELECT id FROM documents WHERE sha256=?", (sha,)).fetchone()["id"], False

    def requeue_interrupted(self) -> None:
        with self.transaction() as db:
            db.execute("UPDATE documents SET status='queued' WHERE status IN ('reading','indexing')")

    def claim(self) -> dict | None:
        with self.transaction() as db:
            rows = db.execute(
                "UPDATE documents SET status='reading', error='' WHERE id = "
                "(SELECT id FROM documents WHERE status='queued' ORDER BY id LIMIT 1) RETURNING *"
            ).fetchall()
        return dict(rows[0]) if rows else None

    def update(self, doc_id: int, **fields) -> bool:
        """Update a document; False means it was deleted meanwhile. Names come from code, never input."""
        sets = ", ".join(f"{k}=?" for k in fields)
        with self.transaction() as db:
            return db.execute(f"UPDATE documents SET {sets} WHERE id=?", (*fields.values(), doc_id)).rowcount > 0

    def documents(self, limit: int = 50, before: int | None = None) -> list[dict]:
        rows = self.all(
            "SELECT id,name,kind,size,title,author,topics,pages,ocr_pages,empty_pages,status,done,total,"
            "error,seconds,created_at FROM documents WHERE id < ? ORDER BY id DESC LIMIT ?",
            (before or 1 << 62, limit),
        )
        for r in rows:
            r["topics"] = json.loads(r["topics"])
        return rows

    def delete(self, doc_id: int) -> list[int]:
        with self.transaction() as db:
            ids = [r["id"] for r in db.execute("SELECT id FROM passages WHERE doc_id=?", (doc_id,))]
            db.execute("DELETE FROM documents WHERE id=?", (doc_id,))
            db.execute("DELETE FROM entities WHERE id NOT IN (SELECT entity_id FROM mentions)")
        return ids

    # -- pages (checkpoint per batch) ---------------------------------------
    def save_pages(self, doc_id: int, rows: list[tuple[int, str, str]]) -> bool:
        with self.transaction() as db:
            if not db.execute("SELECT 1 FROM documents WHERE id=?", (doc_id,)).fetchone():
                return False
            db.executemany("INSERT OR REPLACE INTO pages VALUES (?,?,?,?)", [(doc_id, *r) for r in rows])
            db.execute("UPDATE documents SET done=(SELECT count(*) FROM pages WHERE doc_id=?) WHERE id=?",
                       (doc_id, doc_id))
        return True

    # -- passages -----------------------------------------------------------
    def replace_passages(self, doc_id: int, passages: list[tuple[int, str]], vectors: np.ndarray,
                         entities: list[set[tuple[str, str]]], **fields) -> tuple[list[int], list[int]] | None:
        """Swap in a document's passages atomically. Returns ``(old_ids, new_ids)``, or None if deleted."""
        with self.transaction() as db:
            if not db.execute("SELECT 1 FROM documents WHERE id=?", (doc_id,)).fetchone():
                return None
            old = [r["id"] for r in db.execute("SELECT id FROM passages WHERE doc_id=?", (doc_id,))]
            db.execute("DELETE FROM passages WHERE doc_id=?", (doc_id,))
            new = []
            for i, ((page, text), vec, ents) in enumerate(zip(passages, vectors, entities, strict=True)):
                pid = db.execute("INSERT INTO passages(doc_id,page,ord,text,vector) VALUES (?,?,?,?,?)",
                                 (doc_id, page, i, text, vec.astype(np.float16).tobytes())).lastrowid
                new.append(pid)
                for name, kind in ents:
                    db.execute("INSERT OR IGNORE INTO entities(name,type) VALUES (?,?)", (name, kind))
                    db.execute("INSERT OR IGNORE INTO mentions SELECT id, ? FROM entities WHERE name=? AND type=?",
                               (pid, name, kind))
            db.execute(
                f"UPDATE documents SET {', '.join(k + '=?' for k in fields)} WHERE id=?", (*fields.values(), doc_id))
        return old, new

    def vectors(self, ids: list[int]) -> np.ndarray:
        by_id = {}
        for i in range(0, len(ids), 500):
            part = ids[i:i + 500]
            marks = ",".join("?" * len(part))
            for r in self.db.execute(f"SELECT id, vector FROM passages WHERE id IN ({marks})", part):
                by_id[r["id"]] = np.frombuffer(r["vector"], np.float16)
        return np.array([by_id[i] for i in ids], np.float32)

    def keyword_search(self, query: str, limit: int, doc_ids: list[int] | None) -> list[int]:
        match = " OR ".join(f'"{t}"' for t in terms(query))
        if not match:
            return []
        where, args = "", [match]
        if doc_ids:
            where = f"AND p.doc_id IN ({','.join('?' * len(doc_ids))})"
            args += doc_ids
        join = "JOIN passages p ON p.id = passages_fts.rowid" if doc_ids else ""
        return [r[0] for r in self.db.execute(
            f"SELECT passages_fts.rowid FROM passages_fts {join} WHERE passages_fts MATCH ? {where} "
            "ORDER BY passages_fts.rank LIMIT ?", (*args, limit))]

    def passages(self, ids: list[int]) -> dict[int, dict]:
        marks = ",".join("?" * len(ids))
        return {r["id"]: r for r in self.all(
            "SELECT p.id, p.doc_id, p.page, p.ord, p.text, d.name, d.title, d.kind "
            f"FROM passages p JOIN documents d ON d.id = p.doc_id WHERE p.id IN ({marks})", ids)}
