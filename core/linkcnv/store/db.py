"""SQLite event/alarm log (aiosqlite)."""
from __future__ import annotations

import json
import time
from pathlib import Path

import aiosqlite

_SCHEMA = """
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts REAL NOT NULL,
  kind TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
CREATE INDEX IF NOT EXISTS idx_events_kind ON events(kind);
"""


class EventStore:
    def __init__(self, path: str | Path):
        self.path = str(path)
        self.db: aiosqlite.Connection | None = None

    async def open(self) -> None:
        Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        self.db = await aiosqlite.connect(self.path)
        await self.db.executescript(_SCHEMA)
        await self.db.commit()

    async def close(self) -> None:
        if self.db:
            await self.db.close()

    async def add(self, kind: str, data: dict) -> None:
        if not self.db:
            return
        await self.db.execute("INSERT INTO events(ts,kind,data) VALUES(?,?,?)",
                              (time.time(), kind, json.dumps(data, default=str)))
        await self.db.commit()

    async def list(self, kind: str | None = None, limit: int = 200) -> list[dict]:
        if not self.db:
            return []
        q = "SELECT id,ts,kind,data FROM events"
        args: tuple = ()
        if kind:
            q += " WHERE kind=?"
            args = (kind,)
        q += " ORDER BY id DESC LIMIT ?"
        async with self.db.execute(q, (*args, limit)) as cur:
            rows = await cur.fetchall()
        return [{"id": r[0], "ts": r[1], "kind": r[2], "data": json.loads(r[3])} for r in rows]

    async def prune(self, keep: int = 50000) -> None:
        if not self.db:
            return
        await self.db.execute(
            "DELETE FROM events WHERE id < (SELECT COALESCE(MAX(id),0) FROM events) - ?", (keep,))
        await self.db.commit()
