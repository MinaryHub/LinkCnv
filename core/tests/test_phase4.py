"""Phase 4: CiA402 logic, auth, diagnostics, OPC UA server."""
import asyncio
import time

import pytest

from linkcnv.control import Controller
from linkcnv.hal.cia402 import (
    CW_ENABLE_OP,
    CW_FAULT_RESET,
    CW_SHUTDOWN,
    CW_SWITCH_ON,
    Cia402State,
    decode_state,
    next_controlword,
    rpm_to_velocity,
)


async def wait_for(pred, timeout=8.0):
    t = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < t:
        if pred():
            return True
        await asyncio.sleep(0.01)
    return False


# ---------------------------------------------------------------- cia402
def test_decode_statusword():
    assert decode_state(0x0040) == Cia402State.switch_on_disabled
    assert decode_state(0x0021) == Cia402State.ready_to_switch_on
    assert decode_state(0x0023) == Cia402State.switched_on
    assert decode_state(0x0027) == Cia402State.operation_enabled
    assert decode_state(0x0637) == Cia402State.operation_enabled   # extra bits set
    assert decode_state(0x0008) == Cia402State.fault
    assert decode_state(0x000F) == Cia402State.fault_reaction
    assert decode_state(0x0007) == Cia402State.quick_stop_active
    assert decode_state(0x0000) == Cia402State.not_ready


def test_controlword_walk_to_enabled():
    # full power-up walk: disabled -> ready -> switched on -> enabled
    seq = [
        (Cia402State.switch_on_disabled, CW_SHUTDOWN),
        (Cia402State.ready_to_switch_on, CW_SWITCH_ON),
        (Cia402State.switched_on, CW_ENABLE_OP),
        (Cia402State.operation_enabled, None),
    ]
    for state, expected in seq:
        assert next_controlword(state, want_run=True) == expected
    # stopping
    assert next_controlword(Cia402State.operation_enabled, want_run=False) == CW_SHUTDOWN
    assert next_controlword(Cia402State.ready_to_switch_on, want_run=False) is None
    # fault always resets first
    assert next_controlword(Cia402State.fault, want_run=True) == CW_FAULT_RESET
    assert next_controlword(Cia402State.fault, want_run=False) == CW_FAULT_RESET


def test_rpm_to_velocity():
    assert rpm_to_velocity(100, "fwd", 3000) == 3000
    assert rpm_to_velocity(50, "rev", 3000) == -1500
    assert rpm_to_velocity(50, "fwd", 3000, scale=10) == 15000
    assert rpm_to_velocity(150, "fwd", 3000) == 3000   # clamped


# ---------------------------------------------------------------- auth
def test_token_roundtrip(tmp_path, monkeypatch):
    import linkcnv.api.auth as auth
    monkeypatch.setattr(auth, "_secret", None)
    monkeypatch.setattr(auth, "data_dir", lambda: tmp_path)
    t = auth.make_token("operator", 10)
    assert auth.parse_token(t) == "operator"
    assert auth.parse_token(t + "x") is None
    assert auth.parse_token("admin:1:deadbeef") is None
    expired = auth.make_token("admin", -1)
    assert auth.parse_token(expired) is None


@pytest.fixture
async def auth_client(monkeypatch, tmp_path):
    from httpx import ASGITransport, AsyncClient

    import linkcnv.api.auth as auth
    import linkcnv.config.loader as L
    from linkcnv.main import create_app
    monkeypatch.setenv("LINKCNV_DATA", str(tmp_path))
    monkeypatch.setattr(L, "DEFAULT_DIR", tmp_path)
    monkeypatch.setattr(auth, "_secret", None)
    app = create_app()
    async with app.router.lifespan_context(app):
        from linkcnv.api.deps import ctx
        ctx().controller.profile.auth.enabled = True
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            yield c


async def test_auth_roles(auth_client):
    c = auth_client
    # viewer: read ok, control forbidden
    assert (await c.get("/api/status")).status_code == 200
    r = await c.post("/api/control/start")
    assert r.status_code == 403
    # wrong pin
    assert (await c.post("/api/auth/login", json={"pin": "0000"})).status_code == 401
    # operator can control but not save profile
    tok = (await c.post("/api/auth/login", json={"pin": "1234"})).json()
    assert tok["role"] == "operator"
    h = {"Authorization": f"Bearer {tok['token']}"}
    assert (await c.post("/api/control/start", headers=h)).status_code == 200
    prof = (await c.get("/api/config/profile")).json()
    assert (await c.post("/api/control/stop", headers=h)).status_code == 200
    assert (await c.put("/api/config/profile", headers=h, json=prof)).status_code == 403
    # developer can
    tok = (await c.post("/api/auth/login", json={"pin": "9999"})).json()
    h = {"Authorization": f"Bearer {tok['token']}"}
    assert (await c.put("/api/config/profile", headers=h, json=prof)).status_code == 200
    me = (await c.get("/api/auth/me", headers=h)).json()
    assert me["role"] == "developer" and me["enabled"] is True and "config" in me["perms"]


# ---------------------------------------------------------------- diagnostics
async def test_diagnostics_baseline_and_anomaly():
    from linkcnv.config.schema import DiagnosticsCfg
    from linkcnv.control.alarms import AlarmManager
    from linkcnv.control.diagnostics import Diagnostics
    from linkcnv.hal.base import MotorStatus

    cfg = DiagnosticsCfg(min_baseline_samples=20, current_zscore=3.0, current_sustain_s=5)
    al = AlarmManager()
    d = Diagnostics(cfg, al)
    st = MotorStatus(running=True, speed_pct=60, actual_hz=36, current_a=2.0)
    t0 = time.time()
    # build baseline around 2.0A (small jitter)
    for i in range(30):
        st.current_a = 2.0 + (0.02 if i % 2 else -0.02)
        await d.sample({"main": st}, 1.0, now=i, wall=t0 + i)
    assert "PREDICTIVE_main" not in al.active
    snap = d.snapshot()["main"]
    assert snap["baselines"]["60"]["n"] >= 20
    # sustained 2x current -> anomaly after sustain_s
    for i in range(30, 40):
        st.current_a = 4.0
        await d.sample({"main": st}, 1.0, now=i, wall=t0 + i)
    assert "PREDICTIVE_main" in al.active
    assert al.active["PREDICTIVE_main"].severity == "warning"
    assert d.snapshot()["main"]["last_z"] > 3
    # trend query returns rows
    rows = d.trend("main", minutes=60)
    assert len(rows) == 40 and rows[-1][1] == 4.0


async def test_metrics_endpoint(sim_profile):
    sim_profile.diagnostics.sample_period_s = 0.02
    c = Controller(sim_profile, bus_factory=lambda _p: None)
    await c.start()
    try:
        await c.send("start")
        assert await wait_for(lambda: c.diag and len(c.diag.trend("main", 1)) >= 3, timeout=3)
        rows = c.diag.trend("main", minutes=1)
        assert rows[-1][3] == 1        # running flag
        assert rows[-1][1] > 0         # current sampled
    finally:
        await c.stop()


# ---------------------------------------------------------------- opc ua
async def test_opcua_server(sim_profile):
    sim_profile.northbound.opcua.enabled = True
    sim_profile.northbound.opcua.port = 14840
    c = Controller(sim_profile, bus_factory=lambda _p: None)
    await c.start()
    try:
        assert await wait_for(lambda: c.opcua and c.opcua.running, timeout=5)
        from asyncua import Client
        async with Client("opc.tcp://127.0.0.1:14840/linkcnv/") as cli:
            idx = await cli.get_namespace_index("http://linkcnv.local")

            async def child(node, *names):          # works with asyncua 1.x .. 3.x
                for name in names:
                    for c2 in await node.get_children():
                        if (await c2.read_browse_name()).Name == name:
                            node = c2
                            break
                    else:
                        raise AssertionError(f"no node {name}")
                return node

            assert idx
            root = await child(cli.nodes.objects, "LinkCnv")
            state = await child(root, "State")
            assert await wait_for(lambda: True)  # allow one sync
            await asyncio.sleep(0.4)
            assert await state.read_value() == "idle"
            # call Start() method
            start = await child(root, "Start")
            ok = await root.call_method(start.nodeid)
            assert ok in (True, [True])                 # asyncua 3 returns a list
            await asyncio.sleep(0.4)
            assert await state.read_value() == "running"
            motors = await child(root, "Motors", "main", "Running")
            assert await motors.read_value() is True
            stop = await child(root, "Stop")
            assert await root.call_method(stop.nodeid) in (True, [True])
    finally:
        await c.stop()
