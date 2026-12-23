#!/usr/bin/env python3
"""CI side: write the OTA manifest of a release.

  RELEASE_NOTES="..." python make_manifest.py --tag v0.5.0 --repo owner/Repo --out out/manifest.json
  python make_manifest.py --tag v0.5.0 --check      -> only verify tag == linkcnv.__version__

Notes come from the environment, never from the command line, so nothing in them can be run by
a shell. Image names are lower-cased: registries reject capitals.
"""
import argparse
import json
import os
import re
import sys
from pathlib import Path

INIT = Path(__file__).resolve().parents[1] / "core" / "linkcnv" / "__init__.py"


def app_version() -> str:
    return re.search(r'__version__ = "([^"]+)"', INIT.read_text()).group(1)


def build(tag: str, repo: str, notes: str, channel: str = "stable") -> dict:
    ver = tag.removeprefix("v")
    if ver != app_version():
        # the UI compares the manifest with the running version: a mismatch would offer the
        # same update for ever
        raise ValueError(f"release tag {tag} does not match linkcnv.__version__ {app_version()}")
    return {"channel": channel, "version": ver, "tag": ver, "image": f"ghcr.io/{repo.lower()}",
            "notes": notes.strip()}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tag", required=True)
    ap.add_argument("--repo", default="")
    ap.add_argument("--out", default="out/manifest.json")
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()
    try:
        m = build(a.tag, a.repo, os.environ.get("RELEASE_NOTES", ""))
    except ValueError as e:
        sys.exit(f"error: {e}")
    if not a.check:
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_text(json.dumps(m, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"ok: {m['image'] if a.repo else 'version'} {m['version']}")


if __name__ == "__main__":
    main()
