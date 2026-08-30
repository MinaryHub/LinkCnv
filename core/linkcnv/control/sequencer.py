"""Transport sequencer: decides motor/actuator commands each cycle while Running.

Rules (all driven by recipe + sensor roles, no conveyor-specific code):
  * Item enters (entry sensor rising edge)  -> start jam timer for that item
  * Item reaches exit sensor               -> clear jam timer
       - stop_at_exit: stop motor (accumulate), hold stopper ON
       - else: release after release_delay_ms (Phase 2: wait downstream Ready)
  * Jam: an item entered but exit not seen within jam_timeout_ms -> JAM
  * Jam: exit sensor blocked for jam_timeout_ms while motor running (item stuck) -> JAM
  * idle_stop_ms > 0: stop motor if no items present for that long
Phase 2 hook: `downstream_ready` callable; when False items are held at exit.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field

from ..config.schema import Profile, Recipe


@dataclass
class SeqOutputs:
    motor_run: bool = True
    direction: str = "fwd"
    speed_pct: float = 0.0
    stopper: bool = False          # True = block
    jam: str | None = None         # jam reason or None
    items_in_transit: int = 0
    item_at_exit: bool = False


@dataclass
class Sequencer:
    profile: Profile
    downstream_ready: object = None   # callable() -> bool (Phase 2)
    _prev_entry: bool = False
    _prev_exit: bool = False
    _in_transit: list[float] = field(default_factory=list)  # entry timestamps
    _exit_since: float | None = None
    _exit_arrived_at: float | None = None
    _last_item_seen: float = field(default_factory=time.monotonic)
    _holding: bool = False
    counts: dict = field(default_factory=lambda: {"in": 0, "out": 0, "jams": 0})
    carriers: list[str] = field(default_factory=list)   # ids of items in transit (FIFO)
    pending_carrier: str | None = None                   # id offered by link for next entry
    exit_carrier: str | None = None                      # id currently at exit

    def reset(self) -> None:
        self._in_transit.clear()
        self._exit_since = None
        self._exit_arrived_at = None
        self._holding = False
        self._prev_entry = self._prev_exit = False
        self._last_item_seen = time.monotonic()
        self.carriers.clear()
        self.pending_carrier = None
        self.exit_carrier = None

    @property
    def holding(self) -> bool:
        return self._holding

    def wake(self) -> None:
        """Neighbour announced an incoming item: cancel idle-stop."""
        self._last_item_seen = time.monotonic()

    def step(self, entry: bool | None, exit_: bool | None, motor_running: bool) -> SeqOutputs:
        r: Recipe = self.profile.recipe
        now = time.monotonic()
        out = SeqOutputs(direction=r.direction, speed_pct=r.speed_pct)

        # --- entry edge
        if entry is not None:
            if entry and not self._prev_entry:
                self._in_transit.append(now)
                self.carriers.append(self.pending_carrier or f"C{int(time.time()*1000)%1000000}")
                self.pending_carrier = None
                self.counts["in"] += 1
            self._prev_entry = entry
            if entry:
                self._last_item_seen = now

        # --- exit handling
        if exit_ is not None:
            if exit_ and not self._prev_exit:
                # item arrived at exit
                if self._in_transit:
                    self._in_transit.pop(0)
                self.exit_carrier = self.carriers.pop(0) if self.carriers else None
                self._exit_arrived_at = now
                self._exit_since = now
                self._holding = r.stop_at_exit or r.release_delay_ms > 0 or self._ds_blocked()
            if not exit_ and self._prev_exit:
                # item left the exit sensor
                self.counts["out"] += 1
                self.exit_carrier = None
                self._exit_since = None
                self._exit_arrived_at = None
                self._holding = False
            self._prev_exit = exit_
            if exit_:
                self._last_item_seen = now
            out.item_at_exit = exit_

            if exit_ and self._holding:
                waited_ms = (now - (self._exit_arrived_at or now)) * 1000
                release = (not r.stop_at_exit) and waited_ms >= r.release_delay_ms and not self._ds_blocked()
                if release:
                    self._holding = False
                else:
                    out.stopper = True
                    if r.stop_at_exit or self._ds_blocked():
                        out.motor_run = False
                    # while intentionally holding, don't count as jam
                    self._exit_since = now

            # stuck at exit while running (not holding) -> jam
            if exit_ and not self._holding and motor_running and self._exit_since is not None:
                if (now - self._exit_since) * 1000 > r.jam_timeout_ms:
                    out.jam = "exit_blocked"

        # --- in-transit timeout
        if exit_ is not None and self._in_transit and motor_running:
            if (now - self._in_transit[0]) * 1000 > r.jam_timeout_ms:
                out.jam = "transit_timeout"

        # --- idle stop
        if r.idle_stop_ms > 0 and not self._in_transit and not (exit_ or entry):
            if (now - self._last_item_seen) * 1000 > r.idle_stop_ms:
                out.motor_run = False

        out.items_in_transit = len(self._in_transit)
        if out.jam:
            self.counts["jams"] += 1
        return out

    def _ds_blocked(self) -> bool:
        if self.downstream_ready is None:
            return False
        try:
            return not bool(self.downstream_ready())
        except Exception:  # noqa: BLE001
            return False

    def release_manual(self) -> None:
        """Operator/upper-level: release item held at exit (stop_at_exit mode)."""
        self._holding = False
