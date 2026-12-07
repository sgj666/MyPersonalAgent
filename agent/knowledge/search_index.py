"""Sidecar search index for the knowledge base.

The knowledge directory stays the source of truth: this module only keeps a
rebuildable SQLite cache beside it (``<root>/system/knowledge_index.sqlite3``)
so the console can search Chinese titles and bodies without a vector store and
without touching the Markdown files.

Why LIKE rather than FTS5: the default FTS5 tokenizer splits on punctuation and
spaces, so a Chinese sentence becomes one token and a substring query never
matches. The trigram tokenizer would work but needs SQLite >= 3.34 and a
three-character minimum. A teacher's library is < 5,000 pages, where a LIKE
scan with a title-bias score is fast and predictable.

The index also carries the per-document metadata the resources tab needs
(subject / grade / edition / unit) in the same row as the text, so a metadata
edit costs one UPDATE instead of a second store.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
from pathlib import Path
from typing import Dict, Iterable, List, Optional

from common.log import logger

#: Bump when the schema changes; a mismatch rebuilds from the files, never
#: migrates an old cache.
SCHEMA_VERSION = "1"

#: A converted textbook can be tens of megabytes of Markdown. Indexing all of
#: it would spend the whole LIKE scan on one page; the first slice is what a
#: teacher searches for in practice.
MAX_INDEX_TEXT = 2 * 1024 * 1024

#: Metadata fields the console may write. Anything else is dropped, so a typo
#: cannot grow the row schema from the web layer.
META_FIELDS = ("subject", "grade", "edition", "unit")
META_MAX_LEN = 60

_LINK_RE = re.compile(r'!?\[([^\]]*)\]\([^)]*\)')
_MARKUP_RE = re.compile(r'[`*_>#|]+')


class KnowledgeSearchIndex:
    """A per-knowledge-directory SQLite cache of titles, bodies and metadata."""

    def __init__(self, knowledge_dir: str, db_path: str):
        self.knowledge_dir = os.path.abspath(knowledge_dir)
        self.db_path = os.path.abspath(db_path)

    # -- storage ------------------------------------------------------------

    def _connect(self, create: bool = True) -> Optional[sqlite3.Connection]:
        db = Path(self.db_path)
        if not db.exists() and not create:
            return None
        try:
            db.parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(str(db), timeout=5)
            conn.execute("PRAGMA busy_timeout=5000")
            return conn
        except Exception as exc:  # noqa: BLE001 - search is best-effort
            logger.warning(f"[KnowledgeIndex] cannot open {self.db_path}: {exc}")
            return None

    @staticmethod
    def _create_schema(conn: sqlite3.Connection) -> None:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS docs (
                path TEXT PRIMARY KEY,
                title TEXT NOT NULL DEFAULT '',
                text TEXT NOT NULL DEFAULT '',
                subject TEXT NOT NULL DEFAULT '',
                grade TEXT NOT NULL DEFAULT '',
                edition TEXT NOT NULL DEFAULT '',
                unit TEXT NOT NULL DEFAULT '',
                category TEXT NOT NULL DEFAULT '',
                mtime REAL NOT NULL DEFAULT 0,
                size INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS info (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL DEFAULT ''
            );
            """
        )

    def _schema_version(self, conn: sqlite3.Connection) -> str:
        try:
            row = conn.execute("SELECT value FROM info WHERE key='version'").fetchone()
            return row[0] if row else ""
        except sqlite3.Error:
            return ""

    # -- filesystem scan ----------------------------------------------------

    def _scan(self) -> List[dict]:
        """Every indexable Markdown page, with its stat.

        Mirrors the tree rules: dot names and symlinks are skipped (the tree
        does not show them either), and the generated index/log are not pages.
        """
        root = Path(self.knowledge_dir)
        if not root.is_dir():
            return []
        entries = []
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
            for name in sorted(filenames):
                if name.startswith(".") or not name.lower().endswith(".md"):
                    continue
                full = os.path.join(dirpath, name)
                if os.path.islink(full):
                    continue
                rel = Path(full).relative_to(root).as_posix()
                if rel in ("index.md", "log.md"):
                    continue
                try:
                    st = os.stat(full)
                except OSError:
                    continue
                entries.append({"path": rel, "mtime": st.st_mtime, "size": st.st_size})
        return entries

    @staticmethod
    def _read_document(full_path: str) -> tuple:
        """Return ``(title, text, category)`` for one Markdown file."""
        try:
            with open(full_path, "r", encoding="utf-8-sig", errors="replace") as f:
                raw = f.read(MAX_INDEX_TEXT + 1)
        except Exception:
            return "", "", ""
        text = raw[:MAX_INDEX_TEXT]
        title = ""
        for line in text.splitlines()[:40]:
            stripped = line.strip()
            if stripped.startswith("# "):
                title = stripped[2:].strip()
                break
        if not title:
            title = Path(full_path).stem
        return title, text, ""

    @staticmethod
    def _category(path: str) -> str:
        return path.split("/", 1)[0] if "/" in path else ""

    def _meta_file(self, rel_path: str) -> Path:
        """``.<stem>.meta.json`` beside the page.

        Dot-prefixed so neither the tree nor the graph nor this index's own scan
        lists it as a document, and a visible ``.json`` never sits among the
        Markdown the teacher sees.
        """
        full = Path(self.knowledge_dir, *rel_path.split("/"))
        return full.with_name(f".{full.stem}.meta.json")

    def _read_meta_file(self, rel_path: str) -> dict:
        try:
            data = json.loads(self._meta_file(rel_path).read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return _clean_meta({})
        return _clean_meta(data if isinstance(data, dict) else {})

    def _write_meta_file(self, rel_path: str, meta: dict) -> dict:
        clean = _clean_meta(meta)
        path = self._meta_file(rel_path)
        try:
            if not any(clean.values()):
                if path.exists():
                    path.unlink()
                return clean
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(clean, ensure_ascii=False, indent=2) + "\n",
                            encoding="utf-8")
        except OSError as exc:
            logger.warning(f"[KnowledgeIndex] cannot write metadata for {rel_path}: {exc}")
        return clean

    def _move_meta_file(self, old: str, new: str) -> None:
        src = self._meta_file(old)
        if not src.exists():
            return
        try:
            dst = self._meta_file(new)
            dst.parent.mkdir(parents=True, exist_ok=True)
            os.replace(src, dst)
        except OSError as exc:
            logger.warning(f"[KnowledgeIndex] cannot move metadata {old} -> {new}: {exc}")

    def _delete_meta_file(self, rel_path: str) -> None:
        try:
            self._meta_file(rel_path).unlink(missing_ok=True)
        except OSError as exc:
            logger.warning(f"[KnowledgeIndex] cannot delete metadata {rel_path}: {exc}")

    def _upsert_row(self, conn: sqlite3.Connection, entry: dict,
                    meta: Optional[dict] = None) -> None:
        full = os.path.join(self.knowledge_dir, *entry["path"].split("/"))
        title, text, _ = self._read_document(full)
        if meta:
            # An explicit tag set (import/new document) is persisted beside the
            # page, so a rebuild from the files gets it back.
            self._write_meta_file(entry["path"], meta)
        else:
            meta = self._read_meta_file(entry["path"])
        conn.execute(
            """
            INSERT INTO docs (path, title, text, category, mtime, size,
                              subject, grade, edition, unit)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(path) DO UPDATE SET
                title=excluded.title, text=excluded.text,
                category=excluded.category, mtime=excluded.mtime,
                size=excluded.size,
                subject=CASE WHEN excluded.subject != '' THEN excluded.subject ELSE docs.subject END,
                grade=CASE WHEN excluded.grade != '' THEN excluded.grade ELSE docs.grade END,
                edition=CASE WHEN excluded.edition != '' THEN excluded.edition ELSE docs.edition END,
                unit=CASE WHEN excluded.unit != '' THEN excluded.unit ELSE docs.unit END
            """,
            (
                entry["path"], title, text, self._category(entry["path"]),
                entry["mtime"], entry["size"],
                (meta or {}).get("subject", ""), (meta or {}).get("grade", ""),
                (meta or {}).get("edition", ""), (meta or {}).get("unit", ""),
            ),
        )

    def _set_version(self, conn: sqlite3.Connection) -> None:
        conn.execute(
            "INSERT INTO info (key, value) VALUES ('version', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (SCHEMA_VERSION,),
        )

    # -- public API ---------------------------------------------------------

    def rebuild(self) -> int:
        """Drop the cache and index every page again. Returns the row count."""
        conn = self._connect()
        if conn is None:
            return 0
        try:
            with conn:
                conn.execute("DROP TABLE IF EXISTS docs")
                conn.execute("DROP TABLE IF EXISTS info")
                self._create_schema(conn)
                entries = self._scan()
                for entry in entries:
                    self._upsert_row(conn, entry)
                self._set_version(conn)
            return len(entries)
        finally:
            conn.close()

    def sync(self) -> int:
        """Bring the cache up to the filesystem state, rebuilding if needed.

        Cheap in the common case: a few ``stat`` calls per search, and a read
        only for pages whose mtime or size moved. Returns the number of pages
        in the index.
        """
        conn = self._connect(create=False)
        if conn is None:
            return self.rebuild()
        try:
            self._create_schema(conn)
            if self._schema_version(conn) != SCHEMA_VERSION:
                conn.close()
                return self.rebuild()
            existing = {
                row[0]: (row[1], row[2])
                for row in conn.execute("SELECT path, mtime, size FROM docs")
            }
            entries = self._scan()
            seen = set()
            changed = 0
            with conn:
                for entry in entries:
                    seen.add(entry["path"])
                    old = existing.get(entry["path"])
                    if old is not None and abs(old[0] - entry["mtime"]) < 1e-6 and old[1] == entry["size"]:
                        continue
                    self._upsert_row(conn, entry)
                    changed += 1
                stale = [p for p in existing if p not in seen]
                for path in stale:
                    conn.execute("DELETE FROM docs WHERE path=?", (path,))
                self._set_version(conn)
            return len(entries)
        except Exception as exc:  # noqa: BLE001 - a broken cache rebuilds
            logger.warning(f"[KnowledgeIndex] sync failed, rebuilding: {exc}")
            try:
                conn.close()
            except Exception:
                pass
            return self.rebuild()
        finally:
            try:
                conn.close()
            except Exception:
                pass

    def index_document(self, rel_path: str, meta: Optional[dict] = None) -> None:
        """Read one page from disk and upsert it (no full scan)."""
        rel_path = str(rel_path).replace("\\", "/").strip("/")
        full = os.path.join(self.knowledge_dir, *rel_path.split("/"))
        try:
            st = os.stat(full)
        except OSError:
            self.delete([rel_path])
            return
        conn = self._connect()
        if conn is None:
            return
        try:
            self._create_schema(conn)
            with conn:
                self._upsert_row(conn, {"path": rel_path, "mtime": st.st_mtime,
                                        "size": st.st_size}, meta=meta)
                self._set_version(conn)
        except Exception as exc:  # noqa: BLE001
            logger.warning(f"[KnowledgeIndex] index {rel_path} failed: {exc}")
        finally:
            conn.close()

    def delete(self, paths: Iterable[str]) -> None:
        paths = [str(p).replace("\\", "/").strip("/") for p in paths]
        if not paths:
            return
        for rel_path in paths:
            self._delete_meta_file(rel_path)
        conn = self._connect(create=False)
        if conn is None:
            return
        try:
            self._create_schema(conn)
            with conn:
                conn.executemany("DELETE FROM docs WHERE path=?", [(p,) for p in paths])
        except Exception as exc:  # noqa: BLE001
            logger.warning(f"[KnowledgeIndex] delete failed: {exc}")
        finally:
            conn.close()

    def move(self, old_to_new: Dict[str, str]) -> None:
        """Move rows in place so the metadata and text travel with the page."""
        if not old_to_new:
            return
        for old, new in old_to_new.items():
            self._move_meta_file(str(old).replace("\\", "/").strip("/"),
                                 str(new).replace("\\", "/").strip("/"))
        conn = self._connect(create=False)
        if conn is None:
            return
        try:
            self._create_schema(conn)
            with conn:
                for old, new in old_to_new.items():
                    old = str(old).replace("\\", "/").strip("/")
                    new = str(new).replace("\\", "/").strip("/")
                    row = conn.execute("SELECT * FROM docs WHERE path=?", (old,)).fetchone()
                    if row is None:
                        continue
                    columns = [c[1] for c in conn.execute("PRAGMA table_info(docs)")]
                    data = dict(zip(columns, row))
                    data["path"] = new
                    data["category"] = self._category(new)
                    conn.execute("DELETE FROM docs WHERE path=?", (old,))
                    placeholders = ",".join("?" for _ in columns)
                    conn.execute(
                        f"INSERT OR REPLACE INTO docs ({','.join(columns)}) VALUES ({placeholders})",
                        tuple(data[c] for c in columns),
                    )
        except Exception as exc:  # noqa: BLE001
            logger.warning(f"[KnowledgeIndex] move failed: {exc}")
        finally:
            conn.close()

    def set_meta(self, rel_path: str, meta: dict) -> dict:
        """Write the page's tags beside it and refresh its row if present."""
        rel_path = str(rel_path).replace("\\", "/").strip("/")
        clean = self._write_meta_file(rel_path, meta or {})
        conn = self._connect(create=False)
        if conn is None:
            self.index_document(rel_path, clean)
            return self.get_meta(rel_path)
        try:
            self._create_schema(conn)
            row = conn.execute("SELECT path FROM docs WHERE path=?", (rel_path,)).fetchone()
            if row is None:
                conn.close()
                self.index_document(rel_path, clean)
                return self.get_meta(rel_path)
            with conn:
                conn.execute(
                    "UPDATE docs SET subject=?, grade=?, edition=?, unit=? WHERE path=?",
                    (clean["subject"], clean["grade"], clean["edition"],
                     clean["unit"], rel_path),
                )
            return clean
        except Exception as exc:  # noqa: BLE001
            logger.warning(f"[KnowledgeIndex] set_meta failed: {exc}")
            return clean
        finally:
            try:
                conn.close()
            except Exception:
                pass

    def get_meta(self, rel_path: str) -> dict:
        rel_path = str(rel_path).replace("\\", "/").strip("/")
        return self._read_meta_file(rel_path)

    def search(self, query: str, limit: int = 20,
               subject: str = "", grade: str = "") -> List[dict]:
        """Chinese substring search with a title bias.

        Every whitespace-separated term must appear in the title or body; a
        title hit outweighs body hits, and the whole phrase matching the title
        outranks a scattered match. `subject`/`grade` narrow the result set to
        the metadata the resources tab uses.
        """
        q = (query or "").strip()
        if not q:
            return []
        limit = max(1, min(int(limit or 20), 100))
        self.sync()
        conn = self._connect(create=False)
        if conn is None:
            return []

        terms = [t for t in re.split(r"\s+", q.lower()) if t]
        where = []
        params: List[str] = []
        for term in terms:
            like = f"%{term}%"
            where.append("(LOWER(title) LIKE ? OR LOWER(text) LIKE ?)")
            params.extend([like, like])
        if subject:
            where.append("subject = ?")
            params.append(subject)
        if grade:
            where.append("grade = ?")
            params.append(grade)
        sql = (
            "SELECT path, title, text, subject, grade, edition, unit, category "
            "FROM docs WHERE " + " AND ".join(where) +
            " ORDER BY mtime DESC LIMIT 500"
        )
        try:
            rows = conn.execute(sql, params).fetchall()
        except Exception as exc:  # noqa: BLE001
            logger.warning(f"[KnowledgeIndex] search failed: {exc}")
            return []
        finally:
            conn.close()

        q_lower = q.lower()
        results = []
        for path, title, text, subject_v, grade_v, edition, unit, category in rows:
            score = _score(title or "", text or "", terms, q_lower)
            if score <= 0:
                continue
            results.append({
                "path": path,
                "title": title or Path(path).stem,
                "excerpt": _excerpt(text or "", title or "", terms, q_lower),
                "score": score,
                "subject": subject_v or "",
                "grade": grade_v or "",
                "edition": edition or "",
                "unit": unit or "",
                "category": category or "",
            })
        results.sort(key=lambda r: (-r["score"], r["title"]))
        return results[:limit]


def _clean_meta(meta: Optional[dict]) -> dict:
    clean = {}
    for field in META_FIELDS:
        value = (meta or {}).get(field) if isinstance(meta, dict) else ""
        if not isinstance(value, str):
            value = ""
        clean[field] = value.strip()[:META_MAX_LEN]
    return clean


def _score(title: str, text: str, terms: List[str], phrase: str) -> int:
    title_l = title.lower()
    text_l = text.lower()
    score = 0
    for term in terms:
        in_title = term in title_l
        count = text_l.count(term)
        if not in_title and count == 0:
            return 0
        score += (8 if in_title else 0) + min(count, 5)
    if phrase in title_l:
        score += 12
    elif phrase in text_l:
        score += 4
    return score


def _excerpt(text: str, title: str, terms: List[str], phrase: str) -> str:
    """One readable line around the first hit, without Markdown noise."""
    needle = phrase
    lowered = text.lower()
    pos = lowered.find(needle) if needle else -1
    if pos < 0:
        for term in terms:
            pos = lowered.find(term)
            if pos >= 0:
                break
    if pos < 0:
        pos = 0
    start = max(0, pos - 40)
    end = min(len(text), pos + 120)
    snippet = text[start:end]
    snippet = _LINK_RE.sub(r"\1", snippet)
    snippet = _MARKUP_RE.sub(" ", snippet)
    snippet = re.sub(r"\s+", " ", snippet).strip()
    if start > 0:
        snippet = "…" + snippet
    if end < len(text):
        snippet = snippet + "…"
    return snippet
