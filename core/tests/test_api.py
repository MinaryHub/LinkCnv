import pytest
from httpx import ASGITransport, AsyncClient

from linkcnv.main import create_app


@pytest.fixture
async def client(monkeypatch, tmp_path):
    monkeypatch.setenv("LINKCNV_DATA", str(tmp_path))
    import linkcnv.config.loader as L
    monkeypatch.setattr(L, "DEFAULT_DIR", tmp_path)
    app = create_app()
    async with app.router.lifespan_context(app):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            yield c


async def test_status_and_control(client):
    r = await client.get("/api/status")
    assert r.status_code == 200
    assert r.json()["state"] == "idle"
    r = await client.post("/api/control/start")
    assert r.json()["state"] == "running"
    r = await client.post("/api/control/manual")
    assert r.status_code == 409
    r = await client.post("/api/control/stop")
    assert r.json()["state"] == "idle"
    r = await client.get("/api/health")
    assert r.json()["ok"]


async def test_profile_roundtrip(client):
    prof = (await client.get("/api/config/profile")).json()
    prof["module"]["id"] = "CNV-99"
    prof["recipes"]["default"]["speed_pct"] = 42
    r = await client.put("/api/config/profile", json=prof)
    assert r.status_code == 200, r.text
    s = (await client.get("/api/status")).json()
    assert s["module"]["id"] == "CNV-99"
    assert s["recipe_cfg"]["speed_pct"] == 42
    assert s["state"] == "idle"
    bad = dict(prof); bad["active_recipe"] = "nope"
    assert (await client.put("/api/config/profile", json=bad)).status_code == 422


async def test_templates_and_events(client):
    r = await client.get("/api/config/profiles")
    assert any(t["file"] == "belt_1motor_sim.yaml" for t in r.json())
    r = await client.get("/api/config/profiles/roller_zone_tcp.yaml")
    assert r.json()["module"]["type"] == "roller"
    await client.post("/api/control/start")
    import asyncio; await asyncio.sleep(0.7)
    ev = (await client.get("/api/events")).json()
    assert any(e["kind"] == "command" for e in ev)


async def test_ota_dev_mode(client):
    r = await client.get("/api/ota/status")
    assert r.json()["available_updater"] is False
    assert (await client.post("/api/ota/apply")).status_code == 409


async def test_fixed_control_routes_not_shadowed(client):
    r = await client.post("/api/control/recipe", json={"name": "default"})
    assert r.status_code == 200, r.text
    r = await client.post("/api/control/carrier", json={"id": "C-1"})
    assert r.status_code == 200, r.text
    assert (await client.post("/api/control/manual")).status_code == 200
    r = await client.post("/api/control/jog",
                          json={"direction": "fwd", "speed_pct": 20, "run": False})
    assert r.status_code == 200, r.text


async def test_specific_control_routes_not_shadowed(client):
    """/control/{action} must not swallow /control/recipe, /jog, /carrier (route order)."""
    r = await client.post("/api/control/recipe", json={"name": "slow"})
    assert r.status_code == 200, r.text
    s = (await client.get("/api/status")).json()
    assert s["recipe"] == "slow" and s["recipe_cfg"]["speed_pct"] == 30
    r = await client.post("/api/control/recipe", json={"name": "nope"})
    assert r.status_code != 200
    # jog reaches its handler (409 outside manual mode), not the generic "unknown action" 404
    r = await client.post("/api/control/jog", json={"direction": "fwd", "speed_pct": 10, "run": True})
    assert r.status_code != 404, r.text
    r = await client.post("/api/control/bogus")
    assert r.status_code == 404
