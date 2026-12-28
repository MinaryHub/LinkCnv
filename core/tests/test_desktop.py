"""PC program: port choice, life time, RS485 dependency, no unix sockets on Windows."""
import asyncio
import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from linkcnv import desktop
from linkcnv.ota import OtaClient


class _Other(BaseHTTPRequestHandler):
    body = b"hello"

    def do_GET(self):
        self.send_response(200); self.end_headers(); self.wfile.write(self.body)

    def log_message(self, *a): ...


def _http(body: bytes) -> HTTPServer:
    s = HTTPServer(("127.0.0.1", 0), type("H", (_Other,), {"body": body}))
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s


def test_port_skips_other_programs_and_finds_a_running_linkcnv():
    other, ours = _http(b"hello"), _http(json.dumps({"ok": True, "loop_age_ms": 3}).encode())
    try:
        free = desktop.find_port(range(18200, 18240))
        assert free[1] is False
        assert desktop.find_port([other.server_port, free[0]]) == free
        assert desktop.find_port([other.server_port, ours.server_port]) == (ours.server_port, True)
        with pytest.raises(RuntimeError):
            desktop.find_port([other.server_port])
    finally:
        other.shutdown(); ours.shutdown()


async def _life(states, **kw):
    it = iter(states)
    last = 0

    def screens():
        nonlocal last
        last = next(it, last)
        return last
    await asyncio.wait_for(desktop.wait_closed(screens, tick=0.01, **kw), 2)
    return len(list(it))


async def test_closes_after_the_last_screen_but_not_on_a_reload():
    # open, reload (3 ticks without a screen), open again, closed for good
    left = await _life([0, 0, 1, 1, 0, 0, 0, 1, 1] + [0] * 50, first_s=1, closed_s=0.1)
    assert 30 <= left <= 45
    assert await _life([0] * 50, first_s=0.1, closed_s=0.05) > 0         # never opened


async def test_updater_status_without_unix_sockets(monkeypatch):
    monkeypatch.delattr(asyncio, "open_unix_connection", raising=False)     # Windows
    monkeypatch.setenv("LINKCNV_DESKTOP", "1")
    st = await OtaClient("/nowhere").status()
    assert st["available_updater"] is False and st["desktop"] is True


@pytest.mark.skipif(sys.platform == "win32", reason="needs a pseudo terminal")
async def test_rs485_drive_over_a_serial_line():
    """Modbus RTU over a real (pseudo) serial line: fails when pyserial is not installed."""
    import tty

    from pymodbus.datastore import ModbusSequentialDataBlock, ModbusServerContext, ModbusSlaveContext
    from pymodbus.framer import FramerType
    from pymodbus.server import ModbusSerialServer

    from linkcnv.config.schema import MotorCfg
    from linkcnv.hal.modbus import ModbusRtuDriver

    pairs = [os.openpty(), os.openpty()]
    for m, s in pairs:
        tty.setraw(m); tty.setraw(s); os.set_blocking(m, False)
    loop = asyncio.get_running_loop()
    (ma, sa), (mb, sb) = pairs
    loop.add_reader(ma, lambda: os.write(mb, os.read(ma, 256)))
    loop.add_reader(mb, lambda: os.write(ma, os.read(mb, 256)))
    regs = ModbusSequentialDataBlock(0, [0] * 32)
    server = ModbusSerialServer(ModbusServerContext(slaves=ModbusSlaveContext(hr=regs, di=regs, co=regs, ir=regs),
                                                    single=True),
                                framer=FramerType.RTU, port=os.ttyname(sb), baudrate=19200)
    task = asyncio.create_task(server.serve_forever())
    drv = ModbusRtuDriver("drive", {"port": os.ttyname(sa), "baudrate": 19200, "timeout": 1})
    motor = MotorCfg(name="m", driver="drive", type="inverter", addr=1, regs={"cmd": 5, "freq": 6},
                     cmd_words={"fwd": 1, "rev": 2, "stop": 0}, freq_scale=100, max_hz=60)
    try:
        await asyncio.sleep(0.1)
        await drv.open()
        await drv.motor_run(motor, "fwd", 50)
        assert regs.values[6:8] == [1, 3000]                # addresses 5, 6 (the block counts from 1)
        await drv.motor_stop(motor)
        assert regs.values[6] == 0
    finally:
        await drv.close()
        await server.shutdown()
        task.cancel()
        for m, s in pairs:
            loop.remove_reader(m); os.close(m); os.close(s)
