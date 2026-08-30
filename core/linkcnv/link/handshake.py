"""Neighbour link: Ready/Busy handshake with upstream & downstream modules.

Signals (this module = M, upstream = U, downstream = D):
  M_READY  -> U : M can accept an item (idle/running, entry clear, no blocking alarm)
  U_BUSY   -> M : U is releasing an item toward M (carries carrier id over MQTT)
  D_READY  -> M : D can accept
  M_BUSY   -> D : M is releasing (exit sensor ON .. OFF + hold_ms)

Each signal can travel over hardwired I/O (profile handshake.*.ready_do/busy_di...),
MQTT (linkcnv/<neighbour_id>/handshake/{ready,busy}) or both. With both, inputs
are ANDed for READY (conservative) and ORed for BUSY (either edge starts us).

Also publishes discovery (retained) + status/alarm/carrier topics and accepts
`cmd` over MQTT (start/stop/reset/release/recipe). Everything is optional -
with mode "none" and mqtt.enabled=false the manager is inert.
"""
from __future__ import annotations

import logging
import socket
import time
from typing import TYPE_CHECKING, Any

from ..config.schema import HandshakeSide, Profile, SensorRole
from ..hal import Driver
from .mqtt import MqttBus

if TYPE_CHECKING:
    from ..control.controller import Controller

log = logging.getLogger("linkcnv.link")


class LinkManager:
    def __init__(self, profile: Profile, drivers: dict[str, Driver], bus: MqttBus | None,
                 controller: Controller):
        self.p = profile
        self.h = profile.handshake
        self.drivers = drivers
        self.bus = bus
        self.c = controller
        self.base = f"{profile.mqtt.base_topic}/{profile.module.id}"
        # inputs
        self.hw_up_busy = False
        self.hw_ds_ready = False
        self.mq_up_busy: bool | None = None       # None = never received
        self.mq_ds_ready: bool | None = None
        self.mq_up_carrier: str | None = None
        self.neighbour_seen: dict[str, float] = {}
        # outputs
        self.ready_out = False
        self.busy_out = False
        self._busy_until = 0.0
        self._prev_exit = False
        self._prev_up_busy = False
        self._handoff_deadline: float | None = None
        self.incoming_carriers: list[str] = []
        self.exiting_carrier: str | None = None
        self._last_status_pub = 0.0
        self.discovered: dict[str, dict] = {}
        self.stats = {"handoffs_in": 0, "handoffs_out": 0, "handoff_timeouts": 0}

    # ----------------------------------------------------------- lifecycle
    async def start(self) -> None:
        if self.bus is None:
            return
        await self.bus.connect()
        up, ds = self.h.upstream, self.h.downstream
        if "mqtt" in up.mode and up.module_id:
            self.bus.subscribe(f"{self.p.mqtt.base_topic}/{up.module_id}/handshake/busy", self._on_up_busy)
        if "mqtt" in ds.mode and ds.module_id:
            self.bus.subscribe(f"{self.p.mqtt.base_topic}/{ds.module_id}/handshake/ready", self._on_ds_ready)
        self.bus.subscribe(f"{self.base}/cmd", self._on_cmd)
        self.bus.subscribe(f"{self.p.mqtt.base_topic}/discovery/+", self._on_discovery)
        self.publish_discovery(online=True)
        prev_raise, prev_clear = self.c.alarms.on_raise, self.c.alarms.on_clear

        def on_raise(a):
            if prev_raise:
                prev_raise(a)
            self._pub("alarm", {**a.to_dict(), "event": "raise"})

        def on_clear(a):
            if prev_clear:
                prev_clear(a)
            self._pub("alarm", {**a.to_dict(), "event": "clear"})
        self.c.alarms.on_raise, self.c.alarms.on_clear = on_raise, on_clear

    async def stop(self) -> None:
        if self.bus is None:
            return
        try:
            self.publish_discovery(online=False)
            self.bus.publish(f"{self.base}/handshake/ready", {"ready": False}, retain=True)
            self.bus.publish(f"{self.base}/handshake/busy", {"busy": False}, retain=True)
            await self._set_hw(self.h.upstream, "ready_do", False)
            await self._set_hw(self.h.downstream, "busy_do", False)
        except Exception:  # noqa: BLE001
            pass
        await self.bus.close()

    # ----------------------------------------------------------- MQTT callbacks
    def _on_up_busy(self, topic: str, payload: Any) -> None:
        if isinstance(payload, dict):
            self.mq_up_busy = bool(payload.get("busy"))
            if self.mq_up_busy:
                self.mq_up_carrier = payload.get("carrier")
            self.neighbour_seen["upstream"] = time.time()

    def _on_ds_ready(self, topic: str, payload: Any) -> None:
        if isinstance(payload, dict):
            self.mq_ds_ready = bool(payload.get("ready"))
            self.neighbour_seen["downstream"] = time.time()

    def _on_cmd(self, topic: str, payload: Any) -> None:
        if not isinstance(payload, dict):
            return
        action = payload.get("action")
        if action not in ("start", "stop", "reset", "release", "recipe", "manual", "auto"):
            return
        args = {"name": payload["name"]} if action == "recipe" and "name" in payload else {}
        import asyncio
        asyncio.ensure_future(self._run_cmd(action, args))

    async def _run_cmd(self, action: str, args: dict) -> None:
        try:
            res = await self.c.send(action, **args)
            self.c.on_event("command", {"action": action, "source": "mqtt", "result": res})
        except Exception as e:  # noqa: BLE001
            self.c.on_event("command", {"action": action, "source": "mqtt", "error": str(e)})

    def _on_discovery(self, topic: str, payload: Any) -> None:
        mid = topic.rsplit("/", 1)[-1]
        if mid == self.p.module.id:
            return
        if isinstance(payload, dict):
            self.discovered[mid] = {**payload, "seen": time.time()}

    # ----------------------------------------------------------- per-cycle
    async def step(self) -> None:
        """Called by the controller every cycle after sensors are read."""
        now = time.monotonic()
        up, ds = self.h.upstream, self.h.downstream
        state = self.c.sm.state.value

        # --- read inputs
        if "hw" in up.mode and up.busy_di is not None:
            self.hw_up_busy = await self.drivers[up.driver].read_di(up.busy_di)
        if "hw" in ds.mode and ds.ready_di is not None:
            self.hw_ds_ready = await self.drivers[ds.driver].read_di(ds.ready_di)

        up_busy = self.upstream_busy()

        # --- upstream BUSY rising edge: prepare to receive
        if up_busy and not self._prev_up_busy:
            self.incoming_carriers.append(self.mq_up_carrier or f"C{int(time.time()*1000)%1000000}")
            self.mq_up_carrier = None
            self._handoff_deadline = now + self.h.handoff_timeout_ms / 1000
            self.c.seq.wake()
            if self.h.auto_start and state == "idle" and not self.c.alarms.has_blocking():
                try:
                    await self.c._handle_direct("start")
                except Exception as e:  # noqa: BLE001
                    log.info("auto start refused: %s", e)
        self._prev_up_busy = up_busy

        # --- entry consumed a carrier?
        entry = self.c._role_value(SensorRole.entry)
        if entry and self.incoming_carriers and self.c.seq.pending_carrier is None:
            self.c.seq.pending_carrier = self.incoming_carriers.pop(0)
            self._handoff_deadline = None
            self.stats["handoffs_in"] += 1
            self.c.alarms.clear("HANDOFF_TIMEOUT")
        if self._handoff_deadline and now > self._handoff_deadline:
            self._handoff_deadline = None
            self.stats["handoff_timeouts"] += 1
            self.c.alarms.raise_("HANDOFF_TIMEOUT", "upstream signalled BUSY but no item arrived", "warning")

        # --- our READY (to upstream)
        entry_clear = not entry if self.h.ready_requires_entry_clear else True
        ready = state in ("idle", "running") and entry_clear and not self.c.alarms.has_blocking()
        if ready != self.ready_out:
            self.ready_out = ready
            await self._set_hw(up, "ready_do", ready)
            self._pub("handshake/ready", {"ready": ready, "module": self.p.module.id}, retain=True)

        # --- our BUSY (to downstream): exit sensor ON while releasing (not holding), + hold
        exit_ = bool(self.c._role_value(SensorRole.exit))
        releasing = exit_ and state == "running" and not self.c.seq.holding
        if releasing:
            self._busy_until = now + self.h.hold_ms / 1000
            if self.exiting_carrier is None:
                self.exiting_carrier = self.c.seq.exit_carrier
        if not exit_ and self._prev_exit and self.exiting_carrier is not None:
            self._pub("carrier", {"id": self.exiting_carrier, "from": self.p.module.id,
                                  "to": ds.module_id, "ts": time.time()})
            self.stats["handoffs_out"] += 1
            self.exiting_carrier = None
        self._prev_exit = exit_
        busy = now < self._busy_until
        if busy != self.busy_out:
            self.busy_out = busy
            await self._set_hw(ds, "busy_do", busy)
            self._pub("handshake/busy", {"busy": busy, "carrier": self.exiting_carrier,
                                         "module": self.p.module.id}, retain=True)

        # --- periodic status
        if self.bus and (time.time() - self._last_status_pub) * 1000 >= self.p.mqtt.status_period_ms:
            self._last_status_pub = time.time()
            snap = self.c.snapshot()
            self._pub("status", {"state": snap["state"], "items_in_transit": snap["items_in_transit"],
                                 "alarms": [a["code"] for a in snap["alarms"]], "counts": snap["counts"],
                                 "ready": self.ready_out, "busy": self.busy_out, "ts": snap["ts"]},
                      retain=True)

    # ----------------------------------------------------------- queries
    def upstream_busy(self) -> bool:
        m = self.h.upstream.mode
        vals = []
        if "hw" in m:
            vals.append(self.hw_up_busy)
        if "mqtt" in m:
            vals.append(bool(self.mq_up_busy))
        return any(vals)

    def downstream_ready(self) -> bool:
        """Conservative: if a channel is configured it must say READY. No downstream -> True."""
        m = self.h.downstream.mode
        if m == "none":
            return True
        ok = True
        if "hw" in m:
            ok = ok and self.hw_ds_ready
        if "mqtt" in m:
            ok = ok and bool(self.mq_ds_ready)
        return ok

    def snapshot(self) -> dict:
        return {
            "mqtt": bool(self.bus and self.bus.connected),
            "upstream": {"mode": self.h.upstream.mode, "id": self.h.upstream.module_id,
                         "busy": self.upstream_busy(), "ready_out": self.ready_out,
                         "seen": self.neighbour_seen.get("upstream")},
            "downstream": {"mode": self.h.downstream.mode, "id": self.h.downstream.module_id,
                           "ready": self.downstream_ready(), "busy_out": self.busy_out,
                           "seen": self.neighbour_seen.get("downstream")},
            "incoming_carriers": list(self.incoming_carriers),
            "stats": self.stats,
            "discovered": self.discovered,
        }

    # ----------------------------------------------------------- helpers
    def publish_discovery(self, online: bool) -> None:
        self._pub_abs(f"{self.p.mqtt.base_topic}/discovery/{self.p.module.id}", {
            "id": self.p.module.id, "name": self.p.module.name, "type": self.p.module.type,
            "ip": _local_ip(), "port": 8080, "online": online,
            "upstream": self.h.upstream.module_id, "downstream": self.h.downstream.module_id,
            "ts": time.time(),
        }, retain=True)

    def _pub(self, sub: str, payload: dict, retain: bool = False) -> None:
        self._pub_abs(f"{self.base}/{sub}", payload, retain)

    def _pub_abs(self, topic: str, payload: dict, retain: bool = False) -> None:
        if self.bus is not None:
            self.bus.publish(topic, payload, retain=retain)

    async def _set_hw(self, side: HandshakeSide, key: str, value: bool) -> None:
        ch = getattr(side, key)
        if "hw" in side.mode and ch is not None and side.driver in self.drivers:
            d = self.drivers[side.driver]
            if d.connected:
                await d.write_do(ch, value)


def _local_ip() -> str:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:  # noqa: BLE001
        return "127.0.0.1"
