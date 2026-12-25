#!/usr/bin/env python3
"""LinkCnv OTA updater (runs on the host as root, outside the app container).

Design
------
* The app runs as a docker compose service `core` whose image tag is read from
  /etc/linkcnv/version.env  (LINKCNV_TAG=<tag>).
* A signed manifest lives at $MANIFEST_URL:
      {"channel":"stable","version":"0.2.0","tag":"0.2.0","image":"ghcr.io/org/linkcnv",
       "notes":"...", "min_version":"0.1.0"}
  plus <manifest>.sig  = base64 ed25519 signature over the raw manifest bytes.
  Public key in /etc/linkcnv/ota_pub.key (base64 raw 32 bytes). Unsigned manifests
  are accepted only when REQUIRE_SIG=0 (dev).
* apply():  pull new image -> write version.env (keeping previous tag) ->
  `docker compose up -d core` -> poll GET /api/health for HEALTH_TIMEOUT s ->
  on failure: restore previous tag and `up -d` again (auto-rollback).
* State is persisted in /var/lib/linkcnv/ota.json so a power loss mid-update
  can be recovered on next boot (`--recover` is run by the systemd unit).
* Commands come from the app over a unix socket (newline JSON), see core/linkcnv/ota.py.

Zero third-party deps except optional `pynacl`/`cryptography` for signatures
(falls back to `openssl pkeyutl` if available).
"""
from __future__ import annotations

import asyncio
import base64
import json
import logging
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

log = logging.getLogger("linkcnv.updater")

SOCK = os.environ.get("LINKCNV_UPDATER_SOCK", "/run/linkcnv/updater.sock")
COMPOSE_DIR = Path(os.environ.get("LINKCNV_COMPOSE_DIR", "/opt/linkcnv"))
VERSION_ENV = Path(os.environ.get("LINKCNV_VERSION_ENV", "/etc/linkcnv/version.env"))
STATE_FILE = Path(os.environ.get("LINKCNV_OTA_STATE", "/var/lib/linkcnv/ota.json"))
PUBKEY = Path(os.environ.get("LINKCNV_OTA_PUBKEY", "/etc/linkcnv/ota_pub.key"))
MANIFEST_URL = os.environ.get("LINKCNV_MANIFEST_URL", "")
CHANNEL = os.environ.get("LINKCNV_CHANNEL", "stable")
REQUIRE_SIG = os.environ.get("LINKCNV_REQUIRE_SIG", "1") == "1"
HEALTH_URL = os.environ.get("LINKCNV_HEALTH_URL", "http://127.0.0.1:8080/api/health")
HEALTH_TIMEOUT = int(os.environ.get("LINKCNV_HEALTH_TIMEOUT", "90"))
AUTO_CHECK_S = int(os.environ.get("LINKCNV_AUTO_CHECK_S", "3600"))


# ---------------------------------------------------------------- helpers
def read_env(path: Path) -> dict:
    out = {}
    if path.exists():
        for line in path.read_text().splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                out[k.strip()] = v.strip()
    return out


def write_env(path: Path, env: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text("".join(f"{k}={v}\n" for k, v in env.items()))
    os.replace(tmp, path)


def load_state() -> dict:
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text())
        except Exception:  # noqa: BLE001
            pass
    return {}


def save_state(st: dict) -> None:
    STATE_FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(st, indent=1))
    os.replace(tmp, STATE_FILE)


def sh(*args: str, timeout: int = 600) -> str:
    log.info("$ %s", " ".join(args))
    r = subprocess.run(args, cwd=COMPOSE_DIR, capture_output=True, text=True, timeout=timeout)
    if r.returncode != 0:
        raise RuntimeError(f"{args[0]} failed: {r.stderr.strip()[-400:]}")
    return r.stdout


def compose_up() -> None:
    # the tag lives in version.env, which docker compose only reads when told to: without
    # --env-file it silently falls back to the default image in docker-compose.yml
    sh("docker", "compose", "--env-file", str(VERSION_ENV), "up", "-d", "--no-deps", "core")


def verify_sig(data: bytes, sig_b64: str) -> bool:
    if not PUBKEY.exists():
        return False
    pub = base64.b64decode(PUBKEY.read_text().strip())
    sig = base64.b64decode(sig_b64.strip())
    try:
        from nacl.signing import VerifyKey  # type: ignore
        VerifyKey(pub).verify(data, sig)
        return True
    except ImportError:
        pass
    except Exception:  # noqa: BLE001
        return False
    try:
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey  # type: ignore
        Ed25519PublicKey.from_public_bytes(pub).verify(sig, data)
        return True
    except ImportError:
        pass
    except Exception:  # noqa: BLE001
        return False
    log.error("no ed25519 library available (pip install pynacl)")
    return False


def fetch(url: str, timeout: int = 20) -> bytes:
    with urllib.request.urlopen(url, timeout=timeout) as r:  # noqa: S310
        return r.read()


def health_ok() -> bool:
    try:
        d = json.loads(fetch(HEALTH_URL, timeout=3))
        return bool(d.get("ok"))
    except Exception:  # noqa: BLE001
        return False


def current_version() -> str:
    try:
        return json.loads(fetch(HEALTH_URL, timeout=3)).get("version", "?")
    except Exception:  # noqa: BLE001
        return read_env(VERSION_ENV).get("LINKCNV_TAG", "?")


# ---------------------------------------------------------------- updater
class Updater:
    def __init__(self):
        self.state = load_state()
        self.busy = False
        self.progress = ""
        self.manifest: dict | None = self.state.get("manifest")
        if not self.state.get("history"):
            env = read_env(VERSION_ENV)
            if env.get("LINKCNV_TAG"):
                self._log(env.get("LINKCNV_IMAGE", ""), env["LINKCNV_TAG"], "ok", "install")

    def _log(self, image: str, tag: str, result: str, action: str, notes: str = "") -> None:
        """Program history shown in the UI; also the list of versions one may switch to."""
        h = self.state.setdefault("history", [])
        h.append({"ts": time.time(), "image": image, "tag": tag, "result": result, "action": action,
                  "notes": notes})
        self.state["history"] = h[-50:]
        save_state(self.state)

    def known(self) -> dict[str, str]:
        """tag -> image of every version that has run healthily on this device."""
        return {h["tag"]: h["image"] for h in self.state.get("history", []) if h["result"] == "ok"}

    def status(self) -> dict:
        env = read_env(VERSION_ENV)
        return {
            "current": current_version(),
            "current_tag": env.get("LINKCNV_TAG"),
            "previous": env.get("LINKCNV_PREV_TAG") or None,
            "available": (self.manifest or {}).get("version"),
            "notes": (self.manifest or {}).get("notes"),
            "channel": CHANNEL,
            "last_check": self.state.get("last_check"),
            "last_result": self.state.get("last_result"),
            "busy": self.busy,
            "progress": self.progress,
            "manifest_url": MANIFEST_URL or None,
            "history": self.state.get("history", [])[::-1],
        }

    def check(self) -> dict:
        if not MANIFEST_URL:
            self.state["last_result"] = "no manifest url configured"
            save_state(self.state)
            return self.status()
        url = MANIFEST_URL.replace("{channel}", CHANNEL)
        raw = fetch(url)
        if REQUIRE_SIG:
            sig = fetch(url + ".sig").decode()
            if not verify_sig(raw, sig):
                self.state["last_result"] = "signature verification FAILED"
                save_state(self.state)
                raise RuntimeError("manifest signature invalid")
        self.manifest = json.loads(raw)
        self.state.update(manifest=self.manifest, last_check=time.time(), last_result="ok")
        save_state(self.state)
        return self.status()

    async def apply(self) -> dict:
        if self.busy:
            raise RuntimeError("update already in progress")
        if not self.manifest:
            self.check()
        m = self.manifest or {}
        tag, image = m.get("tag"), m.get("image")
        if not tag or not image:
            raise RuntimeError("manifest has no tag/image")
        asyncio.get_running_loop().run_in_executor(None, self._apply_blocking, image, tag)
        return {"ok": True, "started": True, "target": tag}

    async def switch(self, tag: str) -> dict:
        """Go to an earlier (or later) version from the history - never to an arbitrary image."""
        if self.busy:
            raise RuntimeError("update already in progress")
        image = self.known().get(tag)
        if not image:
            raise RuntimeError(f"version {tag} never ran on this device")
        if tag == read_env(VERSION_ENV).get("LINKCNV_TAG"):
            raise RuntimeError(f"version {tag} is already running")
        asyncio.get_running_loop().run_in_executor(None, self._apply_blocking, image, tag, "switch")
        return {"ok": True, "started": True, "target": tag}

    def _apply_blocking(self, image: str, tag: str, action: str = "update") -> None:
        self.busy = True
        env = read_env(VERSION_ENV)
        prev = env.get("LINKCNV_TAG", "")
        try:
            self.progress = f"pulling {image}:{tag}"
            try:
                sh("docker", "pull", f"{image}:{tag}", timeout=1800)
            except RuntimeError:
                if action != "switch":
                    raise
                sh("docker", "image", "inspect", f"{image}:{tag}")   # offline: the local copy will do
            self.progress = "switching"
            env.update(LINKCNV_PREV_IMAGE=env.get("LINKCNV_IMAGE", image), LINKCNV_IMAGE=image,
                       LINKCNV_TAG=tag, LINKCNV_PREV_TAG=prev)
            self.state.update(pending={"from": prev, "to": tag, "ts": time.time()})
            save_state(self.state)
            write_env(VERSION_ENV, env)
            compose_up()
            self.progress = "health check"
            if self._wait_health():
                self.state.update(pending=None, last_result=f"updated {prev} -> {tag}")
                self.progress = "done"
                notes = (self.manifest or {}).get("notes", "") if action == "update" else ""
                self._log(image, tag, "ok", action, notes)
                sh("docker", "image", "prune", "-f")
            else:
                self.progress = "health check failed - rolling back"
                self._log(image, tag, "failed", action)
                self._rollback_to(prev)
                self.state.update(pending=None, last_result=f"update to {tag} failed, rolled back to {prev}")
        except Exception as e:  # noqa: BLE001
            log.exception("update failed")
            self.progress = f"failed: {e}"
            self.state.update(pending=None, last_result=f"error: {e}")
            if read_env(VERSION_ENV).get("LINKCNV_TAG") != prev and prev:
                self._rollback_to(prev)
        finally:
            save_state(self.state)
            self.busy = False

    def _wait_health(self) -> bool:
        t_end = time.time() + HEALTH_TIMEOUT
        ok_streak = 0
        while time.time() < t_end:
            if health_ok():
                ok_streak += 1
                if ok_streak >= 3:
                    return True
            else:
                ok_streak = 0
            time.sleep(2)
        return False

    def _rollback_to(self, tag: str) -> None:
        if not tag:
            raise RuntimeError("no previous version")
        env = read_env(VERSION_ENV)
        cur = env.get("LINKCNV_TAG", "")
        env.update(LINKCNV_TAG=tag, LINKCNV_PREV_TAG=cur)
        if env.get("LINKCNV_PREV_IMAGE"):          # the image name may differ between versions
            env["LINKCNV_IMAGE"], env["LINKCNV_PREV_IMAGE"] = env["LINKCNV_PREV_IMAGE"], env["LINKCNV_IMAGE"]
        write_env(VERSION_ENV, env)
        compose_up()

    def rollback(self) -> dict:
        if self.busy:
            raise RuntimeError("busy")
        prev = read_env(VERSION_ENV).get("LINKCNV_PREV_TAG")
        if not prev:
            raise RuntimeError("no previous version to roll back to")
        self._rollback_to(prev)
        self.state["last_result"] = f"manual rollback to {prev}"
        self._log(read_env(VERSION_ENV).get("LINKCNV_IMAGE", ""), prev, "ok", "rollback")
        save_state(self.state)
        return {"ok": True, "current_tag": prev}

    def recover(self) -> None:
        """Called at boot: if an update was interrupted, make sure we're healthy or roll back."""
        pend = self.state.get("pending")
        if not pend:
            return
        log.warning("interrupted update detected: %s", pend)
        time.sleep(15)
        if not self._wait_health():
            self._rollback_to(pend["from"])
            self.state["last_result"] = f"recovered: rolled back to {pend['from']}"
        else:
            self.state["last_result"] = f"recovered: {pend['to']} healthy"
        self.state["pending"] = None
        save_state(self.state)


# ---------------------------------------------------------------- server
async def serve(u: Updater) -> None:
    Path(SOCK).parent.mkdir(parents=True, exist_ok=True)
    if Path(SOCK).exists():
        Path(SOCK).unlink()

    async def handle(r: asyncio.StreamReader, w: asyncio.StreamWriter):
        try:
            line = await asyncio.wait_for(r.readline(), timeout=5)
            req = json.loads(line or b"{}")
            op = req.get("op")
            try:
                if op == "status":
                    res = u.status()
                elif op == "check":
                    res = await asyncio.get_running_loop().run_in_executor(None, u.check)
                elif op == "apply":
                    res = await u.apply()
                elif op == "switch":
                    res = await u.switch(str(req.get("tag", "")))
                elif op == "rollback":
                    res = await asyncio.get_running_loop().run_in_executor(None, u.rollback)
                else:
                    res = {"error": f"unknown op {op}"}
            except Exception as e:  # noqa: BLE001
                res = {"error": str(e), **u.status()}
            w.write((json.dumps(res) + "\n").encode())
            await w.drain()
        finally:
            w.close()

    server = await asyncio.start_unix_server(handle, path=SOCK)
    os.chmod(SOCK, 0o666)
    log.info("updater listening on %s (channel=%s)", SOCK, CHANNEL)

    async def periodic():
        while True:
            await asyncio.sleep(AUTO_CHECK_S)
            try:
                await asyncio.get_running_loop().run_in_executor(None, u.check)
            except Exception as e:  # noqa: BLE001
                log.warning("auto check failed: %s", e)

    async with server:
        await asyncio.gather(server.serve_forever(), periodic())


def main() -> None:
    logging.basicConfig(level="INFO", format="%(asctime)s %(levelname)s %(message)s")
    u = Updater()
    if "--recover" in sys.argv:
        u.recover()
        return
    if "--check" in sys.argv:
        print(json.dumps(u.check(), indent=1))
        return
    asyncio.run(serve(u))


if __name__ == "__main__":
    main()
