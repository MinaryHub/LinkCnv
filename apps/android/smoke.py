"""Try the APK on a running emulator against a real LinkCnv on this machine:  python smoke.py app.apk [shots folder]

Finds the conveyor on the network, opens it, starts it from the page, and checks that a held button in manual mode
stops the motor when the app goes to the background."""
import asyncio
import json
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

import websockets

APK, SHOTS = sys.argv[1], Path(sys.argv[2] if len(sys.argv) > 2 else "shots")
PKG = "studio.minary.linkcnv"
SHOTS.mkdir(parents=True, exist_ok=True)


def adb(*a, binary=False):
    r = subprocess.run(["adb", *a], capture_output=True, timeout=90)
    return r.stdout if binary else (r.stdout + r.stderr).decode("utf-8", "replace")


def host(path, body=None):
    req = urllib.request.Request("http://127.0.0.1:8080/api" + path, headers={"content-type": "application/json"},
                                 data=None if body is None else json.dumps(body).encode())
    with urllib.request.urlopen(req, timeout=5) as r:
        return json.load(r)


def shot(name):
    (SHOTS / f"{name}.png").write_bytes(adb("exec-out", "screencap", "-p", binary=True))


def failed():
    """What a person would see right now."""
    shot("failed")
    print("     dump:", adb("shell", "uiautomator", "dump", "/sdcard/ui.xml").strip()[:300])
    print("     on screen:", re.findall(r'text="([^"]+)"[^>]*?package="([^"]+)"', adb("exec-out", "cat", "/sdcard/ui.xml")))
    print("     in front:", adb("shell", "dumpsys window | grep -E 'mCurrentFocus|mFocusedApp'").strip())


def until(what, fn, timeout=60.0, every=0.5):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if v := fn():
                print("ok  ", what, flush=True)
                return v
        except (OSError, subprocess.TimeoutExpired):
            pass
        time.sleep(every)
    failed()
    print(adb("shell", "ip", "-4", "addr"), adb("shell", "ping", "-c", "1", "-W", "2", "-I", "wlan0", "10.0.2.2"))
    print(adb("shell", "dumpsys connectivity | grep -E 'NetworkAgentInfo' | cut -c1-400"))
    print(adb("logcat", "-d", "--pid", adb("shell", "pidof", PKG).strip() or "1")[-5000:])
    raise SystemExit(f"FAIL {what}")


def find(text):
    """Centre of a native control with this text."""
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml")
    xml = adb("exec-out", "cat", "/sdcard/ui.xml")
    # on a slow machine the emulator's own home screen may hang and cover the app with a message
    hung = re.search(r"""text="([^"]*) isn't responding""", xml.replace("&apos;", "'").replace("&#39;", "'"))
    if hung and "LinkCnv" not in hung[1]:
        print("     closing a message about another app:", hung[1], flush=True)
        text = "Wait"
    for node in re.findall(r"<node [^>]*>", xml):
        if re.search(rf'text="[^"]*{text}', node):
            x1, y1, x2, y2 = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"', node).groups())
            pos = (x1 + x2) // 2, (y1 + y2) // 2
            if not hung:
                return pos
            tap(pos)
            break
    return None


def tap(pos):
    adb("shell", "input", "tap", str(pos[0]), str(pos[1]))


class Page:
    """The page inside the app, over the WebView's debugging port (open on emulator images)."""

    async def __aenter__(self):
        page = until("the app shows a page", self.first_page, 40)
        self.ws = await websockets.connect(page["webSocketDebuggerUrl"], origin=None, max_size=None)
        self.n = 0
        return self

    @staticmethod
    def first_page():
        pid = adb("shell", "pidof", PKG).strip()
        adb("forward", "tcp:9333", f"localabstract:webview_devtools_remote_{pid}")
        with urllib.request.urlopen("http://127.0.0.1:9333/json", timeout=10) as r:     # OSError until it is ready
            return next((p for p in json.load(r) if p["type"] == "page"), None)

    async def __aexit__(self, *a):
        await self.ws.close()

    async def call(self, method, **params):
        self.n += 1
        await self.ws.send(json.dumps({"id": self.n, "method": method, "params": params}))
        while True:
            m = json.loads(await asyncio.wait_for(self.ws.recv(), 20))
            if m.get("id") == self.n:
                return m["result"]

    async def js(self, code):
        r = await self.call("Runtime.evaluate", expression=code, returnByValue=True)
        return r["result"].get("value")

    async def wait(self, what, code, timeout=40):
        for _ in range(timeout * 2):
            if v := await self.js(code):
                print("ok  ", what, flush=True)
                return v
            await asyncio.sleep(0.5)
        failed()
        raise SystemExit(f"FAIL {what}: {await self.js('document.body.innerText.slice(0,600)')}")


def button(text):
    return f"[...document.querySelectorAll('button')].find(b=>b.innerText.trim().startsWith('{text}')&&!b.disabled)"


def motor():
    return host("/status")["motors"][0]["running"]


async def in_page():
    async with Page() as p:
        await p.wait("the conveyor screen is shown", f"!!{button('시작')}")
        await asyncio.sleep(2)
        shot("2-run-screen")
        print("     web component", await p.js("navigator.userAgent.match(/Chrome\\/[0-9]+/)[0]"),
              "| width", await p.js("innerWidth"), "| sideways overflow",
              await p.js("document.documentElement.scrollWidth-innerWidth"))
        assert await p.js("!!window.LinkCnvApp&&!!LinkCnvApp.saveFile"), "app bridge missing"
        await p.js(f"{button('시작')}.click()")
        until("started from the phone", lambda: host("/status")["state"] == "running", 10)
        await asyncio.sleep(2)
        shot("3-running")
        await p.js(f"{button('정지')}.click()")
        until("stopped from the phone", lambda: host("/status")["state"] == "idle", 10)

        host("/control/manual", {})
        await p.js("history.pushState({}, '', '/manual'); dispatchEvent(new PopStateEvent('popstate'))")
        await p.wait("manual screen", f"!!{button('앞으로')}")
        x, y = await p.js(f"(()=>{{const r={button('앞으로')}.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]}})()")
        await p.call("Input.dispatchTouchEvent", type="touchStart", touchPoints=[{"x": x, "y": y}])
        until("motor turns while the button is held", motor, 5, 0.1)
        await asyncio.sleep(1.5)
        assert motor(), "stopped although still held"
        shot("4-manual-held")
        adb("shell", "input", "keyevent", "HOME")
        t = time.time()
        until("motor stops when the app goes to the background", lambda: not motor(), 5, 0.05)
        print(f"     after {time.time() - t:.1f} s")
        host("/control/auto", {})


print(adb("install", "-r", APK).strip().splitlines()[-1])
until("the emulator has Wi-Fi", lambda: "inet 10." in adb("shell", "ip", "-4", "addr", "show", "wlan0"), 90)
adb("shell", "cmd", "locale", "set-app-locales", PKG, "--locales", "ko-KR")
adb("shell", "am", "start", "-W", "-n", f"{PKG}/.MainActivity")
pos = until("app opens", lambda: find("컨베이어 찾기"), 90)
shot("1-connect")
tap(pos)
name = host("/status")["module"]["name"]
pos = until("finds the conveyor on the network", lambda: find(re.escape(name)), 60)
shot("1b-found")
tap(pos)
time.sleep(4)
asyncio.run(in_page())

adb("shell", "am", "force-stop", PKG)
adb("shell", "am", "start", "-W", "-n", f"{PKG}/.MainActivity")
time.sleep(5)


async def again():
    async with Page() as p:
        await p.wait("reconnects by itself the next time", f"!!{button('시작')}")
        await p.js("LinkCnvApp.saveFile('test.json','{}')")
        until("save dialog opens", lambda: "documentsui" in adb("shell", "dumpsys", "activity", "activities"), 20)
asyncio.run(again())
bad = re.findall(rf"(?:ANR in|FATAL EXCEPTION.*\n.*Process:) {PKG}.*", adb("logcat", "-d"))
assert not bad, bad
print("ALL OK")
