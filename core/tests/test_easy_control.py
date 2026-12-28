"""Safe + simple operation: jog dead-man, fail-safe stop, belt-time jam timers, speed trim,
readiness checklist and the easy-setup wizard."""
import asyncio
import itertools

import pytest
from httpx import ASGITransport, AsyncClient

from linkcnv.config.presets import lint_profile
from linkcnv.config.schema import MotorCfg, Profile
from linkcnv.config.wizard import WizardAnswers, build_profile
from linkcnv.control.controller import Controller
from linkcnv.hal.base import HalError
from linkcnv.hal.modbus import ModbusTcpDriver


async def wait_for(cond, timeout=3.0):
    t = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < t:
        if cond():
            return True
        await asyncio.sleep(0.01)
    return False


@pytest.fixture
async def ctl(sim_profile):
    c = Controller(sim_profile, bus_factory=lambda _p: None)
    await c.start()
    yield c
    await c.stop()


def running(c):
    return c.drivers["sim"].motors["main"].running


# ------------------------------------------------------------------ jog
async def test_jog_never_resumes_after_estop(ctl):
    await ctl.send("manual")
    await ctl.send("jog", direction="fwd", speed_pct=40)
    assert await wait_for(lambda: running(ctl))
    await ctl.send("sim", op="estop", pressed=True)
    assert await wait_for(lambda: ctl.sm.state.value == "estop" and not running(ctl))
    await ctl.send("sim", op="estop", pressed=False)
    assert await wait_for(lambda: not ctl._estop_active())
    await ctl.send("reset")
    await ctl.send("manual")
    await asyncio.sleep(0.1)
    assert not running(ctl)


async def test_jog_dead_man(ctl):
    await ctl.send("manual")
    for _ in range(4):                                   # repeated in time: keeps running
        await ctl.send("jog", direction="fwd", speed_pct=40, ttl_ms=200)
        await asyncio.sleep(0.1)
        assert running(ctl)
    assert await wait_for(lambda: not running(ctl), 1)   # client gone: stops by itself


async def test_stop_is_always_accepted(ctl):
    for prep in ([], ["start"], ["manual"]):
        for p in prep:
            await ctl.send(p)
        await ctl.send("stop")
        assert await wait_for(lambda: not running(ctl))


async def test_run_lamp_follows_state(ctl):
    await ctl.send("start")
    assert await wait_for(lambda: ctl.outputs.get("lamp_run") is True)
    await ctl.send("stop")
    assert await wait_for(lambda: ctl.outputs.get("lamp_run") is False)
    await ctl.send("manual")
    await ctl.send("set_do", name="lamp_run", value=True)
    await asyncio.sleep(0.05)
    assert ctl.outputs["lamp_run"] is True


# ------------------------------------------------------------------ fail-safe
async def test_motor_stops_when_sensor_bus_dies(ctl):
    await ctl.send("start")
    assert await wait_for(lambda: running(ctl))

    async def dead(_chs):
        raise HalError("bus down")
    ctl.drivers["sim"].read_di_many = dead
    assert await wait_for(lambda: ctl.sm.state.value == "fault")
    assert await wait_for(lambda: not running(ctl), 0.5)


async def test_reset_reconnects_offline_io(ctl):
    d = ctl.drivers["sim"]
    d.connected = False
    assert not next(r for r in ctl.readiness() if r["id"] == "io")["ok"]
    with pytest.raises(RuntimeError, match="not connected"):
        await ctl.send("start")
    await ctl.send("reset")
    assert d.connected and (await ctl.send("start"))["state"] == "running"


async def test_noise_spike_is_not_an_item(ctl):
    await ctl.send("start")
    d, n = ctl.drivers["sim"], itertools.count()
    orig = d.read_di_many

    async def noisy(chs):
        r = await orig(chs)
        if next(n) == 5:
            r[17] = True
        return r
    d.read_di_many = noisy
    await asyncio.sleep(0.2)
    assert ctl.seq.counts["in"] == 0


# ------------------------------------------------------------------ jam timers
async def test_waiting_at_exit_is_not_a_jam(sim_profile):
    r = sim_profile.recipes["default"]
    r.stop_at_exit, r.jam_timeout_ms, r.speed_pct = True, 1200, 100
    sim_profile.module.length_mm = 400
    c = Controller(sim_profile, bus_factory=lambda _p: None)
    await c.start()
    try:
        await c.send("start")
        await c.send("sim", op="inject", id="A")
        await asyncio.sleep(0.55)
        await c.send("sim", op="inject", id="B")
        assert await wait_for(lambda: c.hold_reason() == "stop_at_exit")
        await asyncio.sleep(1.5)                          # longer than the jam timeout
        await c.send("release")
        assert await wait_for(lambda: c.seq.exit_carrier == "B" or c.sm.state.value == "jam")
        assert c.sm.state.value == "running"
    finally:
        await c.stop()


async def test_real_jam_is_still_detected(ctl):
    ctl.profile.recipes["default"].jam_timeout_ms = 300
    await ctl.send("start")
    ctl.drivers["sim"].mm_per_s_at_100 = 1                # belt slips: item never arrives
    await ctl.send("sim", op="inject")
    assert await wait_for(lambda: ctl.sm.state.value == "jam", 1.5)


# ------------------------------------------------------------------ speed
async def test_speed_trim(ctl):
    await ctl.send("start")
    r = await ctl.send("speed", pct=50)
    assert r == {"speed_override": 50, "speed_pct": 30.0}  # recipe 60 %
    assert await wait_for(lambda: ctl.drivers["sim"].motors["main"].speed_pct == 30)
    await ctl.send("speed", pct=500)
    assert ctl.speed_override == 150
    await ctl.send("recipe", name="slow")
    assert ctl.speed_override == 100


def test_fixed_speed_motor_is_reported():
    assert MotorCfg(name="m", driver="d", type="gpio_relay", run_do=1).fixed_speed
    assert not MotorCfg(name="m", driver="d", type="mdr", run_do=1, pwm_ch=18).fixed_speed
    assert not MotorCfg(name="m", driver="d", type="sim").fixed_speed


async def test_relay_motor_on_modbus_coils():
    d, log = ModbusTcpDriver("rio", {}), []

    async def wr(ch, v):
        log.append((ch, v))
    d.write_do = wr
    m = MotorCfg(name="m", driver="rio", type="gpio_relay", run_do=1, dir_do=2)
    await d.motor_run(m, "fwd", 100)
    await d.motor_run(m, "rev", 100)
    await d.motor_stop(m)
    assert log == [(2, False), (1, True), (1, False), (2, True), (1, True), (1, False)]


# ------------------------------------------------------------------ wizard
@pytest.mark.parametrize("io", ["sim", "gpio", "modbus_tcp"])
@pytest.mark.parametrize("drive", ["inverter", "analog", "gpio_relay", "mdr", "servo"])
@pytest.mark.parametrize("ctype", ["belt", "diverter", "tilt", "lift"])
def test_wizard_result_has_no_errors(io, drive, ctype):
    r = build_profile(WizardAnswers(io=io, drive=drive, type=ctype, stopper=True, speed_m_min=12))
    assert [i for i in lint_profile(r["profile"]) if i["level"] == "error"] == []
    p = r["profile"]
    assert any(s.role.value == "estop" and s.nc for s in p.sensors)
    assert not any("잼 타임아웃" in i["msg"] for i in lint_profile(p))


def test_wizard_speed_and_carry_over():
    cur = Profile.model_validate({"module": {"id": "CNV-77"}, "auth": {"enabled": True},
                                  "handshake": {"downstream": {"mode": "mqtt", "module_id": "B"}}})
    r = build_profile(WizardAnswers(io="gpio", drive="inverter", speed_m_min=9), cur)
    p = r["profile"]
    assert p.module.id == "CNV-77" and p.auth.enabled and p.handshake.downstream.module_id == "B"
    got = p.motors[0].surface_speed_mm_s() * p.recipe.speed_pct / 100 * 0.06
    assert got == pytest.approx(9, rel=0.03)
    assert "too_fast" in build_profile(WizardAnswers(io="gpio", speed_m_min=100))["notes"]


def test_lint_gpio_pin_as_input_and_output():
    p = build_profile(WizardAnswers(io="gpio", lamp=True))["profile"]
    p.actuators[0].do = p.sensors[0].di
    assert any("입력과 출력" in i["msg"] for i in lint_profile(p))


# ------------------------------------------------------------------ API
async def test_api_speed_wizard_and_running_guard(monkeypatch, tmp_path):
    import linkcnv.config.loader as L
    monkeypatch.setattr(L, "DEFAULT_DIR", tmp_path)
    from linkcnv.main import create_app
    app = create_app()
    async with app.router.lifespan_context(app), \
            AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        r = (await c.post("/api/config/wizard", json={"type": "roller", "speed_m_min": 15})).json()
        assert r["ok"] and r["wiring"] and r["speed"]["m_min"] == pytest.approx(15, abs=0.5)
        await c.post("/api/control/start")
        assert (await c.post("/api/control/speed", json={"pct": 80})).json()["speed_override"] == 80
        assert (await c.put("/api/config/profile", json=r["profile"])).status_code == 409
        await c.post("/api/control/stop")
        assert (await c.put("/api/config/profile", json=r["profile"])).status_code == 200
        s = (await c.get("/api/status")).json()
        assert s["module"]["type"] == "roller" and s["speed"]["adjustable"]
        assert all(x["ok"] for x in s["readiness"])
        assert (await c.post("/api/control/start")).status_code == 200
