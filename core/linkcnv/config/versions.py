"""Configuration history: what is stored per version, how two versions are compared, restored.

A version holds the conveyor configuration only. Access control (PINs) and the MQTT password
are never written to the history, and restoring an old version never changes them: going back
to last month's sensor wiring must not bring back last month's PINs.
"""
from __future__ import annotations

import hashlib
import json
from typing import Any

from .schema import Profile

# changed by operators while running (work mode), so it is not a configuration change
_RUNTIME = ("active_recipe",)


def snapshot(p: Profile) -> dict[str, Any]:
    d = p.model_dump(mode="json")
    d.pop("auth", None)
    d["mqtt"].pop("password", None)
    return d


def fingerprint(d: dict[str, Any]) -> str:
    core = {k: v for k, v in d.items() if k not in _RUNTIME}
    return hashlib.sha256(json.dumps(core, sort_keys=True).encode()).hexdigest()[:16]


def restore(d: dict[str, Any], current: Profile) -> Profile:
    """Stored version (or an exported file) + the current secrets -> profile to activate."""
    raw = {k: v for k, v in d.items() if k != "auth"}
    raw["auth"] = current.auth.model_dump()
    raw["mqtt"] = {**(raw.get("mqtt") or {}), "password": current.mqtt.password}
    if current.active_recipe in (raw.get("recipes") or {}):
        raw["active_recipe"] = current.active_recipe
    return Profile.model_validate(raw)


def diff(a: dict[str, Any], b: dict[str, Any]) -> list[dict[str, Any]]:
    """Changes from a to b: [{path, op: add|remove|change, before, after}].

    Named things (sensors, motors...) are matched by name, so inserting one in the middle
    shows up as one addition: path "sensors/in_pe/di"."""
    out: list[dict[str, Any]] = []

    def named(x: Any) -> bool:
        return isinstance(x, list) and all(isinstance(i, dict) and "name" in i for i in x)

    def walk(path: str, x: Any, y: Any) -> None:
        if x == y:
            return
        if named(x) and named(y) and (x or y):
            x, y = {i["name"]: i for i in x}, {i["name"]: i for i in y}
        if isinstance(x, dict) and isinstance(y, dict):
            for k in [*x, *(k for k in y if k not in x)]:
                p = f"{path}/{k}" if path else str(k)
                if k not in x:
                    # a field that appears empty is not worth a line
                    if y[k] not in (None, [], {}):
                        out.append({"path": p, "op": "add", "before": None, "after": y[k]})
                elif k not in y:
                    if x[k] not in (None, [], {}):
                        out.append({"path": p, "op": "remove", "before": x[k], "after": None})
                else:
                    walk(p, x[k], y[k])
            return
        out.append({"path": path, "op": "change", "before": x, "after": y})

    walk("", {k: v for k, v in a.items() if k not in _RUNTIME},
         {k: v for k, v in b.items() if k not in _RUNTIME})
    return out
