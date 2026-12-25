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
CREATE TABLE IF NOT EXISTS config_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts REAL NOT NULL,
  source TEXT NOT NULL,          -- first | edit | wizard | 3d | restore:<id> | import | file
  role TEXT, note TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0,
  changes INTEGER NOT NULL DEFAULT 0,
  hash TEXT NOT NULL, data TEXT NOT NULL
);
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

    # ---- configuration history (see config/versions.py)
    async def config_version(self, vid: int | None = None) -> dict | None:
        """One version with its data; the latest without an id."""
        if not self.db:
            return None
        q = "SELECT id,ts,source,role,note,pinned,changes,hash,data FROM config_versions "
        q, args = (q + "WHERE id=?", (vid,)) if vid is not None else (q + "ORDER BY id DESC LIMIT 1", ())
        async with self.db.execute(q, args) as cur:
            r = await cur.fetchone()
        return None if r is None else {
            "id": r[0], "ts": r[1], "source": r[2], "role": r[3], "note": r[4], "pinned": bool(r[5]),
            "changes": r[6], "hash": r[7], "data": json.loads(r[8])}

    async def add_config_version(self, data: dict, fp: str, source: str, role: str = "",
                                 note: str = "", changes: int = 0, keep: int = 200) -> int:
        cur = await self.db.execute(
            "INSERT INTO config_versions(ts,source,role,note,changes,hash,data) VALUES(?,?,?,?,?,?,?)",
            (time.time(), source, role, note, changes, fp, json.dumps(data)))
        vid = cur.lastrowid
        # named (pinned) versions are kept for ever
        await self.db.execute("DELETE FROM config_versions WHERE pinned=0 AND id <= ?", (vid - keep,))
        await self.db.commit()
        return vid

    async def config_versions(self) -> list[dict]:
        if not self.db:
            return []
        async with self.db.execute("SELECT id,ts,source,role,note,pinned,changes,hash FROM config_versions "
                                   "ORDER BY id DESC") as cur:
            rows = await cur.fetchall()
        keys = ("id", "ts", "source", "role", "note", "pinned", "changes", "hash")
        return [{**dict(zip(keys, r, strict=True)), "pinned": bool(r[5])} for r in rows]

    async def label_config_version(self, vid: int, note: str, pinned: bool) -> bool:
        cur = await self.db.execute("UPDATE config_versions SET note=?, pinned=? WHERE id=?",
                                    (note, int(pinned), vid))
        await self.db.commit()
        return cur.rowcount > 0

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
