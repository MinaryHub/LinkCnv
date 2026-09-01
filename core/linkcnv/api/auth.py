"""PIN -> HMAC-signed bearer token with roles (viewer < operator < admin).

Disabled (`profile.auth.enabled=false`): every request is implicitly admin, so
bench setups and tests keep working with zero friction. The signing secret is
generated per device and stored in the data dir.
"""
from __future__ import annotations

import hashlib
import hmac
import secrets
import time
from pathlib import Path

from fastapi import Depends, HTTPException, Request

from ..config.loader import data_dir

_ROLE_RANK = {"viewer": 0, "operator": 1, "admin": 2}
_secret: bytes | None = None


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
    body = f"{role}:{exp}"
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
        return role if role in _ROLE_RANK else None
    except Exception:  # noqa: BLE001
        return None


def login(pin: str, auth_cfg) -> str:
    """PIN -> role. Raises on mismatch."""
    if hmac.compare_digest(pin, auth_cfg.admin_pin):
        role = "admin"
    elif hmac.compare_digest(pin, auth_cfg.operator_pin):
        role = "operator"
    else:
        raise HTTPException(401, "wrong PIN")
    return make_token(role, auth_cfg.token_ttl_min)


def request_role(request: Request) -> str:
    from .deps import ctx
    cfg = ctx().controller.profile.auth
    if not cfg.enabled:
        return "admin"
    authz = request.headers.get("authorization", "")
    token = authz.removeprefix("Bearer ").strip() if authz.lower().startswith("bearer ") else \
        request.query_params.get("token", "")
    role = parse_token(token) if token else None
    return role or "viewer"


def require(min_role: str):
    async def dep(request: Request) -> str:
        role = request_role(request)
        if _ROLE_RANK[role] < _ROLE_RANK[min_role]:
            raise HTTPException(403, f"requires {min_role} role" if role != "viewer"
                                else f"login required ({min_role})")
        return role
    return Depends(dep)
