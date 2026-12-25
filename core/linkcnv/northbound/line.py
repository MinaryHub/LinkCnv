"""Line view + fleet OTA. Every module can act as a line master.

LineView subscribes to `<base>/discovery/+` and `<base>/+/status` and keeps a
live table of all modules on the broker, ordered into chains via the
upstream/downstream ids from discovery. Line-wide commands publish `cmd` to
every module (or a named subset).

FleetOta rolls out an update sequentially: for each target module it calls the
module's own REST OTA endpoints (check/apply) over HTTP and waits until the
module reports healthy on the *new* version before moving on. One failure
stops the rollout (the failed module auto-rolls-back locally).
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

import httpx

from ..config.schema import Profile
from ..link.mqtt import MqttBus

log = logging.getLogger("linkcnv.line")


class LineView:
    def __init__(self, profile: Profile, bus: MqttBus):
        self.p = profile
        self.bus = bus
        self.modules: dict[str, dict] = {}    # id -> {discovery..., status..., status_ts}
        base = profile.mqtt.base_topic
        bus.subscribe(f"{base}/discovery/+", self._on_discovery)
        bus.subscribe(f"{base}/+/status", self._on_status)

    def _on_discovery(self, topic: str, payload: Any) -> None:
        mid = topic.rsplit("/", 1)[-1]
        if isinstance(payload, dict):
            self.modules.setdefault(mid, {})["info"] = payload

    def _on_status(self, topic: str, payload: Any) -> None:
        parts = topic.split("/")
        if len(parts) != 3 or parts[2] != "status":
            return
        mid = parts[1]
        if isinstance(payload, dict):
            m = self.modules.setdefault(mid, {})
            m["status"] = payload
            m["status_ts"] = time.time()

    # ------------------------------------------------------------ queries
    def snapshot(self) -> dict:
        now = time.time()
        mods = {}
        for mid, m in self.modules.items():
            info, st = m.get("info", {}), m.get("status", {})
            mods[mid] = {
                "id": mid,
                "name": info.get("name"), "type": info.get("type"),
                "ip": info.get("ip"), "port": info.get("port", 8080),
                "online": bool(info.get("online", False)),
                "upstream": info.get("upstream"), "downstream": info.get("downstream"),
                "state": st.get("state"), "alarms": st.get("alarms", []),
                "counts": st.get("counts"), "ready": st.get("ready"), "busy": st.get("busy"),
                "stale": (now - m.get("status_ts", 0)) > 10 if m.get("status_ts") else True,
            }
        return {"modules": mods, "chains": self.chains(mods), "self": self.p.module.id}

    def chains(self, mods: dict | None = None) -> list[list[str]]:
        """Order modules into upstream->downstream chains using discovery pointers."""
        mods = mods if mods is not None else {k: (v.get("info") or {}) for k, v in self.modules.items()}
        ids = set(mods)
        has_up = {mid for mid in ids
                  if (mods[mid].get("upstream") in ids)}
        heads = sorted(ids - has_up)
        chains, seen = [], set()
        for h in heads:
            chain, cur = [], h
            while cur and cur in ids and cur not in seen:
                chain.append(cur)
                seen.add(cur)
                cur = mods[cur].get("downstream")
            if chain:
                chains.append(chain)
        for mid in sorted(ids - seen):   # cycles / leftovers
            chains.append([mid])
        return chains

    def command(self, action: str, targets: list[str] | None = None, **extra) -> dict:
        base = self.p.mqtt.base_topic
        sent = []
        for mid in (targets or list(self.modules)):
            self.bus.publish(f"{base}/{mid}/cmd", {"action": action, **extra})
            sent.append(mid)
        return {"action": action, "sent": sent}


class FleetOta:
    def __init__(self, line: LineView):
        self.line = line
        self.state: dict = {"running": False, "log": [], "results": {}}
        self._task: asyncio.Task | None = None

    def _log(self, msg: str) -> None:
        log.info("fleet: %s", msg)
        self.state["log"].append({"ts": time.time(), "msg": msg})
        self.state["log"] = self.state["log"][-100:]

    async def start(self, targets: list[str] | None = None) -> dict:
        if self.state["running"]:
            raise RuntimeError("rollout already running")
        snap = self.line.snapshot()
        order = [mid for chain in snap["chains"] for mid in chain]
        if targets:
            order = [m for m in order if m in targets]
        mods = snap["modules"]
        order = [m for m in order if mods.get(m, {}).get("ip")]
        if not order:
            raise RuntimeError("no reachable modules")
        self.state = {"running": True, "targets": order, "current": None, "log": [], "results": {}}
        self._task = asyncio.create_task(self._run(order, mods), name="fleet-ota")
        return {"ok": True, "order": order}

    async def _run(self, order: list[str], mods: dict) -> None:
        try:
            async with httpx.AsyncClient(timeout=10) as http:
                for mid in order:
                    self.state["current"] = mid
                    base = f"http://{mods[mid]['ip']}:{mods[mid].get('port', 8080)}/api"
                    try:
                        st = (await http.post(f"{base}/ota/check")).json()
                        cur, avail = st.get("current"), st.get("available")
                        if not st.get("available_updater"):
                            self._log(f"{mid}: updater unavailable - skipped")
                            self.state["results"][mid] = "skipped"
                            continue
                        if not avail or avail == cur:
                            self._log(f"{mid}: already up to date ({cur})")
                            self.state["results"][mid] = "up_to_date"
                            continue
                        self._log(f"{mid}: applying {cur} -> {avail}")
                        (await http.post(f"{base}/ota/apply")).raise_for_status()   # e.g. 409: module is running
                        ok = await self._wait_version(http, base, avail, timeout=300)
                        self.state["results"][mid] = "updated" if ok else "failed"
                        self._log(f"{mid}: {'updated to ' + avail if ok else 'FAILED (auto-rollback on module)'}")
                        if not ok:
                            self._log("rollout stopped")
                            break
                    except Exception as e:  # noqa: BLE001
                        self.state["results"][mid] = "error"
                        self._log(f"{mid}: error {e} - rollout stopped")
                        break
        finally:
            self.state["running"] = False
            self.state["current"] = None

    async def _wait_version(self, http: httpx.AsyncClient, base: str, version: str,
                            timeout: float) -> bool:
        t_end = time.monotonic() + timeout
        while time.monotonic() < t_end:
            try:
                h = (await http.get(f"{base.removesuffix('/api')}/api/health")).json()
                if h.get("ok") and h.get("version") == version:
                    return True
            except Exception:  # noqa: BLE001
                pass
            await asyncio.sleep(3)
        return False
