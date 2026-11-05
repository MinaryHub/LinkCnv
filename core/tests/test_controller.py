import asyncio

import pytest

from linkcnv.control import Controller
from linkcnv.control.state_machine import State


async def wait_for(pred, timeout=3.0):
    t = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < t:
        if pred():
            return True
        await asyncio.sleep(0.01)
    return False


@pytest.fixture
async def ctl(sim_profile):
    c = Controller(sim_profile)
    await c.start()
    yield c
    await c.stop()


async def test_boot_to_idle(ctl):
    assert ctl.sm.state == State.idle
    snap = ctl.snapshot()
    assert snap["drivers"] == {"sim": True}
    assert snap["sensors"][2]["value"] is False  # estop healthy


async def test_start_transports_item(ctl):
    await ctl.send("start")
    assert ctl.sm.state == State.running
    assert await wait_for(lambda: ctl.motors["main"].running)
    await ctl.send("sim", op="inject", id="A1")
    assert await wait_for(lambda: ctl.sensors["in_pe"])
    assert await wait_for(lambda: ctl.seq.counts["in"] == 1)
    # 1500mm at 600mm/s*60% = 360mm/s -> ~4.2s to exit
    assert await wait_for(lambda: ctl.seq.counts["out"] == 1, timeout=8)
    assert ctl.sm.state == State.running


async def test_accumulate_recipe_stops_at_exit(ctl):
    await ctl.send("recipe", name="accumulate")
    await ctl.send("start")
    await ctl.send("sim", op="inject")
    assert await wait_for(lambda: ctl.sensors["out_pe"], timeout=8)
    assert await wait_for(lambda: not ctl.motors["main"].running)
    assert ctl.outputs["stopper"] is True
    await ctl.send("release")
    assert await wait_for(lambda: ctl.motors["main"].running)
    assert await wait_for(lambda: ctl.seq.counts["out"] == 1, timeout=3)


async def test_jam_detection(ctl):
    ctl.profile.recipes["default"].jam_timeout_ms = 300
    await ctl.send("start")
    await ctl.send("sim", op="force_di", ch=27, value=True)  # exit blocked, nothing moving away
    assert await wait_for(lambda: ctl.sm.state == State.jam, timeout=3)
    assert "JAM" in ctl.alarms.active
    assert not ctl.motors["main"].running
    with pytest.raises(RuntimeError):
        await ctl.send("start")
    await ctl.send("sim", op="force_di", ch=27, value=None)
    await ctl.send("reset")
    assert ctl.sm.state == State.idle


async def test_estop_stops_and_requires_release(ctl):
    await ctl.send("start")
    await ctl.send("sim", op="estop", pressed=True)
    assert await wait_for(lambda: ctl.sm.state == State.estop)
    assert await wait_for(lambda: not ctl.motors["main"].running)
    with pytest.raises(RuntimeError):
        await ctl.send("reset")
    await ctl.send("sim", op="estop", pressed=False)
    await asyncio.sleep(0.05)
    await ctl.send("reset")
    assert ctl.sm.state == State.idle


async def test_motor_fault(ctl):
    await ctl.send("start")
    await ctl.send("sim", op="fault", code=12)
    assert await wait_for(lambda: ctl.sm.state == State.fault)
    assert "MOTOR_main" in ctl.alarms.active
    await ctl.send("reset")
    assert ctl.sm.state == State.idle
    assert not ctl.motors["main"].fault


async def test_manual_jog_and_output(ctl):
    with pytest.raises(RuntimeError):
        await ctl.send("jog")
    await ctl.send("manual")
    await ctl.send("jog", direction="rev", speed_pct=25)
    assert await wait_for(lambda: ctl.motors["main"].running and ctl.motors["main"].direction == "rev")
    await ctl.send("set_do", name="lamp_run", value=True)
    assert ctl.outputs["lamp_run"]
    await ctl.send("jog", run=False)
    assert await wait_for(lambda: not ctl.motors["main"].running)
    await ctl.send("auto")
    assert ctl.sm.state == State.idle


async def test_reset_clears_items(ctl):
    await ctl.send("start")
    await ctl.send("sim", op="inject", id="R1")
    await ctl.send("sim", op="inject", id="R2")
    assert await wait_for(lambda: ctl.seq.counts["in"] >= 1)
    await ctl.send("stop")
    await ctl.send("reset")
    snap = ctl.snapshot()
    assert snap["sim"]["items"] == []
    assert snap["items_in_transit"] == 0 and snap["carriers"] == []
    assert await wait_for(lambda: not ctl.sensors["in_pe"])
    assert snap["counts"]["in"] >= 1          # statistics are kept
