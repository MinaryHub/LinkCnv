"""PIN -> HMAC-signed bearer token with roles: viewer < operator < developer.

  * viewer    - read-only (status, 3D view, alarms, events)
  * operator  - runs the line: start/stop/reset/release, recipe, alarm ack,
                manual jog/outputs, robot hand-off, line commands
  * developer - configures: profile edit/save (incl. secrets), simulation
                (virtual items, fault injection), OTA / fleet rollout

`PERMISSIONS` is the single source of truth; the UI receives the caller's
permission list from GET /api/auth/me and hides what it can't do.

Disabled (`profile.auth.enabled=false`): every request is implicitly developer, so
bench setups and tests keep working with zero friction. The signing secret is
generated per device and stored in the data dir. Legacy role name "admin" is
accepted as "developer" (old tokens / code).
"""
from __future__ import annotations

import hashlib
import hmac
import secrets
import time
from pathlib import Path

from fastapi import Depends, HTTPException, Request

from ..config.loader import data_dir

_ROLE_RANK = {"viewer": 0, "operator": 1, "developer": 2}
_ALIASES = {"admin": "developer"}
ROLE_LABEL = {"viewer": "뷰어", "operator": "운영자", "developer": "개발자"}

# permission -> minimum role
PERMISSIONS: dict[str, str] = {
    "view": "viewer",
    "run": "operator",       # start/stop/reset/release, recipe, carrier, alarm ack, line run/stop
    "manual": "operator",    # manual mode, jog, forced outputs
    "robot": "operator",     # robot place/done over REST
    "config": "developer",   # profile edit/save, PINs / MQTT password
    "sim": "developer",      # virtual items, fault / E-Stop injection
    "ota": "developer",      # OTA check/apply/rollback, fleet rollout
}
_secret: bytes | None = None


def norm_role(role: str) -> str:
    return _ALIASES.get(role, role)


def rank(role: str) -> int:
    return _ROLE_RANK.get(norm_role(role), -1)


def allowed(role: str) -> list[str]:
    return [p for p, r in PERMISSIONS.items() if rank(role) >= _ROLE_RANK[r]]


def _get_secret() -> bytes:
    global _secret
    if _secret is None:
        f = Path(data_dir()) / "auth.secret"
        if not f.exists():
            f.write_text(secrets.token_hex(32))
            f.chmod(0o600)
        _secret = bytes.fromhex(f.read_text().strip())
    return _secret


def make_token(role: str, ttl_min: int) -> str:
    exp = int(time.time()) + ttl_min * 60
    body = f"{norm_role(role)}:{exp}"
    sig = hmac.new(_get_secret(), body.encode(), hashlib.sha256).hexdigest()[:32]
    return f"{body}:{sig}"


def parse_token(token: str) -> str | None:
    """Returns role or None."""
    try:
        role, exp, sig = token.rsplit(":", 2)
        body = f"{role}:{exp}"
        good = hmac.new(_get_secret(), body.encode(), hashlib.sha256).hexdigest()[:32]
        if not hmac.compare_digest(sig, good):
            return None
        if int(exp) < time.time():
            return None
        role = norm_role(role)
        return role if role in _ROLE_RANK else None
    except Exception:  # noqa: BLE001
        return None


def login(pin: str, auth_cfg) -> str:
    """PIN -> token. Raises on mismatch."""
    if hmac.compare_digest(pin, auth_cfg.developer_pin):
        role = "developer"
    elif hmac.compare_digest(pin, auth_cfg.operator_pin):
        role = "operator"
    else:
        raise HTTPException(401, "wrong PIN")
    return make_token(role, auth_cfg.token_ttl_min)


def request_role(request: Request) -> str:
    from .deps import ctx
    cfg = ctx().controller.profile.auth
    if not cfg.enabled:
        return "developer"
    authz = request.headers.get("authorization", "")
    token = authz.removeprefix("Bearer ").strip() if authz.lower().startswith("bearer ") else \
        request.query_params.get("token", "")
    role = parse_token(token) if token else None
    return role or "viewer"


def require(what: str):
    """Dependency: `what` is a permission name (see PERMISSIONS) or a role name."""
    min_role = PERMISSIONS.get(what, norm_role(what))

    async def dep(request: Request) -> str:
        role = request_role(request)
        if rank(role) < _ROLE_RANK[min_role]:
            need = ROLE_LABEL[min_role]
            raise HTTPException(403, f"{need} 권한이 필요합니다 ({min_role})" if role != "viewer"
                                else f"로그인 필요: {need} 권한 ({min_role})")
        return role
    return Depends(dep)
