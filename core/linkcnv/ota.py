"""OTA client side. The privileged work (docker pull / compose up / rollback) is done
by the `updater` service running on the host; this module talks to it over a unix
socket or, when not present, reports "updater unavailable". The API stays the same
for the UI either way.

Protocol (newline JSON over unix socket, default /run/linkcnv/updater.sock):
  {"op":"status"} -> {"current":..., "available":..., "channel":..., "last_check":..., "busy":bool}
  {"op":"check"}  -> same as status after refreshing manifest
  {"op":"apply"}  -> {"ok":true,"started":true}
  {"op":"rollback"} -> {"ok":true}
"""
from __future__ import annotations

import asyncio
import json
import os

from . import __version__

SOCK = os.environ.get("LINKCNV_UPDATER_SOCK", "/run/linkcnv/updater.sock")


class OtaClient:
    def __init__(self, sock: str = SOCK):
        self.sock = sock

    async def _call(self, op: str) -> dict:
        try:
            r, w = await asyncio.wait_for(asyncio.open_unix_connection(self.sock), timeout=1)
        except (TimeoutError, OSError):
            return {"available_updater": False, "current": __version__,
                    "message": "updater service not running (dev mode)"}
        try:
            w.write((json.dumps({"op": op}) + "\n").encode())
            await w.drain()
            line = await asyncio.wait_for(r.readline(), timeout=30)
            res = json.loads(line or b"{}")
            res.setdefault("available_updater", True)
            res.setdefault("current", __version__)
            return res
        finally:
            w.close()

    async def status(self) -> dict:
        return await self._call("status")

    async def check(self) -> dict:
        return await self._call("check")

    async def apply(self) -> dict:
        res = await self._call("apply")
        if not res.get("available_updater"):
            raise RuntimeError("updater not available")
        return res

    async def rollback(self) -> dict:
        res = await self._call("rollback")
        if not res.get("available_updater"):
            raise RuntimeError("updater not available")
        return res
