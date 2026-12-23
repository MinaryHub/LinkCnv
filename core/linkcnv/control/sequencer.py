"""Transport sequencer: decides motor/actuator commands each cycle while Running.

Rules (all driven by recipe + sensor roles, no conveyor-specific code):
  * Item enters (entry sensor rising edge)  -> start jam timer for that item
  * Item reaches exit sensor               -> clear jam timer
       - stop_at_exit: stop motor (accumulate), hold stopper ON
       - else: release after release_delay_ms (Phase 2: wait downstream Ready)
  * Jam: an item entered but exit not seen within jam_timeout_ms -> JAM
  * Jam: exit sensor blocked for jam_timeout_ms while motor running (item stuck) -> JAM
    Jam timers run on *belt time*: they only advance while the belt is commanded to move and
    slow down with it, so accumulation, waiting for the neighbour or a reduced speed can't
    produce a false jam.
  * idle_stop_ms > 0: stop motor if no items present for that long
  * Speed zones (optional accel / decel role sensors):
       - accel sensor rising edge -> run at accel_speed_pct
         (until that item reaches the decel sensor, or the exit if there is none)
       - decel sensor rising edge -> run at decel_speed_pct until that item leaves the exit
       - decel wins over accel; zones are counted per item so several items can overlap
  * Routing (diverter / tilt, needs a `diverter` actuator + `divert` role sensor):
       - each item gets a route when it enters: recipe.divert_mode, or an explicit
         per-item flag (`pending_route`, from the API / UI / upper level)
       - divert sensor rising edge: the next item to reach the diverter is looked up;
         divert -> diverter output ON; straight -> output OFF
       - divert sensor falling edge of a diverted item: it left on the branch -> removed
         from tracking (counts["divert"]), output stays ON for divert_hold_ms
Phase 2 hook: `downstream_ready` callable; when False items are held at exit.
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from fnmatch import fnmatchcase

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
    zone: str = "normal"           # normal | accel | decel
    divert: bool = False           # diverter output


@dataclass
class Sequencer:
    profile: Profile
    downstream_ready: object = None   # callable() -> bool (Phase 2)
    _prev_entry: bool = False
    _prev_exit: bool = False
    _in_transit: list[float] = field(default_factory=list)  # belt time at entry, per item
    _belt_t: float = 0.0           # belt time (s): wall time scaled by commanded / recipe speed
    _last_step: float | None = None
    _exit_since: float | None = None
    _exit_arrived_at: float | None = None
    _last_item_seen: float = field(default_factory=time.monotonic)
    _holding: bool = False
    counts: dict = field(default_factory=lambda: {"in": 0, "out": 0, "jams": 0, "divert": 0})
    carriers: list[str] = field(default_factory=list)   # ids of items in transit (FIFO)
    pending_carrier: str | None = None                   # id offered by link for next entry
    exit_carrier: str | None = None                      # id currently at exit
    _prev_accel: bool = False
    _prev_decel: bool = False
    _accel_n: int = 0              # items currently in the accel zone
    _decel_n: int = 0              # items currently in the decel zone
    zone: str = "normal"
    divert: bool = False                                 # diverter output this cycle
    routes: list[bool] = field(default_factory=list)     # per item in transit: True = divert (FIFO)
    pending_route: bool | None = None                    # route for the next entering item (overrides mode)
    last_diverted: str | None = None
    _prev_div: bool = False
    _past_div: int = 0             # items at the head of the FIFO that already passed the diverter straight
    _div_idx: int | None = None    # FIFO index of the item being diverted right now
    _div_off_at: float | None = None
    _alt_n: int = 0

    def reset(self) -> None:
        self._last_step = None
        self._in_transit.clear()
        self._exit_since = None
        self._exit_arrived_at = None
        self._holding = False
        self._prev_entry = self._prev_exit = False
        self._last_item_seen = time.monotonic()
        self.carriers.clear()
        self.pending_carrier = None
        self.exit_carrier = None
        self._prev_accel = self._prev_decel = False
        self._accel_n = self._decel_n = 0
        self.zone = "normal"
        # pending_route is kept on purpose: an operator may flag the next item before pressing start
        self.routes.clear()
        self.divert = False
        self._prev_div = False
        self._past_div = 0
        self._div_idx = None
        self._div_off_at = None

    def _decide_route(self, carrier: str) -> bool:
        r = self.profile.recipe
        if not self.profile.has_diverter:
            self.pending_route = None
            return False
        if self.pending_route is not None:
            v, self.pending_route = self.pending_route, None
            return v
        m = r.divert_mode
        if m == "all":
            return True
        if m == "alternate":
            self._alt_n += 1
            return self._alt_n % 2 == 0
        if m == "pattern":
            pats = [x.strip() for x in r.divert_pattern.split(",") if x.strip()]
            return any(fnmatchcase(carrier, p) for p in pats)
        return False

    @property
    def holding(self) -> bool:
        return self._holding

    def wake(self) -> None:
        """Neighbour announced an incoming item: cancel idle-stop."""
        self._last_item_seen = time.monotonic()

    def step(self, entry: bool | None, exit_: bool | None, motor_running: bool,
             accel: bool | None = None, decel: bool | None = None,
             divert: bool | None = None, belt_rate: float = 1.0) -> SeqOutputs:
        """`belt_rate`: commanded speed / recipe speed of the last cycle (0..1)."""
        r: Recipe = self.profile.recipe
        now = time.monotonic()
        if motor_running and self._last_step is not None:
            self._belt_t += (now - self._last_step) * max(0.0, min(1.0, belt_rate))
        self._last_step = now
        belt = self._belt_t
        out = SeqOutputs(direction=r.direction, speed_pct=r.speed_pct)

        # --- entry edge
        if entry is not None:
            if entry and not self._prev_entry:
                self._in_transit.append(belt)
                cid = self.pending_carrier or f"C{int(time.time()*1000)%1000000}"
                self.carriers.append(cid)
                self.routes.append(self._decide_route(cid))
                self.pending_carrier = None
                self.counts["in"] += 1
            self._prev_entry = entry
            if entry:
                self._last_item_seen = now

        # --- speed zones (edges); exit edges are applied below
        if accel is not None:
            if accel and not self._prev_accel:
                self._accel_n += 1
            self._prev_accel = accel
        if decel is not None:
            if decel and not self._prev_decel:
                self._decel_n += 1
                self._accel_n = max(0, self._accel_n - 1)
            self._prev_decel = decel
        # --- routing at the diverter
        if divert is not None:
            if divert and not self._prev_div:
                idx = self._past_div
                if idx < len(self.routes) and self.routes[idx]:
                    self._div_idx = idx            # this item leaves on the branch
                    self._div_off_at = None
                elif idx < len(self.routes):
                    self._past_div += 1            # goes straight: arm must be out of the way
                    self._div_off_at = None
            if not divert and self._prev_div and self._div_idx is not None:
                i = self._div_idx
                if i < len(self._in_transit):
                    self._in_transit.pop(i)
                    self.last_diverted = self.carriers.pop(i) if i < len(self.carriers) else None
                    self.routes.pop(i)
                self.counts["divert"] += 1
                self._div_idx = None
                self._div_off_at = now + r.divert_hold_ms / 1000
                # a diverted item never reaches the zones after the diverter
                self._accel_n = min(self._accel_n, len(self._in_transit))
                self._decel_n = min(self._decel_n, len(self._in_transit))
            self._prev_div = divert
        self.divert = self._div_idx is not None or (self._div_off_at is not None and now < self._div_off_at)
        out.divert = self.divert

        exit_rise = bool(exit_) and not self._prev_exit
        exit_fall = exit_ is not None and not exit_ and self._prev_exit

        # --- exit handling
        if exit_ is not None:
            if exit_ and not self._prev_exit:
                # item arrived at exit
                if self._in_transit:
                    self._in_transit.pop(0)
                if self.routes:
                    self.routes.pop(0)
                if self._past_div:
                    self._past_div -= 1
                if self._div_idx:
                    self._div_idx -= 1
                self.exit_carrier = self.carriers.pop(0) if self.carriers else None
                self._exit_arrived_at = now
                self._exit_since = belt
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
                    self._exit_since = belt

            # stuck at exit while running (not holding) -> jam
            if exit_ and not self._holding and motor_running and self._exit_since is not None:
                if (belt - self._exit_since) * 1000 > r.jam_timeout_ms:
                    out.jam = "exit_blocked"

        # --- in-transit timeout
        if exit_ is not None and self._in_transit and motor_running:
            if (belt - self._in_transit[0]) * 1000 > r.jam_timeout_ms:
                out.jam = "transit_timeout"

        # --- idle stop
        if r.idle_stop_ms > 0 and not self._in_transit and not (exit_ or entry):
            if (now - self._last_item_seen) * 1000 > r.idle_stop_ms:
                out.motor_run = False

        # --- zone bookkeeping + speed
        if exit_rise and decel is None:
            self._accel_n = max(0, self._accel_n - 1)
        if exit_fall:
            self._decel_n = max(0, self._decel_n - 1)
        if entry is not None and not self._in_transit and not exit_ and not entry \
                and not accel and not decel and not divert:
            self._accel_n = self._decel_n = 0       # belt empty: drop stale zone state
        self.zone = "decel" if self._decel_n else "accel" if self._accel_n else "normal"
        out.zone = self.zone
        if self.zone == "decel":
            out.speed_pct = r.decel_speed_pct
        elif self.zone == "accel":
            out.speed_pct = r.accel_speed_pct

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
