"""Easy setup (presets + lint) and the richer simulation used by the 3D view."""
import pytest
from httpx import ASGITransport, AsyncClient

from linkcnv.config import Profile, load_profile, profiles_dir
from linkcnv.config.presets import MOTOR_TYPES, SENSOR_ROLES, catalogue, lint_profile
from linkcnv.hal.base import MotorStatus
from linkcnv.hal.registry import build_drivers
from linkcnv.hal.sim import SimDriver


def _profile(**over) -> Profile:
    raw = {
        "module": {"id": "T", "type": "belt", "length_mm": 1000},
        "drivers": [{"name": "sim", "kind": "sim", "params": {"mm_per_s": 1000}}],
        "motors": [{"name": "m", "driver": "sim", "type": "sim"}],
        "actuators": [{"name": "stp", "driver": "sim", "do": 5, "kind": "stopper"}],
        "sensors": [
            {"name": "in", "driver": "sim", "di": 1, "role": "entry"},
            {"name": "mid", "driver": "sim", "di": 2, "role": "mid", "position_mm": 300},
            {"name": "out", "driver": "sim", "di": 3, "role": "exit"},
            {"name": "es", "driver": "sim", "di": 4, "role": "estop", "nc": True},
        ],
    }
    raw.update(over)
    return Profile.model_validate(raw)


def _sim(p: Profile) -> SimDriver:
    d = build_drivers(p)["sim"]
    assert isinstance(d, SimDriver)
    d.motors["m"] = MotorStatus(running=True, speed_pct=100)
    return d


def _step(d: SimDriver, seconds: float, dt: float = 0.02):
    for _ in range(int(seconds / dt)):
        d._last -= dt
        d.tick()


# ------------------------------------------------------------------ presets / lint
def test_catalogue_shape():
    c = catalogue()
    assert {r["id"] for r in SENSOR_ROLES} >= {"entry", "exit", "estop", "overload", "mid"}
    assert next(r for r in SENSOR_ROLES if r["id"] == "estop")["nc"] is True
    ids = {m["id"] for m in MOTOR_TYPES}
    assert {"inverter", "bldc", "gpio_relay", "gpio_pwm", "mdr", "servo", "sim"} <= ids
    assert "belt" in c["sensor_sets"]


def test_lint_flags_common_mistakes():
    p = _profile()
    assert not [i for i in lint_profile(p) if i["level"] == "error"]
    raw = p.model_dump(mode="json")
    raw["sensors"][3]["nc"] = False                       # E-Stop wired NO
    raw["sensors"][1]["di"] = 1                           # duplicate DI with entry
    issues = lint_profile(raw)
    msgs = " ".join(i["msg"] for i in issues if i["level"] == "error")
    assert "E-Stop" in msgs and "DI1" in msgs


def test_lint_motor_type_requirements():
    p = _profile(drivers=[{"name": "sim", "kind": "sim"}, {"name": "rs", "kind": "modbus_rtu"}],
                 motors=[{"name": "m", "driver": "rs", "type": "inverter"}])
    errs = [i for i in lint_profile(p) if i["level"] == "error"]
    assert any("'cmd'" in i["msg"] for i in errs)
    p2 = _profile(motors=[{"name": "m", "driver": "sim", "type": "servo"}])
    assert any(i["level"] == "warning" and "드라이버" in i["msg"] for i in lint_profile(p2))


def test_lint_reports_validation_errors():
    issues = lint_profile({"motors": [{"name": "m", "driver": "nope"}]})
    assert issues and issues[0]["level"] == "error"


@pytest.mark.parametrize("f", sorted(p.name for p in profiles_dir().glob("*.yaml")))
def test_shipped_templates_lint_clean(f):
    errs = [i for i in lint_profile(load_profile(profiles_dir() / f)) if i["level"] == "error"]
    assert errs == []


def test_vendor_presets_apply_cleanly():
    inv = next(m for m in MOTOR_TYPES if m["id"] == "inverter")
    for v in inv["vendors"][:2]:
        motor = {"name": "m", "driver": "rs", "type": "inverter", **inv["defaults"], **v["values"]}
        p = _profile(drivers=[{"name": "sim", "kind": "sim"}, {"name": "rs", "kind": "modbus_rtu"}],
                     motors=[motor])
        assert not [i for i in lint_profile(p) if i["level"] == "error"], v["id"]


def test_surface_speed_drives_sim():
    p = _profile(drivers=[{"name": "sim", "kind": "sim"}],
                 motors=[{"name": "m", "driver": "sim", "max_rpm": 1800, "gear_ratio": 30,
                          "pulley_dia_mm": 100}])
    v = p.motors[0].surface_speed_mm_s()
    assert v == pytest.approx(1800 / 30 * 3.14159265 * 100 / 60, rel=1e-3)
    assert build_drivers(p)["sim"].mm_per_s_at_100 == pytest.approx(v)


# ------------------------------------------------------------------ sim physics
def test_mid_sensor_uses_position():
    d = _sim(_profile())
    d.place_item(300, "A", length_mm=100)
    assert d.di[2] is True and d.di[1] is False and d.di[3] is False


def test_nc_inputs_idle_healthy_in_sim():
    sensors = _profile().model_dump()["sensors"] + [
        {"name": "ovl", "driver": "sim", "di": 6, "role": "overload", "nc": True},
        {"name": "nc_eye", "driver": "sim", "di": 7, "role": "mid", "nc": True, "position_mm": 600},
    ]
    d = _sim(_profile(sensors=sensors))
    assert d.di[6] is True                                 # closed contact -> not overloaded
    assert d.di[7] is True                                 # NC eye, nothing in the beam
    d.place_item(600, "A", length_mm=100)
    assert d.di[7] is False


def test_place_rejects_overlap_and_offbelt():
    d = _sim(_profile())
    d.place_item(500, "A", length_mm=200)
    with pytest.raises(ValueError):
        d.place_item(600, "B", length_mm=200)
    with pytest.raises(ValueError):
        d.place_item(5000, "C")
    assert d.remove_item("A") and not d.items


def test_items_accumulate_behind_stopper():
    d = _sim(_profile())
    d.do[5] = True                                        # stopper up
    d.place_item(100, "B", length_mm=200)
    d.place_item(400, "A", length_mm=200)
    _step(d, 3)
    a = next(i for i in d.items if i["id"] == "A")
    b = next(i for i in d.items if i["id"] == "B")
    assert a["pos_mm"] == pytest.approx(900, abs=1)       # front edge at the stopper
    assert a["pos_mm"] - b["pos_mm"] >= 200 - 1e-6        # no overlap, queued
    assert d.di[3] is True                                 # exit eye blocked
    d.do[5] = False
    _step(d, 3)
    assert not d.items and len(d.released) == 2


def test_auto_feed_and_load_current():
    d = _sim(_profile())
    d.motors["m"] = MotorStatus(running=False)
    d.set_auto_feed(100, "large")
    _step(d, 1)
    assert len(d.items) == 1                               # no room while belt is stopped
    d.motors["m"] = MotorStatus(running=True, speed_pct=50)
    _step(d, 1.5)                                          # belt moved the first item away
    d._next_feed = 0                                       # (feed timer runs on wall clock)
    d.tick()
    assert len(d.items) == 2
    empty = SimDriver("x", {}).motors.setdefault("m", MotorStatus(running=True, speed_pct=50))
    assert d._current(d.motors["m"]) > SimDriver("x", {})._current(empty)


# ------------------------------------------------------------------ API
@pytest.fixture
async def client(monkeypatch, tmp_path):
    monkeypatch.setenv("LINKCNV_DATA", str(tmp_path))
    import linkcnv.config.loader as L
    monkeypatch.setattr(L, "DEFAULT_DIR", tmp_path)
    from linkcnv.main import create_app
    app = create_app()
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            yield c


async def test_api_presets_lint_and_sim_items(client):
    c = (await client.get("/api/config/presets")).json()
    assert c["motor_types"] and c["sensor_roles"]
    prof = (await client.get("/api/config/profile")).json()
    r = (await client.post("/api/config/profile/lint", json=prof)).json()
    assert r["ok"] is True
    r = await client.post("/api/sim", json={"op": "place", "pos_mm": 700, "id": "P1",
                                            "size": "tote"})
    assert r.status_code == 200, r.text
    assert r.json()["width_mm"] == 300
    r = await client.post("/api/sim", json={"op": "place", "pos_mm": 710})
    assert r.status_code == 409                            # occupied
    s = (await client.get("/api/status")).json()
    assert s["sim"]["items"][0]["id"] == "P1"
    assert any(x["position_mm"] is not None for x in s["sensors"])
    r = await client.post("/api/sim", json={"op": "auto_feed", "interval_ms": 2000,
                                            "size": "small"})
    assert r.json()["auto_feed_ms"] == 2000
    assert (await client.post("/api/sim", json={"op": "clear"})).json()["removed"] >= 1
