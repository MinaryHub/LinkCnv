"""Robot pick/place gateway.

Pick (robot removes the item held at this module's exit):
  * recipe stop_at_exit=true holds the item; when robot.enabled and an item is
    holding at exit, publish MQTT `robot/request` (retained)
    {"op":"pick","slot":"exit","carrier":id,"module":id} and expose it at
    GET /api/robot/task.
  * The robot picks; the exit sensor clearing completes the task automatically
    (physical truth wins). `POST /api/robot/done` / MQTT `robot/done` is an
    optional explicit ack carrying the carrier id.
  * pick_timeout_ms unanswered -> ROBOT_TIMEOUT warning (keeps holding).

Place (robot puts an item onto this module):
  * Robot asks GET /api/robot/place_ready -> {"ready": bool} (state ok + entry
    clear + no incoming handoff) and may pass ?carrier= to pre-assign the id
    via POST /api/robot/place {carrier} which reserves and sets pending_carrier.
  * Entry sensor detecting the item finishes the flow (counts as normal entry).
"""
from __future__ import annotations

import time
from typing import TYPE_CHECKING, Any

from ..config.schema import SensorRole

if TYPE_CHECKING:
    from ..control.controller import Controller


class RobotGateway:
    def __init__(self, controller: Controller):
        self.c = controller
        self.cfg = controller.profile.northbound.robot
        self.task: dict | None = None          # active pick request
        self._req_ts = 0.0
        self.place_reservation: dict | None = None
        self.stats = {"picks": 0, "places": 0, "timeouts": 0}
        bus = controller.link.bus if controller.link else None
        self.bus = bus
        self.base = f"{controller.profile.mqtt.base_topic}/{controller.profile.module.id}"
        if bus is not None:
            bus.subscribe(f"{self.base}/robot/done", self._on_done)
            bus.subscribe(f"{self.base}/robot/place", self._on_place)

    # ------------------------------------------------------------- cycle
    async def step(self) -> None:
        now = time.monotonic()
        seq = self.c.seq
        exit_ = bool(self.c._role_value(SensorRole.exit))

        # pick request lifecycle
        holding_item = exit_ and seq.holding and self.c.sm.state.value == "running"
        if holding_item and self.task is None:
            self.task = {"op": "pick", "slot": "exit", "carrier": seq.exit_carrier,
                         "module": self.c.profile.module.id, "ts": time.time()}
            self._req_ts = now
            self._pub("robot/request", self.task, retain=True)
            self.c.on_event("robot", {"event": "request", **self.task})
        if self.task is not None and not exit_:
            # item physically gone -> task complete
            self.stats["picks"] += 1
            self.c.alarms.clear("ROBOT_TIMEOUT")
            self._pub("robot/request", {"op": None}, retain=True)
            self.c.on_event("robot", {"event": "done", "carrier": self.task.get("carrier")})
            self.task = None
        if (self.task is not None and self.cfg.pick_timeout_ms > 0
                and (now - self._req_ts) * 1000 > self.cfg.pick_timeout_ms
                and "ROBOT_TIMEOUT" not in self.c.alarms.active):
            self.stats["timeouts"] += 1
            self.c.alarms.raise_("ROBOT_TIMEOUT", "robot did not pick within timeout", "warning")

        # place reservation lifecycle: entry sensor consumed it
        if self.place_reservation is not None:
            entry = bool(self.c._role_value(SensorRole.entry))
            if entry:
                self.stats["places"] += 1
                self.c.on_event("robot", {"event": "placed", **self.place_reservation})
                self.place_reservation = None
            elif time.time() - self.place_reservation["ts"] > 60:
                self.place_reservation = None  # stale reservation expires

    # ------------------------------------------------------------- queries / commands
    def place_ready(self) -> bool:
        state_ok = self.c.sm.state.value in ("idle", "running")
        entry_clear = not bool(self.c._role_value(SensorRole.entry))
        no_incoming = not (self.c.link and self.c.link.incoming_carriers)
        return state_ok and entry_clear and no_incoming and not self.c.alarms.has_blocking()

    def reserve_place(self, carrier: str | None) -> dict:
        if not self.place_ready():
            raise RuntimeError("not ready for place")
        self.place_reservation = {"carrier": carrier, "ts": time.time()}
        if carrier:
            self.c.seq.pending_carrier = carrier
        self.c.seq.wake()
        return {"ok": True, "reserved": self.place_reservation}

    def done(self, carrier: str | None = None) -> dict:
        """Explicit ack from robot; releases hold so the belt can also run items out."""
        self.c.seq.release_manual()
        self.c.alarms.clear("ROBOT_TIMEOUT")
        return {"ok": True, "carrier": carrier or (self.task or {}).get("carrier")}

    def snapshot(self) -> dict:
        return {"enabled": self.cfg.enabled, "task": self.task,
                "place_ready": self.place_ready(),
                "place_reservation": self.place_reservation, "stats": self.stats}

    # ------------------------------------------------------------- mqtt
    def _on_done(self, topic: str, payload: Any) -> None:
        self.done((payload or {}).get("carrier") if isinstance(payload, dict) else None)

    def _on_place(self, topic: str, payload: Any) -> None:
        try:
            self.reserve_place((payload or {}).get("carrier") if isinstance(payload, dict) else None)
        except RuntimeError:
            self._pub("robot/place_rejected", {"reason": "not ready", "ts": time.time()})

    def _pub(self, sub: str, payload: dict, retain: bool = False) -> None:
        if self.bus is not None:
            self.bus.publish(f"{self.base}/{sub}", payload, retain=retain)
