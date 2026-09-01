"""Phase 3: Modbus TCP server, robot gateway, line view / fleet."""
import asyncio

import pytest

from linkcnv.control import Controller
from linkcnv.control.state_machine import State
from linkcnv.link import InMemoryBus
from linkcnv.northbound.line import LineView


async def wait_for(pred, timeout=8.0):
    t = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < t:
        if pred():
            return True
        await asyncio.sleep(0.01)
    return False


# ---------------------------------------------------------------- modbus server
@pytest.fixture
async def mb(sim_profile):
    sim_profile.northbound.modbus_server.enabled = True
    sim_profile.northbound.modbus_server.port = 15020
    c = Controller(sim_profile, bus_factory=lambda _p: None)
    await c.start()
    from pymodbus.client import AsyncModbusTcpClient
    cli = AsyncModbusTcpClient("127.0.0.1", port=15020, timeout=2)
    assert await wait_for(lambda: c.modbus_server and c.modbus_server.running)
    await asyncio.sleep(0.3)
    assert await cli.connect()
    yield c, cli
    cli.close()
    await c.stop()


async def test_modbus_status_and_commands(mb):
    c, cli = mb
    # idle status
    async def di():
        rr = await cli.read_discrete_inputs(0, count=9, slave=1)
        return rr.bits[:9]
    assert await wait_for(lambda: True)  # loop warm
    await asyncio.sleep(0.3)
    bits = await di()
    assert bits[1] is True and bits[0] is False          # idle, not running
    # PLC pulses start coil
    await cli.write_coil(0, True, slave=1)
    assert await wait_for(lambda: c.sm.state == State.running, timeout=3)
    await asyncio.sleep(0.3)
    bits = await di()
    assert bits[0] is True and bits[1] is False
    rr = await cli.read_coils(0, count=1, slave=1)
    assert rr.bits[0] is False                            # coil auto-cleared
    # holding registers: state enum + counts
    await c.send("sim", op="inject", id="M1")
    assert await wait_for(lambda: c.seq.counts["in"] == 1)
    await asyncio.sleep(0.3)
    hr = (await cli.read_holding_registers(0, count=14, slave=1)).registers
    assert hr[0] == 2 and hr[1] == 60 and hr[11] == 1     # running, 60%, in-count
    # stop coil
    await cli.write_coil(1, True, slave=1)
    assert await wait_for(lambda: c.sm.state == State.idle, timeout=3)


# ---------------------------------------------------------------- robot
@pytest.fixture
async def rob(sim_profile):
    sim_profile.northbound.robot.enabled = True
    sim_profile.northbound.robot.pick_timeout_ms = 400
    sim_profile.recipes["default"].stop_at_exit = True
    sim_profile.mqtt.enabled = True
    InMemoryBus.reset("t3")
    c = Controller(sim_profile, bus_factory=lambda _p: InMemoryBus("t3"))
    await c.start()
    yield c
    await c.stop()


async def test_robot_pick_flow(rob):
    c = rob
    reqs = []
    bus = InMemoryBus("t3")
    bus.subscribe("linkcnv/CNV-01/robot/request", lambda t, p: reqs.append(p))
    await c.send("start")
    await c.send("sim", op="inject", id="TOTE-9")
    # item accumulates at exit -> robot request published
    assert await wait_for(lambda: c.robot.task is not None, timeout=8)
    assert c.robot.task["carrier"] == "TOTE-9"
    assert any(r.get("carrier") == "TOTE-9" for r in reqs if r)
    # timeout warning fires while robot is slow
    assert await wait_for(lambda: "ROBOT_TIMEOUT" in c.alarms.active, timeout=2)
    # robot acks done (release) -> belt runs item out -> task completes on sensor clear
    bus.publish("linkcnv/CNV-01/robot/done", {"carrier": "TOTE-9"})
    assert await wait_for(lambda: c.robot.task is None, timeout=8)
    assert c.robot.stats["picks"] == 1
    assert "ROBOT_TIMEOUT" not in c.alarms.active
    assert c.seq.counts["out"] == 1


async def test_robot_place_flow(rob):
    c = rob
    await c.send("start")
    assert c.robot.place_ready()
    res = c.robot.reserve_place("BIN-3")
    assert res["ok"] and c.seq.pending_carrier == "BIN-3"
    await c.send("sim", op="inject")   # robot physically places (no id needed; pending assigns)
    assert await wait_for(lambda: c.seq.carriers == ["BIN-3"] or c.seq.exit_carrier == "BIN-3", timeout=5)
    assert await wait_for(lambda: c.robot.place_reservation is None)
    assert c.robot.stats["places"] == 1


# ---------------------------------------------------------------- line view / fleet
def test_chains_ordering():
    class DummyBus(InMemoryBus):
        pass
    InMemoryBus.reset("chains")
    from linkcnv.config import Profile
    lv = LineView(Profile(), InMemoryBus("chains"))
    mods = {
        "A": {"upstream": None, "downstream": "B"},
        "B": {"upstream": "A", "downstream": "C"},
        "C": {"upstream": "B", "downstream": None},
        "X": {"upstream": None, "downstream": None},
    }
    assert lv.chains(mods) == [["A", "B", "C"], ["X"]]


async def test_line_view_and_commands():
    from linkcnv.config import load_profile
    from linkcnv.config.loader import profiles_dir
    InMemoryBus.reset("line")
    factory = lambda _p: InMemoryBus("line")  # noqa: E731
    a = load_profile(profiles_dir() / "line_sim_A.yaml"); a.control_period_ms = 5
    b = load_profile(profiles_dir() / "line_sim_B.yaml"); b.control_period_ms = 5
    A = Controller(a, bus_factory=factory)
    B = Controller(b, bus_factory=factory)
    await A.start(); await B.start()
    try:
        assert await wait_for(lambda: len(A.line.snapshot()["modules"]) == 2, timeout=3)
        snap = A.line.snapshot()
        assert snap["chains"] == [["CNV-A", "CNV-B"]]
        assert await wait_for(lambda: A.line.snapshot()["modules"]["CNV-B"]["state"] == "idle", timeout=3)
        # line start hits every module including self
        A.line.command("start")
        assert await wait_for(lambda: A.sm.state == State.running and B.sm.state == State.running, timeout=3)
        A.line.command("stop", targets=["CNV-B"])
        assert await wait_for(lambda: B.sm.state == State.idle, timeout=3)
        assert A.sm.state == State.running
        assert await wait_for(lambda: A.line.snapshot()["modules"]["CNV-B"]["online"], timeout=3)
    finally:
        await A.stop(); await B.stop()


async def test_fleet_status_endpoint_empty(sim_profile):
    c = Controller(sim_profile, bus_factory=lambda _p: None)
    await c.start()
    try:
        assert c.fleet is None and c.line is None
    finally:
        await c.stop()
