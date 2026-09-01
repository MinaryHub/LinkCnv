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
CREATE TABLE IF NOT EXISTS metrics (
  ts REAL NOT NULL,
  motor TEXT NOT NULL,
  current_a REAL, hz REAL, running INTEGER, loop_ms REAL
);
CREATE INDEX IF NOT EXISTS idx_metrics_ts ON metrics(motor, ts);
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

    async def add_metric(self, ts: float, motor: str, current_a: float, hz: float,
                         running: int, loop_ms: float) -> None:
        if not self.db:
            return
        await self.db.execute("INSERT INTO metrics VALUES(?,?,?,?,?,?)",
                              (ts, motor, round(current_a, 3), round(hz, 2), running, round(loop_ms, 2)))
        await self.db.commit()

    async def metrics(self, motor: str, hours: float = 24) -> list[list]:
        if not self.db:
            return []
        async with self.db.execute(
                "SELECT ts,current_a,hz,running FROM metrics WHERE motor=? AND ts>=? ORDER BY ts",
                (motor, __import__("time").time() - hours * 3600)) as cur:
            return [list(r) for r in await cur.fetchall()]

    async def prune_metrics(self, retention_hours: int) -> None:
        if not self.db:
            return
        await self.db.execute("DELETE FROM metrics WHERE ts < ?",
                              (__import__("time").time() - retention_hours * 3600,))
        await self.db.commit()

    async def prune(self, keep: int = 50000) -> None:
        if not self.db:
            return
        await self.db.execute(
            "DELETE FROM events WHERE id < (SELECT COALESCE(MAX(id),0) FROM events) - ?", (keep,))
        await self.db.commit()
