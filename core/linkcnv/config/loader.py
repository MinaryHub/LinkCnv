from __future__ import annotations

import os
from pathlib import Path

import yaml

from .schema import Profile

DEFAULT_DIR = Path(os.environ.get("LINKCNV_DATA", Path.home() / ".linkcnv"))
ACTIVE_FILE = "profile.yaml"


def data_dir() -> Path:
    DEFAULT_DIR.mkdir(parents=True, exist_ok=True)
    return DEFAULT_DIR


def profiles_dir() -> Path:
    """Template profiles shipped with the app (or overridden by env)."""
    p = os.environ.get("LINKCNV_PROFILES")
    if p:
        return Path(p)
    # repo layout: core/linkcnv/config/loader.py -> ../../../profiles
    return Path(__file__).resolve().parents[3] / "profiles"


def load_profile(path: str | Path | None = None) -> Profile:
    path = Path(path) if path else data_dir() / ACTIVE_FILE
    if not path.exists():
        return Profile()
    with open(path, encoding="utf-8") as f:
        raw = yaml.safe_load(f) or {}
    return Profile.model_validate(raw)


def save_profile(profile: Profile, path: str | Path | None = None) -> Path:
    path = Path(path) if path else data_dir() / ACTIVE_FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        yaml.safe_dump(profile.model_dump(mode="json"), f, sort_keys=False, allow_unicode=True)
    os.replace(tmp, path)
    return path


def list_profiles() -> list[dict]:
    out = []
    d = profiles_dir()
    if not d.exists():
        return out
    for p in sorted(d.glob("*.yaml")):
        try:
            prof = load_profile(p)
            out.append({"file": p.name, "id": prof.module.id, "name": prof.module.name,
                        "type": prof.module.type})
        except Exception as e:  # noqa: BLE001
            out.append({"file": p.name, "error": str(e)})
    return out
