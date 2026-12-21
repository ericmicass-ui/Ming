"""SQLite persistence for the learner's data.

The browser keeps working with the same four string values it always had
(stats, practice history, theme, an unreadable-data backup); the server just
stores them durably instead of the 5 MB localStorage quota. A tiny key/value
table is enough, and it keeps the frontend's synchronous storage interface
unchanged.
"""
import os
import sqlite3
import threading
import time

# Only these keys may be stored; anything else is rejected so the endpoint
# cannot be used as a general-purpose file drop.
ALLOWED_KEYS = frozenset({
    "speakmate_v2",                    # stats, favourites, mistakes
    "speakmate_sessions",              # practice history
    "speakmate_theme",
    "speakmate_sessions_unreadable",   # corrupt history kept aside, never destroyed silently
    "speakmate_migrated",              # marker: localStorage data was imported (once)
})
# Limit for ONE stored value, measured in UTF-8 BYTES (not characters: a Chinese character is 3 bytes).
# static/js/storage.js mirrors this number (limits.maxValueBytes) so the browser refuses what the server would.
MAX_VALUE_BYTES = 30 * 1024 * 1024

# Upper bound for the raw HTTP body of POST /api/storage/batch. It only exists so a runaway request cannot exhaust
# memory; it never replaces the per-value check in KVStore.apply(). Worst case a legitimate client sends:
#   every whitelisted key at the full MAX_VALUE_BYTES, and every value is itself stringified JSON, so the outer
#   JSON.stringify can at most double its size (each `"` or `\` gains one backslash) -> 2x per value,
#   plus a small allowance per entry for the key name, quotes, colon and comma, and for the envelope
#   ({"set":{...},"remove":[...]}).
_JSON_ESCAPE_FACTOR = 2
_PER_ENTRY_OVERHEAD = 1024
_ENVELOPE_OVERHEAD = 64 * 1024
STORAGE_BATCH_MAX_BODY_BYTES = (
    len(ALLOWED_KEYS) * (MAX_VALUE_BYTES * _JSON_ESCAPE_FACTOR + _PER_ENTRY_OVERHEAD) + _ENVELOPE_OVERHEAD
)


class StoreError(ValueError):
    """The request is well-formed JSON but not an acceptable write."""


class KVStore:
    def __init__(self, path):
        self.path = path
        self._lock = threading.Lock()
        parent = os.path.dirname(os.path.abspath(path))
        os.makedirs(parent, exist_ok=True)
        with self._connect() as conn:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute(
                "CREATE TABLE IF NOT EXISTS kv ("
                "key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)"
            )

    def _connect(self):
        return _Conn(sqlite3.connect(self.path, timeout=10, isolation_level=None))

    def all(self):
        with self._lock, self._connect() as conn:
            return {k: v for k, v in conn.execute("SELECT key, value FROM kv")}

    def apply(self, to_set, to_remove):
        """Apply sets and removals in ONE transaction: either all land or none."""
        for key, value in to_set.items():
            if key not in ALLOWED_KEYS:
                raise StoreError(f"不允许的存储键：{key}")
            if not isinstance(value, str):
                raise StoreError("存储值必须是字符串。")
            try:
                size = len(value.encode("utf-8"))
            except UnicodeEncodeError:
                # e.g. a lone surrogate: not storable as UTF-8. A clean 400 (permanent) instead of a 500 that clients would retry forever.
                raise StoreError("存储值包含无法保存的字符。")
            if size > MAX_VALUE_BYTES:
                raise StoreError("数据过大，无法保存。")
        for key in to_remove:
            if key not in ALLOWED_KEYS:
                raise StoreError(f"不允许的存储键：{key}")
        now = int(time.time())
        with self._lock, self._connect() as conn:
            conn.execute("BEGIN IMMEDIATE")
            try:
                for key, value in to_set.items():
                    conn.execute(
                        "INSERT INTO kv(key, value, updated_at) VALUES(?, ?, ?) "
                        "ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                        (key, value, now),
                    )
                for key in to_remove:
                    conn.execute("DELETE FROM kv WHERE key = ?", (key,))
                conn.execute("COMMIT")
            except Exception:
                conn.execute("ROLLBACK")
                raise


class _Conn:
    """Context manager that always closes the sqlite connection (a bare `with conn` only commits)."""

    def __init__(self, conn):
        self.conn = conn

    def __enter__(self):
        return self.conn

    def __exit__(self, *exc):
        self.conn.close()
        return False
