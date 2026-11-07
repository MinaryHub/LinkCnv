"""Accel / decel speed zones and positioned sensors."""
import asyncio

import pytest

from linkcnv.config.schema import SensorCfg, SensorRole
from linkcnv.control import Controller
from linkcnv.control.sequencer import Sequencer


def _seq(sim_profile):
    r = sim_profile.recipe
    r.speed_pct, r.accel_speed_pct, r.decel_speed_pct = 60, 100, 20
    return Sequencer(sim_profile), r


def test_zone_sequence(sim_profile):
    seq, r = _seq(sim_profile)
    st = lambda **k: seq.step(k.get("e", False), k.get("x", False), True, k.get("a", False), k.get("d", False))  # noqa: E731
    assert st(e=True).speed_pct == 60 and seq.zone == "normal"
    st()
    assert st(a=True).speed_pct == 100 and seq.zone == "accel"
    assert st().speed_pct == 100                       # stays latched after the sensor clears
    assert st(d=True).speed_pct == 20 and seq.zone == "decel"
    assert st().speed_pct == 20
    assert st(x=True).speed_pct == 20                  # still slow while at the exit
    assert st().speed_pct == 60 and seq.zone == "normal"   # item left the exit


def test_accel_without_decel_ends_at_exit(sim_profile):
    seq, r = _seq(sim_profile)
    seq.step(True, False, True, False, None)
    seq.step(False, False, True, True, None)
    assert seq.zone == "accel"
    seq.step(False, True, True, False, None)
    assert seq.zone == "normal"


def test_sensor_default_positions(sim_profile):
    p = sim_profile
    L = p.module.length_mm
    pos = {s.role: p.sensor_pos_mm(s) for s in p.sensors}
    assert pos[SensorRole.entry] == 0 and pos[SensorRole.exit] == L
    assert pos[SensorRole.estop] is None
    s = SensorCfg(name="m", driver="sim", di=40, role="mid")
    assert p.sensor_pos_mm(s) == L / 2
    s.pos_mm = 99999
    assert p.sensor_pos_mm(s) == L                     # clamped to the belt


async def test_sim_drives_zone_sensors(sim_profile):
    p = sim_profile
    L = p.module.length_mm
    p.sensors += [SensorCfg(name="acc", driver="sim", di=40, role="accel", pos_mm=L * 0.25),
                  SensorCfg(name="dec", driver="sim", di=41, role="decel", pos_mm=L * 0.6),
                  SensorCfg(name="mid", driver="sim", di=42, role="mid")]
    p.recipe.decel_speed_pct = 25
    c = Controller(p)
    await c.start()
    try:
        seen = set()
        await c.send("start")
        await c.send("sim", op="inject", id="Z1")
        t = asyncio.get_running_loop().time() + 10
        while asyncio.get_running_loop().time() < t and c.seq.counts["out"] < 1:
            for n in ("acc", "dec", "mid"):
                if c.sensors.get(n):
                    seen.add(n)
            seen.add(c.seq.zone)
            if c.seq.zone == "decel":
                seen.add(("speed", c.motors["main"].speed_pct))
            await asyncio.sleep(0.01)
        assert {"acc", "dec", "mid", "accel", "decel"} <= seen
        assert ("speed", 25) in seen
        assert c.seq.counts["out"] == 1
        snap = c.snapshot()
        assert snap["zone"] == "normal"
        assert {s["name"]: s["pos_mm"] for s in snap["sensors"]}["mid"] == L / 2
    finally:
        await c.stop()
