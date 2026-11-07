"""Simulation driver: models a conveyor with items moving entry->exit.

Used for development, CI and the demo UI. The sequencer doesn't know it's a
simulation - it just reads sensors. Items can be injected via `inject_item()`
(exposed through the API) and move at a speed proportional to the motor
speed. Sensor channels bound to point roles (entry/exit/mid/accel/decel) are
set by the physics from each sensor's position along the belt.
"""
from __future__ import annotations

import time

from ..config.schema import MotorCfg
from .base import Driver, MotorStatus


class SimDriver(Driver):
    kind = "sim"

    def __init__(self, name: str, params: dict):
        super().__init__(name, params)
        self.di: dict[int, bool] = {}
        self.do: dict[int, bool] = {}
        self.motors: dict[str, MotorStatus] = {}
        # physics
        self.length_mm: float = float(params.get("length_mm", 1000))
        self.mm_per_s_at_100: float = float(params.get("mm_per_s", 500))
        self.items: list[dict] = []          # {pos_mm, id}
        self.item_len_mm = float(params.get("item_len_mm", 200))
        self.entry_ch: int | None = params.get("entry_ch")
        self.exit_ch: int | None = params.get("exit_ch")
        self.estop_ch: int | None = params.get("estop_ch")
        self.point_chs: dict[int, float] = {}   # DI channel -> position (mm) of other point sensors
        # diverter: items crossing divert_pos while any diverter output is ON leave on the branch
        self.diverter_chs: list[int] = []
        self.divert_pos: float | None = None
        self.branch_len_mm: float = float(params.get("branch_len_mm", 800))
        self.diverted = 0
        self.forced_di: dict[int, bool] = {}   # manual overrides from UI
        self._last = time.monotonic()
        self.released: list[dict] = []        # items that left the exit end

    async def read_di(self, ch: int) -> bool:
        if ch in self.forced_di:
            return self.forced_di[ch]
        return self.di.get(ch, False)

    async def write_do(self, ch: int, value: bool) -> None:
        self.do[ch] = bool(value)

    async def motor_setup(self, m: MotorCfg) -> None:
        self.motors.setdefault(m.name, MotorStatus())

    async def motor_run(self, m: MotorCfg, direction: str, speed_pct: float) -> None:
        st = self.motors.setdefault(m.name, MotorStatus())
        st.running = speed_pct > 0
        st.direction = direction
        st.speed_pct = speed_pct
        st.actual_hz = m.max_hz * speed_pct / 100
        st.current_a = 0.8 + 3.0 * speed_pct / 100 if st.running else 0.0

    async def motor_stop(self, m: MotorCfg) -> None:
        st = self.motors.setdefault(m.name, MotorStatus())
        st.running = False
        st.speed_pct = 0
        st.actual_hz = 0
        st.current_a = 0

    async def motor_reset(self, m: MotorCfg) -> None:
        st = self.motors.setdefault(m.name, MotorStatus())
        st.fault = False
        st.fault_code = 0

    async def motor_status(self, m: MotorCfg) -> MotorStatus:
        self.tick()
        return self.motors.setdefault(m.name, MotorStatus())

    async def all_off(self) -> None:
        for k in list(self.do):
            self.do[k] = False
        for st in self.motors.values():
            st.running = False
            st.speed_pct = 0
            st.actual_hz = 0
            st.current_a = 0

    # ---- simulation helpers ------------------------------------------
    def inject_item(self, item_id: str | None = None) -> dict:
        item = {"id": item_id or f"ITEM-{int(time.time()*1000)%100000}", "pos_mm": 0.0}
        self.items.append(item)
        self._update_sensors()
        return item

    def clear_items(self) -> None:
        """Remove every item from the belt (operator reset)."""
        self.items.clear()
        self._update_sensors()

    def force_di(self, ch: int, value: bool | None) -> None:
        if value is None:
            self.forced_di.pop(ch, None)
        else:
            self.forced_di[ch] = value

    def set_fault(self, motor: str, code: int = 1) -> None:
        st = self.motors.setdefault(motor, MotorStatus())
        st.fault = code != 0
        st.fault_code = code
        if st.fault:
            st.running = False

    def tick(self) -> None:
        now = time.monotonic()
        dt = now - self._last
        self._last = now
        if not self.motors:
            return
        # first motor drives the belt
        st = next(iter(self.motors.values()))
        v = 0.0
        if st.running and not st.fault:
            v = self.mm_per_s_at_100 * st.speed_pct / 100
            if st.direction == "rev":
                v = -v
        blocked_by_stopper = any(self.do.get(ch) for ch in self.params.get("stopper_chs", []))
        div_on = self.divert_pos is not None and any(self.do.get(ch) for ch in self.diverter_chs)
        for it in self.items:
            if it.get("branch_mm") is not None:          # already on the branch: keeps moving away
                it["branch_mm"] += abs(v) * dt
                continue
            old = it["pos_mm"]
            new = old + v * dt
            if blocked_by_stopper and new >= self.length_mm - self.item_len_mm / 2:
                new = self.length_mm - self.item_len_mm / 2
            if div_on and v > 0 and old < self.divert_pos <= new:
                it["pos_mm"] = self.divert_pos
                it["branch_mm"] = new - self.divert_pos
                continue
            it["pos_mm"] = new
        # items past the end (or the end of the branch) leave
        left = [it for it in self.items if it["pos_mm"] > self.length_mm + self.item_len_mm / 2
                or it["pos_mm"] < -self.item_len_mm
                or (it.get("branch_mm") or 0) > self.branch_len_mm]
        for it in left:
            self.items.remove(it)
            self.released.append(it)
            if it.get("branch_mm") is not None:
                self.diverted += 1
        self._update_sensors()

    def _update_sensors(self) -> None:
        half = self.item_len_mm / 2

        def occupied(pos: float) -> bool:
            return any(abs(it["pos_mm"] - pos) <= half for it in self.items if it.get("branch_mm") is None)

        if self.entry_ch is not None:
            self.di[self.entry_ch] = occupied(0.0)
        if self.exit_ch is not None:
            self.di[self.exit_ch] = occupied(self.length_mm)
        # positioned sensors (incl. entry/exit when wired from a profile) override the defaults
        for ch, pos in self.point_chs.items():
            self.di[ch] = occupied(pos)
        if self.estop_ch is not None:
            # NC contact: healthy == HIGH
            self.di.setdefault(self.estop_ch, True)

    def snapshot(self) -> dict:
        return {
            "items": [{"id": i["id"], "pos_mm": round(i["pos_mm"], 1),
                       "branch_mm": None if i.get("branch_mm") is None else round(i["branch_mm"], 1)}
                      for i in self.items],
            "length_mm": self.length_mm,
            "released": len(self.released),
            "diverted": self.diverted,
            "branch_len_mm": self.branch_len_mm,
            "forced_di": dict(self.forced_di),
        }
