"""Configuration history: record, compare, restore, import - and what must never travel with it."""
import json

import pytest
from httpx import ASGITransport, AsyncClient

from linkcnv.config.schema import Profile
from linkcnv.config.versions import diff, fingerprint, restore, snapshot


def test_diff_matches_things_by_name(sim_profile):
    a = snapshot(sim_profile)
    p = sim_profile.model_copy(deep=True)
    p.sensors.insert(0, p.sensors[0].model_copy(update={"name": "new", "di": 3}))
    p.sensors[1].di = 9
    p.recipes["default"].speed_pct = 45
    p.active_recipe = "slow"                       # operators switch modes: not a config change
    d = {x["path"]: x for x in diff(a, snapshot(p))}
    assert set(d) == {"sensors/new", "sensors/in_pe/di", "recipes/default/speed_pct"}
    assert d["recipes/default/speed_pct"]["before"] == 60 and d["sensors/new"]["op"] == "add"


def test_secrets_never_enter_the_history(sim_profile):
    sim_profile.auth.developer_pin = "87654321"
    sim_profile.mqtt.password = "topsecret"
    d = snapshot(sim_profile)
    assert "87654321" not in json.dumps(d) and "topsecret" not in json.dumps(d)
    cur = Profile.model_validate({"auth": {"enabled": True, "developer_pin": "2468"}, "mqtt": {"password": "now"}})
    back = restore({**d, "auth": {"enabled": False}}, cur)
    assert back.auth.enabled and back.auth.developer_pin == "2468" and back.mqtt.password == "now"
    assert fingerprint(snapshot(back)) == fingerprint(d)


@pytest.fixture
async def client(monkeypatch, tmp_path):
    import linkcnv.config.loader as L
    monkeypatch.setattr(L, "DEFAULT_DIR", tmp_path)
    from linkcnv.main import create_app
    app = create_app()
    async with app.router.lifespan_context(app), \
            AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
        c.dir = tmp_path
        yield c


async def test_history_restore_import(client):
    c = client
    v = (await c.get("/api/config/versions")).json()
    assert v["current"] == 1 and v["versions"][0]["source"] == "first"
    p = (await c.get("/api/config/profile")).json()
    assert "stopper_chs" not in p["drivers"][0]["params"]

    p["module"]["length_mm"] = 3000
    r = (await c.put("/api/config/profile", params={"note": "길이 변경"}, json=p)).json()
    assert r["version"] == 2
    assert (await c.put("/api/config/profile", json=p)).json()["version"] == 2     # nothing changed
    d = (await c.get("/api/config/versions/2")).json()
    assert [x["path"] for x in d["diff"]] == ["module/length_mm"] and d["note"] == "길이 변경"
    assert d["restore_diff"] == []

    # changing the work mode is no new version
    await c.post("/api/control/recipe", json={"name": "slow"})
    assert (await c.get("/api/config/versions")).json()["current"] == 2

    await c.post("/api/control/start")
    assert (await c.post("/api/config/versions/1/restore")).status_code == 409
    await c.post("/api/control/stop")
    assert (await c.post("/api/config/versions/1/restore")).json()["version"] == 3
    assert (await c.get("/api/config/versions/3")).json()["source"] == "restore:1"
    now = (await c.get("/api/config/profile")).json()
    assert now["module"]["length_mm"] == 1500 and now["active_recipe"] == "slow"

    assert (await c.patch("/api/config/versions/1", json={"note": "검수 완료", "pinned": True})).status_code == 200
    assert (await c.get("/api/config/versions")).json()["versions"][-1]["pinned"]
    assert (await c.get("/api/config/versions/99")).status_code == 404

    exported = (await c.get("/api/config/versions/2")).json()["data"]
    assert (await c.post("/api/config/import", json=exported)).json()["version"] == 4
    assert (await c.post("/api/config/import", json={"hello": 1})).status_code == 422


async def test_old_versions_are_pruned_but_named_ones_stay(tmp_path):
    from linkcnv.store import EventStore
    s = EventStore(tmp_path / "e.db")
    await s.open()
    for i in range(12):
        vid = await s.add_config_version({"i": i}, str(i), "edit", keep=5)
        if vid == 2:
            await s.label_config_version(2, "keep me", True)
    assert [v["id"] for v in await s.config_versions()] == [12, 11, 10, 9, 8, 2]
    await s.close()


async def test_counters_and_program_change_guard(client):
    c = client
    await c.post("/api/control/start")
    for path, body in (("apply", None), ("rollback", None), ("switch", {"tag": "0.5.0"})):
        assert "stop the conveyor" in (await c.post(f"/api/ota/{path}", json=body)).text
    assert (await c.post("/api/control/clear_counts")).json()["counts"]["in"] == 0
    assert (await c.get("/api/status")).json()["last_hour"] == 0
    await c.post("/api/control/stop")
    assert "updater not available" in (await c.post("/api/ota/switch", json={"tag": "0.5.0"})).text
    assert (await c.post("/api/ota/switch", json={"tag": "x;rm -rf"})).status_code == 422
