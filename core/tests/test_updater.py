"""Release + OTA rehearsal: manifest -> signature -> check -> switch -> (rollback), with a fake
`docker` that records which image the compose file would start."""
import base64
import importlib.util
import json
import os
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from linkcnv import __version__

ROOT = Path(__file__).resolve().parents[2]
RAW = (serialization.Encoding.Raw, serialization.PublicFormat.Raw)


def load(name):
    spec = importlib.util.spec_from_file_location(name, ROOT / "updater" / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_manifest_is_safe_and_consistent():
    m = load("make_manifest")
    notes = '새 기능 "쉬운 설정" `echo x` $(id)\n둘째 줄'
    r = m.build(f"v{__version__}", "MinaryHub/LinkCnv", notes)
    assert r["image"] == "ghcr.io/minaryhub/linkcnv" and r["tag"] == __version__ and r["notes"] == notes
    with pytest.raises(ValueError, match="does not match"):
        m.build("v99.0.0", "a/b", "")


def test_versions_agree():
    assert f'version = "{__version__}"' in (ROOT / "core" / "pyproject.toml").read_text()
    assert f"## {__version__}" in (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")


@pytest.fixture
def device(tmp_path, monkeypatch):
    """A device running 0.4.0 plus an update server; `bad` = tags whose health check fails."""
    d = tmp_path
    (d / "bin").mkdir()
    (d / "etc").mkdir()
    log = d / "docker.log"
    fake = d / "bin" / "docker"
    fake.write_text(f"""#!/bin/sh
echo "$@" >> {log}
if [ "$1" = compose ]; then
  [ "$2" = --env-file ] || {{ echo ghcr.io/default:latest > {d}/running; exit 0; }}
  . "$3"; echo "$LINKCNV_IMAGE:$LINKCNV_TAG" > {d}/running
fi
""")
    fake.chmod(0o755)
    monkeypatch.setenv("PATH", f"{d / 'bin'}:{os.environ['PATH']}")
    (d / "running").write_text("ghcr.io/old/linkcnv:0.4.0\n")
    (d / "etc" / "version.env").write_text("LINKCNV_IMAGE=ghcr.io/old/linkcnv\nLINKCNV_TAG=0.4.0\nLINKCNV_PREV_TAG=\n")

    key = Ed25519PrivateKey.generate()
    (d / "etc" / "ota_pub.key").write_text(base64.b64encode(key.public_key().public_bytes(*RAW)).decode())
    manifest = json.dumps(load("make_manifest").build(f"v{__version__}", "MinaryHub/LinkCnv", "메모")).encode()
    files = {"/m.json": manifest, "/m.json.sig": base64.b64encode(key.sign(manifest))}
    bad: set[str] = set()

    class H(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/health":
                tag = (d / "running").read_text().strip().rsplit(":", 1)[1]
                body = json.dumps({"ok": tag not in bad, "version": tag}).encode()
            else:
                body = files[self.path]
            self.send_response(200)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a):
            pass

    srv = HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_port}"
    for k, v in {"LINKCNV_COMPOSE_DIR": d, "LINKCNV_VERSION_ENV": d / "etc" / "version.env",
                 "LINKCNV_OTA_STATE": d / "ota.json", "LINKCNV_OTA_PUBKEY": d / "etc" / "ota_pub.key",
                 "LINKCNV_MANIFEST_URL": f"{base}/m.json", "LINKCNV_HEALTH_URL": f"{base}/health",
                 "LINKCNV_HEALTH_TIMEOUT": "1"}.items():
        monkeypatch.setenv(k, str(v))
    up = load("linkcnv_updater")
    monkeypatch.setattr(up.time, "sleep", lambda _s: None)
    yield up, up.Updater(), d, files, bad
    srv.shutdown()


def running(d):
    return (d / "running").read_text().strip()


def test_update_starts_the_released_image(device):
    _up, u, d, _files, _bad = device
    assert u.check()["available"] == __version__
    u._apply_blocking(u.manifest["image"], u.manifest["tag"])
    assert running(d) == f"ghcr.io/minaryhub/linkcnv:{__version__}"
    assert u.status()["previous"] == "0.4.0" and u.state["pending"] is None
    u.rollback()
    assert running(d) == "ghcr.io/old/linkcnv:0.4.0"


async def test_program_history_and_switch(device):
    _up, u, d, _files, _bad = device
    assert [(h["tag"], h["action"]) for h in u.status()["history"]] == [("0.4.0", "install")]
    u.check()
    u._apply_blocking(u.manifest["image"], u.manifest["tag"])
    assert u.status()["history"][0]["notes"] == "메모"
    with pytest.raises(RuntimeError, match="never ran"):
        await u.switch("evil")
    with pytest.raises(RuntimeError, match="already running"):
        await u.switch(__version__)
    u._apply_blocking(u.known()["0.4.0"], "0.4.0", "switch")
    assert running(d) == "ghcr.io/old/linkcnv:0.4.0" and u.status()["history"][0]["action"] == "switch"


def test_unhealthy_version_is_rolled_back(device):
    _up, u, d, _files, bad = device
    bad.add(__version__)
    u.check()
    u._apply_blocking(u.manifest["image"], u.manifest["tag"])
    assert running(d) == "ghcr.io/old/linkcnv:0.4.0" and "rolled back" in u.state["last_result"]
    assert __version__ not in u.known()                 # a version that failed can't be picked


def test_tampered_manifest_is_refused(device):
    _up, u, _d, files, _bad = device
    files["/m.json"] = files["/m.json"].replace(b"minaryhub", b"attacker")
    with pytest.raises(RuntimeError, match="signature"):
        u.check()


def test_power_loss_during_update_recovers(device):
    up, u, d, _files, bad = device
    bad.add(__version__)
    u.state["pending"] = {"from": "0.4.0", "to": __version__, "ts": 0}
    up.write_env(d / "etc" / "version.env", {"LINKCNV_IMAGE": "ghcr.io/minaryhub/linkcnv", "LINKCNV_TAG": __version__,
                                            "LINKCNV_PREV_IMAGE": "ghcr.io/old/linkcnv"})
    (d / "running").write_text(f"ghcr.io/minaryhub/linkcnv:{__version__}\n")
    u.recover()
    assert running(d) == "ghcr.io/old/linkcnv:0.4.0" and u.state["pending"] is None


@pytest.mark.parametrize(("before", "args", "after"), [
    ("", ["new/x", "1.0"], ("new/x", "1.0", "", "")),                               # first install
    ("old/x 0.4", ["new/x", "1.0"], ("new/x", "1.0", "0.4", "old/x")),              # upgrade
    ("old/x latest", ["new/x", "latest"], ("new/x", "latest", "latest", "old/x")),  # only the owner changed
    ("old/x 0.4", [], ("old/x", "0.4", None, None)),                                # re-run keeps the version
])
def test_installer_keeps_the_old_image_for_rollback(tmp_path, before, args, after):
    """Runs the version part of install.sh against a temporary version.env."""
    env = tmp_path / "version.env"
    if before:
        img, tag = before.split()
        env.write_text(f"LINKCNV_IMAGE={img}\nLINKCNV_TAG={tag}\n")
    sh = (ROOT / "deploy" / "install.sh").read_text()
    head = sh[sh.index("set -euo"):sh.index("SRC_DIR=")]
    part = sh[sh.index("VERSION_ENV="):sh.index("[ -f /etc/linkcnv/updater.env ]")]
    subprocess.run(["bash", "-c", head + part, "install.sh", *args], check=True,
                   env={**os.environ, "LINKCNV_VERSION_ENV": str(env)})
    got = dict(line.split("=", 1) for line in env.read_text().split())
    assert tuple(got.get(f"LINKCNV_{k}") for k in ("IMAGE", "TAG", "PREV_TAG", "PREV_IMAGE")) == after
