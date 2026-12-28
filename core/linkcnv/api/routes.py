from __future__ import annotations

from importlib.util import find_spec
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field

from .. import __version__
from ..config import Profile, list_profiles, load_profile, profiles_dir, save_profile
from ..config.presets import catalogue, lint_profile
from ..config.versions import diff, fingerprint, restore, snapshot
from ..config.wizard import WizardAnswers, build_profile
from .auth import PERMISSIONS, allowed, request_role, require
from .auth import login as auth_login
from .deps import ctx

router = APIRouter(prefix="/api")


def _err(e: Exception) -> HTTPException:
    return HTTPException(status_code=409, detail=str(e))


# ---------------------------------------------------------------- status
@router.get("/status")
async def status() -> dict:
    return ctx().controller.snapshot()


@router.get("/health")
async def health() -> dict:
    c = ctx().controller
    age = c.snapshot()["loop_age_ms"]
    ok = age < c.profile.watchdog_ms
    return {"ok": ok, "version": __version__, "loop_age_ms": age, "state": c.sm.state,
            "screens": len(ctx().bus.clients)}


# ---------------------------------------------------------------- control
class JogReq(BaseModel):
    motor: str | None = None
    direction: str = "fwd"
    speed_pct: float = 30
    run: bool = True
    ttl_ms: int | None = Field(None, ge=100, le=5000,
                               description="dead-man: motor stops unless the jog is repeated in time")


@router.post("/control/jog")
async def jog(req: JogReq, _role: str = require("manual")) -> dict:
    try:
        return await ctx().controller.send("jog", **req.model_dump())
    except Exception as e:  # noqa: BLE001
        raise _err(e) from e


class RecipeReq(BaseModel):
    name: str


@router.post("/control/recipe")
async def set_recipe(req: RecipeReq, _role: str = require("run")) -> dict:
    try:
        res = await ctx().controller.send("recipe", name=req.name)
        save_profile(ctx().controller.profile)
        return res
    except Exception as e:  # noqa: BLE001
        raise _err(e) from e


class SpeedReq(BaseModel):
    pct: float = Field(..., ge=20, le=150, description="% of the active recipe's speed")


@router.post("/control/speed")
async def set_speed(req: SpeedReq, _role: str = require("run")) -> dict:
    """Live speed trim on top of the recipe (not saved; 100 % again after a recipe change)."""
    try:
        res = await ctx().controller.send("speed", pct=req.pct)
    except Exception as e:  # noqa: BLE001
        raise _err(e) from e
    await ctx().store.add("command", {"action": "speed", "result": res})
    return res


@router.post("/control/clear_counts")
async def clear_counts(_role: str = require("run")) -> dict:
    """Set the item counters back to zero (start of a shift)."""
    res = await ctx().controller.send("clear_counts")
    await ctx().store.add("command", {"action": "clear_counts", "result": res})
    return res


class CarrierReq(BaseModel):
    id: str
    at_exit: bool = False


@router.post("/control/carrier")
async def set_carrier(req: CarrierReq, _role: str = require("run")) -> dict:
    """Assign a carrier/item id (e.g. from a barcode reader or WMS) to the next entering item."""
    try:
        return await ctx().controller.send("carrier", **req.model_dump())
    except Exception as e:  # noqa: BLE001
        raise _err(e) from e


class RouteReq(BaseModel):
    divert: bool | None = None


@router.post("/control/route")
async def set_route(req: RouteReq, _role: str = require("run")) -> dict:
    """Route for the next entering item: true = branch, false = straight, null = follow recipe."""
    try:
        return await ctx().controller.send("route", divert=req.divert)
    except Exception as e:  # noqa: BLE001
        raise _err(e) from e


class LiftReq(BaseModel):
    up: bool


@router.post("/control/lift")
async def set_lift(req: LiftReq, _role: str = require("run")) -> dict:
    """Lift conveyor: raise (up=true) or lower the deck. Allowed when idle or in manual."""
    try:
        return await ctx().controller.send("lift", up=req.up)
    except Exception as e:  # noqa: BLE001
        raise _err(e) from e


# generic /control/{action} must be registered after the fixed /control/* routes
# (jog, recipe, carrier, route, lift) or it shadows them
@router.post("/control/{action}")
async def control(action: str, _role: str = require("run")) -> dict:
    if action not in ("start", "stop", "reset", "manual", "auto", "release"):
        raise HTTPException(404, "unknown action")
    try:
        res = await ctx().controller.send(action)
    except Exception as e:  # noqa: BLE001
        raise _err(e) from e
    await ctx().store.add("command", {"action": action, "result": res})
    return res


# ---------------------------------------------------------------- io
class DoReq(BaseModel):
    value: bool


@router.post("/io/do/{name}")
async def set_do(name: str, req: DoReq, _role: str = require("manual")) -> dict:
    try:
        return await ctx().controller.send("set_do", name=name, value=req.value)
    except Exception as e:  # noqa: BLE001
        raise _err(e) from e


# ---------------------------------------------------------------- alarms / events
@router.get("/alarms")
async def alarms() -> list[dict]:
    return ctx().controller.alarms.snapshot()


@router.post("/alarms/{code}/ack")
async def ack(code: str, _role: str = require("run")) -> dict:
    return await ctx().controller.send("ack", code=code)


@router.get("/events")
async def events(kind: str | None = None, limit: int = 200) -> list[dict]:
    return await ctx().store.list(kind, min(limit, 2000))


# ---------------------------------------------------------------- config
SECRET_MASK = "••••"


def _secrets(p: Profile) -> list[tuple[object, str]]:
    return [(p.auth, "operator_pin"), (p.auth, "developer_pin"), (p.mqtt, "password")]


@router.get("/config/profile")
async def get_profile(request: Request) -> dict:
    """Secrets (PINs, MQTT password) are masked unless the caller may edit the config."""
    p = ctx().controller.profile
    if "config" in allowed(request_role(request)):
        return p.model_dump(mode="json")
    q = p.model_copy(deep=True)
    for obj, k in _secrets(q):
        if getattr(obj, k):
            setattr(obj, k, SECRET_MASK)
    return q.model_dump(mode="json")


@router.put("/config/profile")
async def put_profile(profile: Profile, note: str = Query("", max_length=200),
                      source: str = Query("edit", pattern="^(edit|wizard|3d)$"),
                      role: str = require("config")) -> dict:
    c = ctx().controller
    # a masked secret coming back means "unchanged"
    for (new_obj, k), (cur_obj, _) in zip(_secrets(profile), _secrets(c.profile), strict=True):
        if getattr(new_obj, k) == SECRET_MASK:
            setattr(new_obj, k, getattr(cur_obj, k))
    return await _activate(profile, source, role, note)


async def _activate(profile: Profile, source: str, role: str, note: str = "") -> dict:
    """Save + restart the controller with a configuration, and keep it in the history."""
    c, store = ctx().controller, ctx().store
    if c.sm.state.value in ("running", "manual"):
        raise HTTPException(409, "stop the conveyor before changing the configuration")
    save_profile(profile)
    await c.reload(profile)
    vid = await record_version(store, profile, source, role, note)
    await store.add("config", {"action": "profile_saved", "module": profile.module.id,
                               "version": vid, "source": source})
    return {"ok": True, "state": c.sm.state, "version": vid}


async def record_version(store, profile: Profile, source: str, role: str = "", note: str = "") -> int:
    """New history entry, unless nothing changed since the latest one."""
    data = snapshot(profile)
    fp = fingerprint(data)
    last = await store.config_version()
    if last and last["hash"] == fp:
        if note:
            await store.label_config_version(last["id"], note, last["pinned"])
        return last["id"]
    if last is None:
        source = "first"
    return await store.add_config_version(data, fp, source, role, note,
                                          len(diff(last["data"], data)) if last else 0)


@router.get("/config/versions")
async def config_versions(_role: str = require("config")) -> dict:
    now = fingerprint(snapshot(ctx().controller.profile))
    rows = await ctx().store.config_versions()
    cur = next((r["id"] for r in rows if r["hash"] == now), None)
    return {"current": cur, "versions": rows}


async def _version(vid: int) -> dict:
    v = await ctx().store.config_version(vid)
    if v is None:
        raise HTTPException(404, "version not found")
    return v


@router.get("/config/versions/{vid}")
async def config_version(vid: int, _role: str = require("config")) -> dict:
    """One version: its content, what it changed, and what restoring it would change now."""
    v = await _version(vid)
    rows = await ctx().store.config_versions()
    prev = next((r["id"] for r in rows if r["id"] < vid), None)
    before = (await _version(prev))["data"] if prev is not None else None
    return {**v, "previous": prev, "diff": diff(before, v["data"]) if before else [],
            "restore_diff": diff(snapshot(ctx().controller.profile), v["data"])}


class VersionLabel(BaseModel):
    note: str = Field("", max_length=200)
    pinned: bool = False


@router.patch("/config/versions/{vid}")
async def label_version(vid: int, req: VersionLabel, _role: str = require("config")) -> dict:
    if not await ctx().store.label_config_version(vid, req.note.strip(), req.pinned):
        raise HTTPException(404, "version not found")
    return {"ok": True}


@router.post("/config/versions/{vid}/restore")
async def restore_version(vid: int, role: str = require("config")) -> dict:
    """Activate an earlier configuration. PINs and passwords stay as they are now."""
    v = await _version(vid)
    try:
        profile = restore(v["data"], ctx().controller.profile)
    except ValueError as e:
        raise HTTPException(422, f"this version no longer fits the software: {e}") from e
    return await _activate(profile, f"restore:{vid}", role)


@router.post("/config/import")
async def import_config(raw: dict, role: str = require("config")) -> dict:
    """Activate an exported configuration file (PINs and passwords stay as they are now)."""
    if not isinstance(raw.get("module"), dict) or not raw.get("drivers"):
        raise HTTPException(422, "not a configuration file")
    try:
        profile = restore(raw, ctx().controller.profile)
    except ValueError as e:
        raise HTTPException(422, f"not a valid configuration: {e}") from e
    return await _activate(profile, "import", role)


@router.post("/config/profile/validate")
async def validate_profile(profile: Profile) -> dict:
    return {"ok": True, "module": profile.module.model_dump()}


@router.get("/config/profiles")
async def profiles() -> list[dict]:
    return list_profiles()


@router.get("/config/profiles/{file}")
async def profile_template(file: str) -> dict:
    p = profiles_dir() / file
    if not p.exists() or p.suffix != ".yaml":
        raise HTTPException(404, "not found")
    return load_profile(p).model_dump(mode="json")


def serial_ports() -> list[str]:
    """RS485 / USB serial ports found on this machine (COM3, /dev/ttyUSB0 ...)."""
    from serial.tools.list_ports import comports
    return sorted(p.device for p in comports() if not p.device.startswith("/dev/ttyS"))


@router.get("/config/presets")
async def profile_presets() -> dict:
    """Sensor roles/sets and motor types with vendor examples for the setup UI."""
    return {**catalogue(), "serial_ports": serial_ports(), "gpio": find_spec("gpiozero") is not None}


@router.post("/config/wizard")
async def config_wizard(a: WizardAnswers, _role: str = require("config")) -> dict:
    """Easy setup: plain answers -> complete profile + wiring table + check. Saves nothing."""
    r = build_profile(a, ctx().controller.profile)
    issues = lint_profile(r["profile"])
    return {**r, "profile": r["profile"].model_dump(mode="json"), "issues": issues,
            "ok": not any(i["level"] == "error" for i in issues)}


@router.post("/config/profile/lint")
async def profile_lint(raw: dict) -> dict:
    """Non-fatal setup check (missing E-Stop, duplicate channels, motor/driver mismatch...)."""
    issues = lint_profile(raw)
    return {"ok": not any(i["level"] == "error" for i in issues), "issues": issues}


@router.get("/config/schema")
async def profile_schema() -> dict:
    return Profile.model_json_schema()


# ---------------------------------------------------------------- sim (dev)
class SimReq(BaseModel):
    op: str
    id: str | None = None
    ch: int | None = None
    value: bool | None = None
    motor: str | None = None
    code: int | None = None
    pressed: bool | None = None
    pos_mm: float | None = None
    size: str | None = None
    length_mm: float | None = None
    width_mm: float | None = None
    height_mm: float | None = None
    weight_kg: float | None = None
    color: str | None = None
    interval_ms: int | None = None
    divert: bool | None = None


@router.post("/sim")
async def sim(req: SimReq, _role: str = require("sim")) -> Any:
    try:
        return await ctx().controller.send("sim", **{k: v for k, v in req.model_dump().items()
                                                    if v is not None})
    except Exception as e:  # noqa: BLE001
        raise _err(e) from e


# ---------------------------------------------------------------- auth
class LoginReq(BaseModel):
    pin: str


@router.post("/auth/login")
async def do_login(req: LoginReq) -> dict:
    cfg = ctx().controller.profile.auth
    token = auth_login(req.pin, cfg)
    from .auth import parse_token
    return {"token": token, "role": parse_token(token)}


@router.get("/auth/me")
async def me(request: Request) -> dict:
    role = request_role(request)
    return {"role": role, "enabled": ctx().controller.profile.auth.enabled, "perms": allowed(role)}


@router.get("/auth/permissions")
async def permissions() -> dict:
    """Permission -> minimum role table (for docs / UI)."""
    return {"roles": ["viewer", "operator", "developer"], "permissions": PERMISSIONS}


# ---------------------------------------------------------------- diagnostics
@router.get("/metrics/{motor}")
async def metrics(motor: str, minutes: int = 30, source: str = "ram") -> dict:
    c = ctx().controller
    if source == "db":
        rows = await ctx().store.metrics(motor, hours=minutes / 60)
        data = [[r[0], r[1], r[2], r[3]] for r in rows]
    else:
        data = c.diag.trend(motor, minutes) if c.diag else []
    return {"motor": motor, "minutes": minutes,
            "columns": ["ts", "current_a", "hz", "running"], "data": data,
            "diag": (c.diag.snapshot().get(motor) if c.diag else None)}


# ---------------------------------------------------------------- robot
def _robot():
    r = ctx().controller.robot
    if r is None:
        raise HTTPException(404, "robot gateway disabled (profile northbound.robot.enabled)")
    return r


@router.get("/robot/task")
async def robot_task() -> dict:
    return _robot().snapshot()


@router.get("/robot/place_ready")
async def robot_place_ready() -> dict:
    return {"ready": _robot().place_ready()}


class PlaceReq(BaseModel):
    carrier: str | None = None


@router.post("/robot/place")
async def robot_place(req: PlaceReq, _role: str = require("robot")) -> dict:
    try:
        return _robot().reserve_place(req.carrier)
    except Exception as e:  # noqa: BLE001
        raise _err(e) from e


@router.post("/robot/done")
async def robot_done(req: PlaceReq, _role: str = require("robot")) -> dict:
    return _robot().done(req.carrier)


# ---------------------------------------------------------------- line / fleet
def _line():
    ln = ctx().controller.line
    if ln is None:
        raise HTTPException(404, "line view unavailable (MQTT not connected)")
    return ln


@router.get("/line")
async def line() -> dict:
    return _line().snapshot()


class LineCmd(BaseModel):
    targets: list[str] | None = None
    name: str | None = None


@router.post("/line/{action}")
async def line_cmd(action: str, req: LineCmd, _role: str = require("run")) -> dict:
    if action not in ("start", "stop", "reset", "release"):
        raise HTTPException(404, "unknown action")
    res = _line().command(action, req.targets)
    await ctx().store.add("command", {"action": f"line_{action}", "sent": res["sent"]})
    return res


@router.get("/line/ota/status")
async def fleet_status() -> dict:
    f = ctx().controller.fleet
    return f.state if f else {"running": False, "log": [], "results": {}}


@router.post("/line/ota/start")
async def fleet_start(req: LineCmd, _role: str = require("ota")) -> dict:
    f = ctx().controller.fleet
    if f is None:
        raise HTTPException(404, "fleet unavailable (MQTT not connected)")
    try:
        return await f.start(req.targets)
    except Exception as e:  # noqa: BLE001
        raise _err(e) from e


# ---------------------------------------------------------------- ota
@router.get("/ota/status")
async def ota_status() -> dict:
    return await ctx().ota.status()


@router.post("/ota/check")
async def ota_check(_role: str = require("ota")) -> dict:
    return await ctx().ota.check()


def _ota_allowed() -> None:
    """Changing the program restarts the controller: never while something is moving."""
    if ctx().controller.sm.state.value in ("running", "manual"):
        raise HTTPException(409, "stop the conveyor before changing the program version")


@router.post("/ota/apply")
async def ota_apply(_role: str = require("ota")) -> dict:
    _ota_allowed()
    try:
        return await ctx().ota.apply()
    except Exception as e:  # noqa: BLE001
        raise _err(e) from e


@router.post("/ota/rollback")
async def ota_rollback(_role: str = require("ota")) -> dict:
    _ota_allowed()
    try:
        return await ctx().ota.rollback()
    except Exception as e:  # noqa: BLE001
        raise _err(e) from e


class SwitchReq(BaseModel):
    tag: str = Field(..., pattern=r"^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$")


@router.post("/ota/switch")
async def ota_switch(req: SwitchReq, _role: str = require("ota")) -> dict:
    """Go to a program version that already ran healthily on this device."""
    _ota_allowed()
    try:
        return await ctx().ota.switch(req.tag)
    except Exception as e:  # noqa: BLE001
        raise _err(e) from e
