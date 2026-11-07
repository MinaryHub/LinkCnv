"""Simulation driver: models a conveyor with items moving entry->exit.

Used for development, CI and the demo/3D UI. The sequencer doesn't know it's a
simulation - it just reads sensors.

Physics (1-D along the conveyor, positions in mm from the entry end, item
position = item centre):
  * items move with the belt at a speed proportional to the first motor's
    speed (`mm_per_s` at 100%, or derived from motor pulley/gear geometry);
  * items can't overlap: an item touching the one in front queues behind it
    (accumulation), and an active stopper holds the leading item at the exit end;
  * every point sensor (entry / mid / exit / accel / decel / divert / any sensor
    with pos_mm) is ON while some item on the main line covers its position;
  * diverter: an item crossing `divert_pos` while a diverter output is ON leaves
    the main line onto a branch (`branch_mm`), then disappears after `branch_len_mm`;
  * items run off the end (or the branch) are "released";
  * optional auto-feed drops a new item at the entry every N ms when there is room;
  * motor current rises with the weight carried (useful for diagnostics demos).

Items can be injected at the entry (`inject_item`) or placed anywhere
(`place_item`) - both exposed via POST /api/sim.
"""
from __future__ import annotations

import random
import time

from ..config.schema import AnalogInCfg, AnalogOutCfg, MotorCfg
from . import analog as A
from .base import Driver, MotorStatus

# size presets for virtual items: (length, width, height mm, weight kg, colour)
ITEM_SIZES: dict[str, tuple[float, float, float, float, str]] = {
    "small": (150, 200, 120, 2.0, "#f59e0b"),
    "medium": (250, 300, 200, 6.0, "#d97706"),
    "large": (400, 400, 300, 15.0, "#b45309"),
    "tote": (350, 300, 180, 8.0, "#2563eb"),
    "pallet": (800, 450, 150, 40.0, "#a16207"),
}


class SimDriver(Driver):
    kind = "sim"

    def __init__(self, name: str, params: dict):
        super().__init__(name, params)
        self.di: dict[int, bool] = {}
        self.do: dict[int, bool] = {}
        self.ao: dict[int, float] = {}         # analog outputs (fraction of full scale)
        self.motors: dict[str, MotorStatus] = {}
        # physics
        self.length_mm: float = float(params.get("length_mm", 1000))
        self.mm_per_s_at_100: float = float(params.get("mm_per_s", 500))
        # {id, pos_mm, len_mm, width_mm, height_mm, weight_kg, color}
        self.items: list[dict] = []
        self.item_len_mm = float(params.get("item_len_mm", 200))
        self.item_width_mm = float(params.get("item_width_mm", 300))
        self.item_height_mm = float(params.get("item_height_mm", 150))
        self.entry_ch: int | None = params.get("entry_ch")
        self.exit_ch: int | None = params.get("exit_ch")
        self.estop_ch: int | None = params.get("estop_ch")
        self.point_chs: dict[int, float] = {}  # DI channel -> sensor position (mm)
        self.point_inv: set[int] = set()       # NC point sensors (raw signal inverted)
        # diverter: items crossing divert_pos while any diverter output is ON leave on the branch
        self.diverter_chs: list[int] = []
        self.divert_pos: float | None = None
        self.branch_len_mm: float = float(params.get("branch_len_mm", 800))
        self.diverted = 0
        self.forced_di: dict[int, bool] = {}   # manual overrides from UI
        self._last = time.monotonic()
        self.released: list[dict] = []        # items that left the exit end
        self.amps_per_kg = float(params.get("amps_per_kg", 0.05))
        # auto feed
        self.auto_feed_ms: int = 0
        self.auto_feed_size: str = "random"
        self.max_items: int = int(params.get("max_items", 30))
        self._next_feed = 0.0
        self._seq = 0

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
        st.current_a = self._current(st)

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
        st = self.motors.setdefault(m.name, MotorStatus())
        if st.running:
            st.current_a = self._current(st)
        return st

    async def all_off(self) -> None:
        for k in list(self.do):
            self.do[k] = False
        for k in list(self.ao):
            self.ao[k] = 0.0
        for st in self.motors.values():
            st.running = False
            st.speed_pct = 0
            st.actual_hz = 0
            st.current_a = 0

    # ---- analog: outputs are recorded, inputs mirror the simulated motor ----
    async def write_ao(self, cfg: AnalogOutCfg, fraction: float) -> None:
        self.ao[cfg.channel] = round(max(0.0, min(1.0, fraction)), 4)

    async def read_ai(self, cfg: AnalogInCfg, motor: MotorCfg | None = None) -> float:
        st = self.motors.get(motor.name) if motor else next(iter(self.motors.values()), None)
        if st is None:
            return A.value_to_fraction(cfg, cfg.value_min)
        if cfg.quantity == "current_a":
            v = st.current_a
        elif cfg.quantity == "rpm":
            v = (motor.max_rpm if motor else 1750) * st.speed_pct / 100 if st.running else 0.0
        else:
            v = st.actual_hz
        return A.value_to_fraction(cfg, v)

    def _current(self, st: MotorStatus) -> float:
        if not st.running:
            return 0.0
        load = sum(it["weight_kg"] for it in self.items
                   if 0 <= it["pos_mm"] <= self.length_mm and it.get("branch_mm") is None)
        return round(0.8 + 3.0 * st.speed_pct / 100 + self.amps_per_kg * load, 3)

    # ---- simulation helpers ------------------------------------------
    def _new_item(self, item_id: str | None, pos_mm: float, size: str | None = None,
                  length_mm: float | None = None, width_mm: float | None = None,
                  height_mm: float | None = None, weight_kg: float | None = None,
                  color: str | None = None) -> dict:
        if size == "random":
            size = random.choice(["small", "medium", "large", "tote"])
        if size in ITEM_SIZES:
            sl, sw, sh, skg, scol = ITEM_SIZES[size]
        else:
            sl, sw, sh = self.item_len_mm, self.item_width_mm, self.item_height_mm
            skg, scol = 5.0, "#f59e0b"
        self._seq += 1
        return {
            "id": item_id or f"ITEM-{int(time.time() * 1000) % 100000:05d}-{self._seq}",
            "pos_mm": float(pos_mm),
            "len_mm": float(length_mm or sl),
            "width_mm": float(width_mm or sw),
            "height_mm": float(height_mm or sh),
            "weight_kg": float(weight_kg if weight_kg is not None else skg),
            "color": color or scol,
        }

    def inject_item(self, item_id: str | None = None, **kw) -> dict:
        """Drop an item at the entry end (pos 0). Doesn't check for room (back-compat)."""
        item = self._new_item(item_id, 0.0, **kw)
        self.items.append(item)
        self._update_sensors()
        return item

    def place_item(self, pos_mm: float, item_id: str | None = None, **kw) -> dict:
        """Put an item anywhere on the conveyor. Raises ValueError if the spot is occupied."""
        item = self._new_item(item_id, pos_mm, **kw)
        half = item["len_mm"] / 2
        if not (-half <= pos_mm <= self.length_mm + half):
            raise ValueError(f"position {pos_mm:.0f}mm is off the conveyor "
                             f"(0~{self.length_mm:.0f})")
        for it in self.items:
            if it.get("branch_mm") is None and abs(it["pos_mm"] - pos_mm) < (it["len_mm"] + item["len_mm"]) / 2:
                raise ValueError(f"space occupied by {it['id']}")
        if any(i["id"] == item["id"] for i in self.items):
            raise ValueError(f"duplicate item id {item['id']}")
        self.items.append(item)
        self._update_sensors()
        return item

    def remove_item(self, item_id: str) -> bool:
        n = len(self.items)
        self.items = [it for it in self.items if it["id"] != item_id]
        self._update_sensors()
        return len(self.items) != n

    def clear_items(self) -> int:
        """Remove every item from the belt (operator reset / sim clear)."""
        n = len(self.items)
        self.items.clear()
        self._update_sensors()
        return n

    def set_auto_feed(self, interval_ms: int, size: str | None = None) -> None:
        self.auto_feed_ms = max(0, int(interval_ms))
        if size:
            self.auto_feed_size = size
        self._next_feed = time.monotonic()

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

    def _stopper_on(self) -> bool:
        return any(self.do.get(ch) for ch in self.params.get("stopper_chs", []))

    def tick(self) -> None:
        now = time.monotonic()
        dt = min(now - self._last, 0.5)    # clamp: a stalled loop must not teleport items
        self._last = now
        self._auto_feed(now)
        if not self.motors:
            self._update_sensors()
            return
        # first motor drives the belt
        st = next(iter(self.motors.values()))
        v = 0.0
        if st.running and not st.fault:
            v = self.mm_per_s_at_100 * st.speed_pct / 100
            if st.direction == "rev":
                v = -v
        # items already on the branch keep moving away from the main line
        for it in self.items:
            if it.get("branch_mm") is not None:
                it["branch_mm"] += abs(v) * dt
        main = [it for it in self.items if it.get("branch_mm") is None]
        div_on = self.divert_pos is not None and any(self.do.get(ch) for ch in self.diverter_chs)
        if v > 0:
            stop_line = self.length_mm if self._stopper_on() else None
            ahead: dict | None = None
            for it in sorted(main, key=lambda x: x["pos_mm"], reverse=True):
                old = it["pos_mm"]
                new = old + v * dt
                half = it["len_mm"] / 2
                if stop_line is not None and it["pos_mm"] <= stop_line - half + 1e-6:
                    new = min(new, stop_line - half)
                if ahead is not None:
                    cap = ahead["pos_mm"] - (ahead["len_mm"] + it["len_mm"]) / 2
                    new = min(new, max(it["pos_mm"], cap))
                if div_on and old < self.divert_pos <= new:   # leaves onto the branch
                    it["pos_mm"] = self.divert_pos
                    it["branch_mm"] = new - self.divert_pos
                    continue
                it["pos_mm"] = new
                ahead = it
        elif v < 0:
            ahead = None
            for it in sorted(main, key=lambda x: x["pos_mm"]):
                new = it["pos_mm"] + v * dt
                if ahead is not None:
                    cap = ahead["pos_mm"] + (ahead["len_mm"] + it["len_mm"]) / 2
                    new = max(new, min(it["pos_mm"], cap))
                it["pos_mm"] = new
                ahead = it
        # items past the end (or the end of the branch) leave
        left = [it for it in self.items if it["pos_mm"] > self.length_mm + it["len_mm"] / 2
                or it["pos_mm"] < -it["len_mm"]
                or (it.get("branch_mm") or 0) > self.branch_len_mm]
        for it in left:
            self.items.remove(it)
            self.released.append(it)
            if it.get("branch_mm") is not None:
                self.diverted += 1
        self.released = self.released[-100:]
        self._update_sensors()

    def _auto_feed(self, now: float) -> None:
        if self.auto_feed_ms <= 0 or now < self._next_feed or len(self.items) >= self.max_items:
            return
        size = self.auto_feed_size
        probe = self._new_item(None, 0.0, size=size)
        self._seq -= 1
        # room at the entry? (new item centred at 0 must not overlap anything)
        if any(it["pos_mm"] - it["len_mm"] / 2 < probe["len_mm"] / 2 for it in self.items
               if it.get("branch_mm") is None):
            return
        self._seq += 1
        self.items.append(probe)
        self._next_feed = now + self.auto_feed_ms / 1000

    def _sensor_positions(self) -> dict[int, float]:
        pos: dict[int, float] = {}
        if self.entry_ch is not None:
            pos[self.entry_ch] = 0.0
        if self.exit_ch is not None:
            pos[self.exit_ch] = self.length_mm
        pos.update(self.point_chs)
        return pos

    def _update_sensors(self) -> None:
        for ch, p in self._sensor_positions().items():
            blocked = any(abs(it["pos_mm"] - p) <= it["len_mm"] / 2 + 0.5 for it in self.items
                          if it.get("branch_mm") is None)
            self.di[ch] = blocked != (ch in self.point_inv)
        if self.estop_ch is not None:
            # NC contact: healthy == HIGH
            self.di.setdefault(self.estop_ch, True)

    def snapshot(self) -> dict:
        return {
            "items": [{"id": i["id"], "pos_mm": round(i["pos_mm"], 1), "len_mm": i["len_mm"],
                       "width_mm": i["width_mm"], "height_mm": i["height_mm"],
                       "weight_kg": i["weight_kg"], "color": i["color"],
                       "branch_mm": None if i.get("branch_mm") is None else round(i["branch_mm"], 1)}
                      for i in self.items],
            "length_mm": self.length_mm,
            "mm_per_s": self.mm_per_s_at_100,
            "released": len(self.released),
            "diverted": self.diverted,
            "branch_len_mm": self.branch_len_mm,
            "forced_di": dict(self.forced_di),
            "ao": dict(self.ao),
            "stopper": self._stopper_on(),
            "auto_feed_ms": self.auto_feed_ms,
            "auto_feed_size": self.auto_feed_size,
            "sizes": {k: {"len_mm": v[0], "width_mm": v[1], "height_mm": v[2], "weight_kg": v[3],
                          "color": v[4]} for k, v in ITEM_SIZES.items()},
        }
