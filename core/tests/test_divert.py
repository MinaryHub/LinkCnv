"""Diverter / tilt routing: per-item route decision, divert sensor, sim branch physics."""
import asyncio

import pytest

from linkcnv.config.schema import ActuatorCfg, SensorCfg
from linkcnv.control import Controller
from linkcnv.control.sequencer import Sequencer


async def wait_for(pred, timeout=4.0):
    t = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < t:
        if pred():
            return True
        await asyncio.sleep(0.01)
    return False


def _divert_profile(p, mode="off"):
    p.module.type = "diverter"
    p.actuators.append(ActuatorCfg(name="divert", driver="sim", do=7, kind="diverter"))
    p.sensors.append(SensorCfg(name="div_pe", driver="sim", di=43, role="divert"))
    p.recipe.divert_mode = mode
    p.recipe.divert_hold_ms = 0
    return p


def test_divert_default_position(sim_profile):
    p = _divert_profile(sim_profile)
    L = p.module.length_mm
    assert p.divert_pos_mm() == pytest.approx(L * 0.66)
    assert p.sensor_pos_mm(p.sensors[-1]) == pytest.approx(L * 0.66)
    p.actuators[-1].pos_mm = 400
    assert p.sensor_pos_mm(p.sensors[-1]) == 400


def test_sequencer_routes_alternate(sim_profile):
    p = _divert_profile(sim_profile, "alternate")
    seq = Sequencer(p)
    st = lambda e=False, x=False, dv=False: seq.step(e, x, True, None, None, dv)  # noqa: E731
    st(e=True); st()                       # item 1 (straight)
    st(e=True); st()                       # item 2 (divert)
    assert seq.routes == [False, True]
    assert st(dv=True).divert is False     # item 1 at the diverter: arm stays out
    st()
    assert st(dv=True).divert is True      # item 2 at the diverter: arm ON
    assert st().divert is False            # left on the branch (hold 0)
    assert seq.counts["divert"] == 1 and len(seq._in_transit) == 1
    st(x=True); st()                       # item 1 leaves through the exit
    assert seq.counts["out"] == 1 and seq._in_transit == [] and seq.routes == []


def test_pending_route_and_pattern(sim_profile):
    p = _divert_profile(sim_profile, "pattern")
    p.recipe.divert_pattern = "B*, RET-*"
    seq = Sequencer(p)
    for cid in ("A1", "B7", "RET-3"):
        seq.pending_carrier = cid
        seq.step(True, False, True, None, None, False)
        seq.step(False, False, True, None, None, False)
    assert seq.routes == [False, True, True]
    seq.pending_route = True               # explicit flag wins over the recipe
    seq.pending_carrier = "A2"
    seq.step(True, False, True, None, None, False)
    assert seq.routes[-1] is True and seq.pending_route is None


def test_no_diverter_never_routes(sim_profile):
    sim_profile.recipe.divert_mode = "all"
    seq = Sequencer(sim_profile)
    seq.step(True, False, True)
    assert seq.routes == [False]


async def test_sim_diverts_item_to_branch(sim_profile):
    p = _divert_profile(sim_profile, "command")
    c = Controller(p)
    await c.start()
    try:
        await c.send("start")
        await c.send("sim", op="inject", id="S1")                 # straight
        await asyncio.sleep(0.8)
        await c.send("sim", op="inject", id="D1", divert=True)    # branch
        assert await wait_for(lambda: c.seq.counts["divert"] == 1, timeout=8)
        assert c.seq.last_diverted == "D1"
        assert await wait_for(lambda: c.seq.counts["out"] == 1, timeout=8)
        assert c.snapshot()["sim"]["diverted"] <= 1
        assert await wait_for(lambda: c.snapshot()["sim"]["diverted"] == 1, timeout=5)
        assert c.sm.state == "running"                            # no jam from the missing exit
        snap = c.snapshot()
        assert snap["divert"]["enabled"] and snap["divert"]["has_sensor"]
    finally:
        await c.stop()


async def test_route_command_requires_diverter(sim_profile):
    c = Controller(sim_profile)
    await c.start()
    try:
        with pytest.raises(RuntimeError):
            await c.send("route", divert=True)
    finally:
        await c.stop()


async def test_lift_command(sim_profile):
    p = sim_profile
    p.module.type = "lift"
    p.actuators.append(ActuatorCfg(name="lift", driver="sim", do=8, kind="lift"))
    c = Controller(p)
    await c.start()
    try:
        await c.send("lift", up=True)
        assert c.outputs["lift"] is True
        await c.send("start")
        with pytest.raises(RuntimeError):          # not while transporting
            await c.send("lift", up=False)
        await c.send("stop")
        await c.send("lift", up=False)
        assert c.outputs["lift"] is False
    finally:
        await c.stop()
