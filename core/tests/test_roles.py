"""Developer / operator separation (api/auth.py PERMISSIONS)."""
import pytest
from httpx import ASGITransport, AsyncClient

from linkcnv.config import Profile
from linkcnv.config.presets import lint_profile


@pytest.fixture
async def client(monkeypatch, tmp_path):
    monkeypatch.setenv("LINKCNV_DATA", str(tmp_path))
    import linkcnv.api.auth as auth
    import linkcnv.config.loader as L
    monkeypatch.setattr(L, "DEFAULT_DIR", tmp_path)
    monkeypatch.setattr(auth, "_secret", None)
    monkeypatch.setattr(auth, "data_dir", lambda: tmp_path)
    from linkcnv.api.deps import ctx
    from linkcnv.main import create_app
    app = create_app()
    async with app.router.lifespan_context(app):
        ctx().controller.profile.auth.enabled = True
        ctx().controller.profile.auth.operator_pin = "1111"
        ctx().controller.profile.auth.developer_pin = "2222"
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://t") as c:
            yield c


async def _hdr(c, pin):
    tok = (await c.post("/api/auth/login", json={"pin": pin})).json()["token"]
    return {"Authorization": f"Bearer {tok}"}


async def test_permission_matrix(client):
    c = client
    op = await _hdr(c, "1111")
    dev = await _hdr(c, "2222")
    me = (await c.get("/api/auth/me", headers=op)).json()
    assert me["role"] == "operator" and "run" in me["perms"] and "config" not in me["perms"]
    viewer = (await c.get("/api/auth/me")).json()
    assert viewer["perms"] == ["view"]

    calls = [  # (method, path, json, viewer, operator, developer) expected 'ok' flags
        ("post", "/api/control/start", None, False, True, True),
        ("post", "/api/control/stop", None, False, True, True),
        ("post", "/api/alarms/X/ack", None, False, True, True),
        ("post", "/api/sim", {"op": "snapshot"}, False, False, True),
        ("post", "/api/ota/check", None, False, False, None),   # None: not 403 (OTA may be absent)
    ]
    for method, path, body, *expect in calls:
        for hdr, ok in zip(({}, op, dev), expect, strict=True):
            r = await getattr(c, method)(path, headers=hdr, json=body)
            if ok is None:
                assert r.status_code != 403, (path, r.text)
            elif ok:
                assert r.status_code not in (401, 403), (path, hdr, r.text)
            else:
                assert r.status_code == 403, (path, hdr, r.status_code)


async def test_secrets_masked_and_preserved(client):
    c = client
    dev = await _hdr(c, "2222")
    op = await _hdr(c, "1111")
    masked = (await c.get("/api/config/profile", headers=op)).json()
    assert masked["auth"]["developer_pin"] == "••••" and masked["auth"]["operator_pin"] == "••••"
    assert (await c.put("/api/config/profile", headers=op, json=masked)).status_code == 403
    # developer saving a masked copy keeps the real PINs
    masked["module"]["name"] = "renamed"
    assert (await c.put("/api/config/profile", headers=dev, json=masked)).status_code == 200
    real = (await c.get("/api/config/profile", headers=await _hdr(c, "2222"))).json()
    assert real["auth"]["developer_pin"] == "2222" and real["module"]["name"] == "renamed"


def test_legacy_admin_names():
    p = Profile.model_validate({"auth": {"admin_pin": "5555"}})
    assert p.auth.developer_pin == "5555"


def test_legacy_admin_token(monkeypatch, tmp_path):
    import linkcnv.api.auth as auth
    monkeypatch.setattr(auth, "_secret", None)
    monkeypatch.setattr(auth, "data_dir", lambda: tmp_path)
    assert auth.parse_token(auth.make_token("admin", 5)) == "developer"
    assert auth.allowed("admin") == list(auth.PERMISSIONS)


def test_lint_auth():
    p = Profile.model_validate(
        {"auth": {"enabled": True, "operator_pin": "12", "developer_pin": "12"}})
    errs = " ".join(i["msg"] for i in lint_profile(p) if i["level"] == "error")
    assert "같습니다" in errs and "숫자" in errs
    p2 = Profile.model_validate({"auth": {"enabled": True}})
    assert any("기본 PIN" in i["msg"] for i in lint_profile(p2))
