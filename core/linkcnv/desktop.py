"""LinkCnv on a PC (Windows / Linux): the same server as on the Raspberry Pi, in a window of its own.

  LinkCnv                 only this computer can open it
  LinkCnv --share         phones, tablets and other PCs on the network can open it too
  LinkCnv --no-window     server only; keeps running until it is stopped

The program lives as long as somebody is looking: once the last screen is closed it stops the
motors and exits. That is on purpose - no conveyor should keep running from an invisible program.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import shutil
import socket
import subprocess
import sys
import webbrowser
from pathlib import Path
from urllib.request import urlopen

PORTS = range(8080, 8100)
FIRST_SCREEN_S = 90         # nobody opened the screen: give up
CLOSED_S = 12               # all screens gone this long (a reload or a short sleep is fine)
WIN = sys.platform == "win32"


def setup_env() -> Path:
    """Has to run before linkcnv.main is imported. -> data folder"""
    bundle = getattr(sys, "_MEIPASS", None)             # set inside the packaged program
    if bundle:
        os.environ.setdefault("LINKCNV_UI_DIR", str(Path(bundle, "ui")))
        os.environ.setdefault("LINKCNV_PROFILES", str(Path(bundle, "profiles")))
    if WIN:
        base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        os.environ.setdefault("LINKCNV_DATA", str(Path(base, "LinkCnv")))
    os.environ.setdefault("LINKCNV_DESKTOP", "1")
    data = Path(os.environ.get("LINKCNV_DATA", Path.home() / ".linkcnv"))
    data.mkdir(parents=True, exist_ok=True)
    return data


def find_port(ports=PORTS) -> tuple[int, bool]:
    """-> (port, LinkCnv is already running there)"""
    for port in ports:
        with socket.socket() as s:
            s.settimeout(0.5)
            if s.connect_ex(("127.0.0.1", port)) != 0:
                return port, False
        try:
            with urlopen(f"http://127.0.0.1:{port}/api/health", timeout=2) as r:  # noqa: S310
                if "loop_age_ms" in json.load(r):
                    return port, True
        except (OSError, ValueError):
            pass                                        # some other program
    raise RuntimeError(f"ports {ports[0]}-{ports[-1]} are all in use")


def find_browser() -> str | None:
    """A Chromium-type browser: it can show a page as a plain app window."""
    if os.environ.get("LINKCNV_BROWSER"):
        return os.environ["LINKCNV_BROWSER"]
    if WIN:
        roots = [os.environ.get(k) for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
        for exe in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"):
            for root in filter(None, roots):
                if Path(root, exe).is_file():
                    return str(Path(root, exe))
        return None
    names = ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge",
             "microsoft-edge-stable", "brave-browser")
    return next(filter(None, map(shutil.which, names)), None)


def open_window(url: str, data: Path) -> None:
    exe = find_browser()
    if exe:
        # own browser profile = own window and own taskbar entry. A snap may only write to its own folder.
        snap = "/snap/" in os.path.realpath(exe) or os.path.realpath(exe).endswith("/snap")
        prof = Path.home() / "snap/chromium/common/linkcnv" if snap else data / "window"
        try:
            subprocess.Popen([exe, f"--app={url}", f"--user-data-dir={prof}", "--no-first-run",  # noqa: S603
                              "--no-default-browser-check", "--window-size=1280,860", "--class=LinkCnv"],
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                             env=_clean_env())
            return
        except OSError:
            pass
    webbrowser.open(url)


def _clean_env() -> dict[str, str]:
    """The packaged program points the library path at its own files; other programs must not get that."""
    env = dict(os.environ)
    if not WIN and getattr(sys, "_MEIPASS", None):
        old = env.pop("LD_LIBRARY_PATH_ORIG", None)
        env.pop("LD_LIBRARY_PATH", None)
        if old:
            env["LD_LIBRARY_PATH"] = old
    return env


async def wait_closed(screens, first_s: float = FIRST_SCREEN_S, closed_s: float = CLOSED_S,
                      tick: float = 0.5) -> None:
    """Returns when the last screen has been closed. `screens()` -> number of open screens."""
    seen, idle = False, 0.0
    while idle < (closed_s if seen else first_s):
        await asyncio.sleep(tick)
        if screens():
            seen, idle = True, 0.0
        else:
            idle += tick


async def serve(host: str, port: int, data: Path, window: bool) -> None:
    import uvicorn

    from .api.deps import ctx
    from .main import app

    server = uvicorn.Server(uvicorn.Config(app, host=host, port=port, log_level="info", access_log=False,
                                           use_colors=False, timeout_graceful_shutdown=2))
    task = asyncio.create_task(server.serve())
    while not server.started:
        if task.done():
            return await task
        await asyncio.sleep(0.05)
    if window:
        open_window(f"http://127.0.0.1:{port}/", data)
        closed = asyncio.create_task(wait_closed(lambda: len(ctx().bus.clients)))
        await asyncio.wait({task, closed}, return_when=asyncio.FIRST_COMPLETED)
        closed.cancel()
        server.should_exit = True
    await task


def _logfile(data: Path) -> None:
    """The Windows program has no console: print and logging go to a file."""
    if sys.stdout is not None and sys.stderr is not None:
        return
    f = data / "linkcnv.log"
    if f.exists() and f.stat().st_size > 2_000_000:
        f.replace(f.with_suffix(".old.log"))
    sys.stdout = sys.stderr = open(f, "a", encoding="utf-8", buffering=1)  # noqa: SIM115


def _mutex() -> object | None:
    """Lets the installer see that LinkCnv is running (it asks to close it first)."""
    if not WIN:
        return None
    import ctypes
    return ctypes.windll.kernel32.CreateMutexW(None, False, "LinkCnvDesktop")


def main(argv: list[str] | None = None) -> None:
    from . import __version__

    ap = argparse.ArgumentParser("LinkCnv")
    ap.add_argument("--share", action="store_true", help="let other devices on the network open it")
    ap.add_argument("--no-window", action="store_true", help="server only")
    ap.add_argument("--port", type=int, help="default: the first free one from 8080")
    ap.add_argument("--version", action="version", version=__version__)
    data = setup_env()
    _logfile(data)
    a = ap.parse_args(argv)
    try:
        port, running = find_port([a.port] if a.port else PORTS)
        if running:
            if not a.no_window:
                open_window(f"http://127.0.0.1:{port}/", data)
            return
        _keep = _mutex()  # noqa: F841 - held until the program ends
        asyncio.run(serve("0.0.0.0" if a.share else "127.0.0.1", port, data, not a.no_window))  # noqa: S104
    except KeyboardInterrupt:
        pass
    except Exception as e:
        if WIN:
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, f"{e}\n\n{data / 'linkcnv.log'}", "LinkCnv", 0x10)
        raise


if __name__ == "__main__":
    main()
