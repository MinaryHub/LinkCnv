"""Easy setup: turns a handful of plain answers into a complete, consistent profile.

The person answers *what the conveyor is* (type, size, how it is wired, how fast it should
move) and this module fills in everything else: drivers, free channels, sensors with NC /
debounce defaults, actuators, speeds and a jam timeout that fits the travel time.

`build_profile()` is pure (no I/O): the API returns the result together with the lint report
and a wiring table, and nothing changes until the profile is saved.
"""
from __future__ import annotations

import math
from typing import Any, Literal

from pydantic import BaseModel, Field

from .presets import _MOTOR_BY_ID, SENSOR_ROLES
from .schema import Profile

# BCM pins, in the order they are handed out (inputs and outputs never overlap).
# 18 is kept for the hardware PWM speed reference, 2/3 for I2C.
GPIO_DI = [17, 27, 22, 23, 24, 25, 16, 26]
GPIO_DO = [5, 6, 13, 19, 12, 20, 21]
GPIO_PWM = 18

_ROLE = {r["id"]: r for r in SENSOR_ROLES}
_DRIVE_BUS = {"inverter": "modbus_rtu", "bldc": "modbus_rtu", "servo": "canopen"}


class WizardAnswers(BaseModel):
    name: str = "컨베이어"
    type: Literal["belt", "roller", "chain", "tilt", "diverter", "lift", "custom"] = "belt"
    length_mm: int = Field(1500, ge=300, le=20000)
    width_mm: int = Field(500, ge=100, le=3000)
    io: Literal["sim", "gpio", "modbus_tcp"] = "sim"
    io_host: str = "192.168.0.10"
    drive: Literal["inverter", "analog", "gpio_relay", "mdr", "bldc", "servo"] = "inverter"
    vendor: str | None = None                       # register map example (inverter)
    serial_port: str = "/dev/ttyUSB0"
    gear_ratio: float | None = Field(None, gt=0)    # None = typical value of the drive type
    pulley_dia_mm: float | None = Field(None, gt=0)
    speed_m_min: float = Field(20, gt=0, le=200, description="normal conveying speed")
    accumulate: bool = Field(False, description="stop each item at the exit until released")
    stopper: bool = False
    lamp: bool = True
    overload_contact: bool = False


class _Channels:
    """Hands out free I/O channels of one driver."""

    def __init__(self, io: str):
        self.di = iter(GPIO_DI) if io == "gpio" else iter(range(64))
        self.do = iter(GPIO_DO) if io == "gpio" else iter(range(64))


def build_profile(a: WizardAnswers, current: Profile | None = None) -> dict[str, Any]:
    """-> {"profile": Profile, "wiring": [...], "notes": [...]}. Identity, access control and
    upper-level settings are carried over from `current`."""
    notes: list[str] = []
    ch = _Channels(a.io)
    params: dict[str, Any] = {
        "sim": {}, "gpio": {"pull_up": True, "active_high": True},
        "modbus_tcp": {"host": a.io_host, "port": 502},
    }[a.io]
    drivers = [{"name": "io", "kind": a.io, "params": params}]
    wiring: list[dict[str, str]] = []

    def pin(kind: str, c: int) -> str:
        return f"GPIO {c}" if a.io == "gpio" else f"{kind}{c}"

    # --- motor
    target = a.speed_m_min * 1000 / 60               # mm/s
    if a.io == "sim":
        full = target / 0.6                          # leaves head-room for "faster"
        params["mm_per_s"] = round(full)
        motor: dict[str, Any] = {"name": "main", "driver": "io", "type": "sim", "max_hz": 60}
    else:
        mt = _MOTOR_BY_ID[a.drive]
        motor = {"name": "main", "driver": "io", "type": a.drive, **_copy(mt["defaults"])}
        motor["gear_ratio"] = a.gear_ratio or motor["gear_ratio"]
        motor["pulley_dia_mm"] = a.pulley_dia_mm or motor["pulley_dia_mm"]
        if a.drive in _DRIVE_BUS:
            kind = _DRIVE_BUS[a.drive]
            motor["driver"] = "drive"
            drivers.append({"name": "drive", "kind": kind, "params":
                            {"port": a.serial_port, "baudrate": 9600, "parity": "N", "timeout": 0.3}
                            if kind == "modbus_rtu" else
                            {"channel": "can0", "bustype": "socketcan", "bitrate": 500000}})
            vendors = mt["vendors"]
            v = next((x for x in vendors if x["id"] == a.vendor), vendors[0] if vendors else None)
            if v:
                motor.update(_copy(v["values"]))
                notes.append("vendor_map")
            wiring.append({"what": "모터 드라이브 통신",
                           "where": a.serial_port if kind == "modbus_rtu" else "can0", "name": "drive"})
        else:
            motor["run_do"] = next(ch.do)
            wiring.append({"what": "모터 운전 (RUN)", "where": pin("DO", motor["run_do"]), "name": "main"})
            if a.drive == "gpio_relay":
                motor["reversible"] = False
                notes.append("fixed_speed")
            else:
                motor["dir_do"] = next(ch.do)
                wiring.append({"what": "모터 방향 (DIR)", "where": pin("DO", motor["dir_do"]),
                               "name": "main"})
            if a.drive == "analog" and a.io == "modbus_tcp":
                motor["analog"] |= {"device": "modbus_ao", "channel": 0}
            if a.drive == "analog":
                ao = motor["analog"]
                wiring.append({"what": f"속도 지령 ({ao['signal']})", "name": "main",
                               "where": f"GPIO {ao['channel']} (PWM)" if ao["device"] == "pwm"
                               else f"AO{ao['channel']}"})
            if a.drive == "mdr" and a.io == "gpio":
                motor["pwm_ch"] = GPIO_PWM
                wiring.append({"what": "속도 지령 (PWM)", "where": f"GPIO {GPIO_PWM}", "name": "main"})
            elif a.drive == "mdr":
                notes.append("fixed_speed")
        full = motor["max_rpm"] / motor["gear_ratio"] * math.pi * motor["pulley_dia_mm"] / 60
    fixed = "fixed_speed" in notes
    pct = 100.0 if fixed else max(5.0, min(100.0, round(target / full * 100)))
    if not fixed and target > full * 1.02:
        notes.append("too_fast")
    if not fixed and target < full * 0.05:
        notes.append("too_slow")
    actual = full * pct / 100

    # --- sensors
    roles = [("in_pe", "entry")]
    if a.type in ("diverter", "tilt"):
        roles.append(("div_pe", "divert"))
    roles += [("out_pe", "exit"), ("estop", "estop")]
    if a.overload_contact:
        roles.append(("ovl", "overload"))
    sensors = []
    for name, role in roles:
        r = _ROLE[role]
        di = next(ch.di)
        sensors.append({"name": name, "driver": "io", "di": di, "role": role, "nc": r["nc"],
                        "debounce_ms": r["debounce_ms"], "kind": r["kind"]})
        wiring.append({"what": r["label"] + (" · NC(B접점)" if r["nc"] else ""),
                       "where": pin("DI", di), "name": name})

    # --- actuators
    acts = [("stopper", "stopper", "스토퍼")] if a.stopper else []
    if a.type in ("diverter", "tilt"):
        acts.append(("diverter", "diverter", "분기 암" if a.type == "diverter" else "트레이 틸트"))
    if a.type == "lift":
        acts.append(("lift", "lift", "리프트 상승"))
    if a.lamp:
        acts.append(("lamp_run", "lamp", "운전 표시등"))
    actuators = []
    for name, kind, label in acts:
        do = next(ch.do)
        actuators.append({"name": name, "driver": "io", "do": do, "kind": kind})
        wiring.append({"what": label, "where": pin("DO", do), "name": name})

    # --- recipes: the jam timeout follows the real travel time (x2.5, min 3 s)
    def recipe(p: float) -> dict[str, Any]:
        travel_ms = a.length_mm / (full * p / 100) * 1000
        jam = max(3000, math.ceil(travel_ms * 2.5 / 500) * 500)
        return {"speed_pct": p, "jam_timeout_ms": jam, "stop_at_exit": a.accumulate}

    recipes = {"default": recipe(pct)}
    if not fixed and pct >= 20:
        recipes["slow"] = recipe(round(pct / 2))

    raw: dict[str, Any] = {
        "module": {"id": current.module.id if current else "CNV-01", "name": a.name, "type": a.type,
                   "length_mm": a.length_mm, "width_mm": a.width_mm},
        "drivers": drivers, "motors": [motor], "sensors": sensors, "actuators": actuators,
        "recipes": recipes, "active_recipe": "default",
    }
    if current:
        for k in ("mqtt", "northbound", "auth", "diagnostics"):
            raw[k] = getattr(current, k).model_dump()
        # neighbour links by I/O refer to the old channels: keep only the network ones
        hs = current.handshake.model_dump()
        for side in ("upstream", "downstream"):
            if "hw" in hs[side]["mode"]:
                notes.append("handshake_reset")
                hs[side] = {"mode": "none"}
        raw["handshake"] = hs
    profile = Profile.model_validate(raw)
    return {"profile": profile, "wiring": wiring, "notes": sorted(set(notes)),
            "speed": {"pct": pct, "m_min": round(actual * 0.06, 1), "max_m_min": round(full * 0.06, 1)}}


def _copy(x: Any) -> Any:
    import copy
    return copy.deepcopy(x)
