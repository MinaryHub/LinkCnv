"""Try the packaged program for real:  python smoke.py <LinkCnv or LinkCnv.exe> [--window]

Default: server only - pages, templates, easy setup, a run in the simulator, OPC UA, RS485 and CAN parts.
--window: opens the real window, closes it, and expects the program to stop by itself."""
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

exe, window = str(Path(sys.argv[1]).resolve()), "--window" in sys.argv
PORT = 8093
BASE = f"http://127.0.0.1:{PORT}"
data = Path(tempfile.mkdtemp(prefix="linkcnv-smoke-"))
log = data / "linkcnv.log"


def http(path, body=None, method=None, raw=False):
    req = urllib.request.Request(BASE + path, method=method or ("POST" if body is not None else "GET"),
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={"content-type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            b = r.read()
            return b.decode() if raw else json.loads(b)
    except urllib.error.HTTPError as e:
        raise SystemExit(f"FAIL {path}: {e.code} {e.read().decode()[:400]}") from e


def until(what, fn, timeout=40.0):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if fn():
                print("ok  ", what, flush=True)
                return
        except (OSError, KeyError):
            pass
        time.sleep(0.25)
    raise SystemExit(f"FAIL {what}")


def check(what, ok):
    if not ok:
        raise SystemExit(f"FAIL {what}")
    print("ok  ", what, flush=True)


def status():
    return http("/api/status")


out = open(data / "out.txt", "w")
t0 = time.time()
p = subprocess.Popen([exe, "--port", str(PORT)] + ([] if window else ["--no-window"]), stdout=out, stderr=out,
                     env={**os.environ, "LINKCNV_DATA": str(data)})
try:
    until("starts", lambda: http("/api/health")["ok"])
    print(f"     after {time.time() - t0:.1f} s, version {http('/api/health')['version']}")
    if window:
        until("its own window shows the screen", lambda: http("/api/health")["screens"] >= 1, 60)
        time.sleep(float(os.environ.get("SMOKE_LOOK_S", "16")))         # longer than CLOSED_S in desktop.py
        check("still running while its window is open", p.poll() is None)
        if hook := os.environ.get("SMOKE_HOOK"):
            subprocess.run(hook, shell=True, check=False)
        marker = str(data / "window")
        if sys.platform == "win32":
            ps = ("Get-CimInstance Win32_Process -Filter \"Name='msedge.exe' or Name='chrome.exe'\" | "
                  f"Where-Object {{ $_.CommandLine -like '*{data.name}*' }} | "
                  "ForEach-Object { $_.ProcessId; Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }")
            r = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True)
            check("a window was open", r.stdout.strip())
        else:
            check("a window was open", subprocess.run(["pkill", "-f", marker]).returncode == 0)
        until("stops by itself after the window is closed", lambda: p.poll() is not None, 30)
        check("clean exit", p.returncode == 0)
        sys.exit()

    html = http("/", raw=True)
    check("screen", 'id="root"' in html)
    js = html.split('src="/assets/')[1].split('"')[0]
    check("screen code", len(http("/assets/" + js, raw=True)) > 100_000)
    check("templates", len(http("/api/config/profiles")) >= 8)
    pre = http("/api/config/presets")
    check(f"serial ports {pre['serial_ports']}", isinstance(pre["serial_ports"], list))
    check("PC update info", http("/api/ota/status").get("desktop") is True)

    http("/api/control/start", {})
    http("/api/sim", {"op": "auto_feed", "interval_ms": 900, "size": "small"})
    until("carries items in the simulator", lambda: status()["counts"]["out"] >= 1)
    http("/api/control/stop", {})
    until("stops", lambda: status()["state"] == "idle")

    prof = http("/api/config/profile")
    prof["northbound"]["opcua"] = {"enabled": True, "port": 4893}
    http("/api/config/profile", prof, "PUT")
    until("OPC UA server", lambda: status()["opcua"]["port"] == 4893, 30)

    # parts for real hardware are inside: the only thing missing here is the hardware itself
    for name, drv in (("RS485", {"name": "x", "kind": "modbus_rtu", "params": {"port": "NOPORT9"}}),
                      ("CAN", {"name": "x", "kind": "canopen", "params": {"channel": "nocan", "bustype": "virtual"}})):
        q = json.loads(json.dumps(prof))
        q["drivers"].append(drv)
        http("/api/config/profile", q, "PUT")
        time.sleep(1)
        text = json.dumps(status()) + (log.read_text("utf-8") if log.exists() else "") + (data / "out.txt").read_text()
        check(f"{name} part included", "not installed" not in text and "requires pyserial" not in text)
finally:
    if p.poll() is None:
        p.terminate()
        p.wait(20)
    out.close()
    if sys.exc_info()[0] not in (None,) and getattr(sys.exc_info()[1], "code", 1):
        for f in (data / "out.txt", log):
            if f.exists():
                print(f"---- {f.name}\n{f.read_text('utf-8', 'replace')[-4000:]}")
print("ALL OK")
