"""Phase 2: two sim modules linked over an in-memory MQTT bus, plus HW handshake."""
import asyncio

import pytest

from linkcnv.config import load_profile
from linkcnv.config.loader import profiles_dir
from linkcnv.control import Controller
from linkcnv.control.state_machine import State
from linkcnv.link import InMemoryBus


async def wait_for(pred, timeout=8.0):
    t = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < t:
        if pred():
            return True
        await asyncio.sleep(0.01)
    return False


def bus_factory(_p):
    return InMemoryBus("test")


@pytest.fixture
async def line():
    InMemoryBus.reset("test")
    a = load_profile(profiles_dir() / "line_sim_A.yaml"); a.control_period_ms = 5
    b = load_profile(profiles_dir() / "line_sim_B.yaml"); b.control_period_ms = 5
    A = Controller(a, bus_factory=bus_factory)
    B = Controller(b, bus_factory=bus_factory)
    await A.start(); await B.start()
    yield A, B
    await A.stop(); await B.stop()


async def test_discovery_and_ready(line):
    A, B = line
    assert await wait_for(lambda: "CNV-B" in A.link.discovered and "CNV-A" in B.link.discovered)
    assert B.link.discovered["CNV-A"]["downstream"] == "CNV-B"
    # B idle & entry clear -> READY; A sees it via mqtt
    assert await wait_for(lambda: A.link.downstream_ready())


async def test_carrier_handoff_a_to_b(line):
    A, B = line
    await wait_for(lambda: A.link.downstream_ready())
    await A.send("start")
    assert B.sm.state == State.idle
    await A.send("sim", op="inject", id="PALLET-7")
    # A releases -> BUSY -> B auto-starts
    assert await wait_for(lambda: A.link.busy_out, timeout=8)
    assert await wait_for(lambda: B.sm.state == State.running)
    assert B.link.incoming_carriers == ["PALLET-7"] or B.seq.pending_carrier == "PALLET-7"
    # emulate physical transfer: when A's item leaves, inject into B with same id
    assert await wait_for(lambda: A.seq.counts["out"] == 1, timeout=8)
    await B.send("sim", op="inject", id="PALLET-7")
    assert await wait_for(lambda: B.seq.carriers == ["PALLET-7"] or B.seq.exit_carrier == "PALLET-7")
    assert B.link.stats["handoffs_in"] == 1
    assert A.link.stats["handoffs_out"] == 1
    # B accumulates at exit (stop_at_exit) and, having no downstream, reports not busy
    assert await wait_for(lambda: B.seq.exit_carrier == "PALLET-7" and not B.motors["main"].running, timeout=8)
    assert "HANDOFF_TIMEOUT" not in B.alarms.active


async def test_downstream_not_ready_holds_item(line):
    A, B = line
    await wait_for(lambda: A.link.downstream_ready())
    await B.send("sim", op="estop", pressed=True)          # B faults -> not READY
    assert await wait_for(lambda: not A.link.downstream_ready())
    await A.send("start")
    await A.send("sim", op="inject", id="X")
    assert await wait_for(lambda: A.sensors["out_pe"], timeout=8)
    await asyncio.sleep(0.1)
    assert A.seq.holding and not A.motors["main"].running and A.outputs["stopper"]
    assert not A.link.busy_out
    # release B -> A resumes and hands off
    await B.send("sim", op="estop", pressed=False)
    await asyncio.sleep(0.05)
    await B.send("reset")
    assert await wait_for(lambda: A.link.downstream_ready())
    assert await wait_for(lambda: A.link.busy_out, timeout=3)
    assert await wait_for(lambda: A.seq.counts["out"] == 1, timeout=5)


async def test_handoff_timeout_warning(line):
    A, B = line
    B.profile.handshake.handoff_timeout_ms = 200
    A.link._pub("handshake/busy", {"busy": True, "carrier": "GHOST"}, retain=True)
    assert await wait_for(lambda: B.sm.state == State.running)
    assert await wait_for(lambda: "HANDOFF_TIMEOUT" in B.alarms.active, timeout=2)
    assert B.alarms.active["HANDOFF_TIMEOUT"].severity == "warning"
    assert B.sm.state == State.running  # warning does not stop


async def test_mqtt_cmd_and_status(line):
    A, B = line
    bus = InMemoryBus("test")
    got = []
    bus.subscribe("linkcnv/CNV-A/status", lambda t, p: got.append(p))
    bus.publish("linkcnv/CNV-A/cmd", {"action": "start"})
    assert await wait_for(lambda: A.sm.state == State.running)
    assert await wait_for(lambda: any(g["state"] == "running" for g in got), timeout=3)
    bus.publish("linkcnv/CNV-A/cmd", {"action": "stop"})
    assert await wait_for(lambda: A.sm.state == State.idle)


async def test_hw_handshake_wires(sim_profile):
    """HW mode: module M with upstream busy_di=30 / ready_do=31, downstream ready_di=32 / busy_do=33."""
    p = sim_profile
    p.handshake.upstream.mode = "hw"; p.handshake.upstream.driver = "sim"
    p.handshake.upstream.busy_di = 30; p.handshake.upstream.ready_do = 31
    p.handshake.downstream.mode = "hw"; p.handshake.downstream.driver = "sim"
    p.handshake.downstream.ready_di = 32; p.handshake.downstream.busy_do = 33
    p.handshake.hold_ms = 100
    M = Controller(p, bus_factory=lambda _p: None)
    await M.start()
    try:
        sim = M.drivers["sim"]
        assert await wait_for(lambda: sim.do.get(31) is True)        # READY to upstream
        assert not M.link.downstream_ready()                          # DI 32 low
        sim.force_di(30, True)                                        # upstream BUSY edge -> auto start
        assert await wait_for(lambda: M.sm.state == State.running)
        sim.force_di(30, False)
        sim.force_di(32, True)                                        # downstream ready
        await M.send("sim", op="inject", id="HW1")
        assert await wait_for(lambda: sim.do.get(33) is True, timeout=8)   # BUSY to downstream
        assert await wait_for(lambda: sim.do.get(33) is False, timeout=3)  # released after hold
        assert M.link.stats["handoffs_out"] == 1
    finally:
        await M.stop()
