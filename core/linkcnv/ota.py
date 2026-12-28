"""OTA client side. The privileged work (docker pull / compose up / rollback) is done
by the `updater` service running on the host; this module talks to it over a unix
socket or, when not present, reports "updater unavailable". The API stays the same
for the UI either way.

Protocol (newline JSON over unix socket, default /run/linkcnv/updater.sock):
  {"op":"status"} -> {"current":..., "available":..., "channel":..., "last_check":..., "busy":bool}
  {"op":"check"}  -> same as status after refreshing manifest
  {"op":"apply"}  -> {"ok":true,"started":true}
  {"op":"rollback"} -> {"ok":true}
  {"op":"switch","tag":"0.5.0"} -> {"ok":true,"started":true}   (only versions from the history)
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

    async def _call(self, op: str, **kw) -> dict:
        try:
            r, w = await asyncio.wait_for(asyncio.open_unix_connection(self.sock), timeout=1)
        except (TimeoutError, OSError, AttributeError):      # AttributeError: Windows has no unix sockets
            return {"available_updater": False, "current": __version__,
                    "desktop": bool(os.environ.get("LINKCNV_DESKTOP")),
                    "message": "updater service not running (dev mode)"}
        try:
            w.write((json.dumps({"op": op, **kw}) + "\n").encode())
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
        return self._ok(await self._call("apply"))

    async def rollback(self) -> dict:
        return self._ok(await self._call("rollback"))

    async def switch(self, tag: str) -> dict:
        return self._ok(await self._call("switch", tag=tag))

    @staticmethod
    def _ok(res: dict) -> dict:
        if not res.get("available_updater"):
            raise RuntimeError("updater not available")
        if res.get("error"):
            raise RuntimeError(res["error"])
        return res
