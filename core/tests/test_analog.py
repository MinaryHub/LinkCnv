"""Analog speed reference (0-10V / 4-20mA ...) and analog feedback."""
import asyncio

import pytest

from linkcnv.config import Profile
from linkcnv.config.presets import MOTOR_TYPES, lint_profile
from linkcnv.config.schema import AnalogInCfg, AnalogOutCfg
from linkcnv.control.controller import Controller
from linkcnv.hal import analog as A
from linkcnv.hal.modbus import ModbusTcpDriver


# ------------------------------------------------------------------ scaling
def test_speed_to_signal_ranges():
    c = AnalogOutCfg(signal="4-20mA", device_max=20)
    assert A.speed_to_signal(c, 50, True) == pytest.approx(12.0)
    assert A.speed_to_signal(c, 50, False) == pytest.approx(4.0)      # stopped = zero speed
    assert A.signal_to_fraction(12.0, 20) == pytest.approx(0.6)
    c2 = AnalogOutCfg(signal="2-10V", min_speed_pct=20)
    assert A.speed_to_signal(c2, 5, True) == pytest.approx(2 + 8 * 0.2)  # clamped to drive min
    assert A.speed_to_signal(c2, 100, True) == pytest.approx(10.0)
    c3 = AnalogOutCfg(signal="0-10V", invert=True)
    assert A.speed_to_signal(c3, 100, True) == pytest.approx(0.0)
    assert A.fraction_to_raw(0.5, 4095) == 2048
    assert A.fraction_to_raw(1.7, 4095) == 4095


def test_feedback_value_and_wire_break():
    fb = AnalogInCfg(signal="4-20mA", device_max=20, value_min=0, value_max=60)
    v, wb = A.fraction_to_value(fb, 12 / 20)
    assert v == pytest.approx(30) and not wb
    v, wb = A.fraction_to_value(fb, 0.5 / 20)              # 0.5 mA on a 4-20 loop
    assert wb and v == pytest.approx(0)
    assert A.value_to_fraction(fb, 45) == pytest.approx(16 / 20)
    fb2 = AnalogInCfg(signal="0-10V", device_max=10)
    assert A.fraction_to_value(fb2, 0.0) == (0.0, False)  # no live zero -> no wire break


# ------------------------------------------------------------------ chip byte layouts
class FakeBus:
    def __init__(self, read=(0, 0)):
        self.writes, self._read = [], list(read)

    def write_i2c_block_data(self, addr, reg, data):
        self.writes.append((addr, reg, list(data)))

    def read_i2c_block_data(self, addr, reg, n):
        return self._read


def test_dac_and_adc_frames(monkeypatch):
    bus = FakeBus(read=(0x40, 0x00))
    monkeypatch.setattr(A, "_i2c", lambda n: bus)
    monkeypatch.setattr(A.time, "sleep", lambda s: None)
    A.mcp4725_write(1, 0x60, 0xABC)
    assert bus.writes[-1] == (0x60, 0x0A, [0xBC])
    A._gp8403_ranged.clear()
    A.gp8403_write(1, 0x5F, 1, 4095, ten_volt=True)
    assert bus.writes[-2] == (0x5F, 0x01, [0x11])           # 0-10V range
    assert bus.writes[-1] == (0x5F, 0x04, [0xF0, 0xFF])     # ch1, 4095<<4 little endian
    frac = A.ads1115_read(1, 0x48, 2)
    addr, reg, cfg = bus.writes[-1]
    assert (addr, reg) == (0x48, 0x01) and cfg[0] == 0xE3  # OS|AIN2|PGA 4.096|single-shot
    assert frac == pytest.approx(0x4000 / 32767)


# ------------------------------------------------------------------ modbus AO/AI
class _RR:
    def __init__(self, regs=None):
        self.registers = regs or [0]

    def isError(self):
        return False


class FakeClient:
    connected = True

    def __init__(self):
        self.calls = []

    async def write_register(self, addr, value, slave):
        self.calls.append(("w", addr, value, slave))
        return _RR()

    async def read_input_registers(self, addr, count, slave):
        self.calls.append(("r", addr, slave))
        return _RR([5000])


async def test_modbus_ao_ai_scaling():
    d = ModbusTcpDriver("rio", {"io_unit": 3})
    d.client = FakeClient()
    await d.write_ao(AnalogOutCfg(device="modbus_ao", channel=10, raw_max=10000), 0.25)
    assert d.client.calls[-1] == ("w", 10, 2500, 3)
    f = await d.read_ai(AnalogInCfg(device="modbus_ai", channel=4, raw_max=10000, unit=7))
    assert f == pytest.approx(0.5) and d.client.calls[-1] == ("r", 4, 7)
    await d.all_off()                                       # AO driven back to 0
    assert d.client.calls[-1] == ("w", 10, 0, 3)


# ------------------------------------------------------------------ controller (sim)
def analog_profile(signal="4-20mA", device_max=20.0) -> Profile:
    return Profile.model_validate({
        "module": {"id": "AN", "type": "belt", "length_mm": 1000},
        "drivers": [{"name": "sim", "kind": "sim", "params": {"mm_per_s": 1000}}],
        "motors": [{"name": "m", "driver": "sim", "type": "analog", "max_hz": 60, "run_do": 10,
                    "dir_do": 11,
                    "analog": {"device": "sim", "channel": 0, "signal": signal, "device_max": device_max},
                    "feedback": [{"quantity": "hz", "device": "sim", "signal": "0-10V",
                                  "device_max": 10, "value_max": 60}]}],
        "sensors": [{"name": "in", "driver": "sim", "di": 1, "role": "entry"},
                    {"name": "out", "driver": "sim", "di": 2, "role": "exit"},
                    {"name": "es", "driver": "sim", "di": 3, "role": "estop", "nc": True}],
        "recipes": {"default": {"speed_pct": 50, "jam_timeout_ms": 20000}},
        "control_period_ms": 5,
    })


async def _wait(cond, timeout=2.0):
    t = 0.0
    while t < timeout:
        if cond():
            return True
        await asyncio.sleep(0.01)
        t += 0.01
    return False


async def test_controller_drives_analog_motor():
    c = Controller(analog_profile())
    await c.start()
    try:
        sim = c.drivers["sim"]
        assert await _wait(lambda: 0 in sim.ao)
        assert sim.ao[0] == pytest.approx(4 / 20)              # idle: 4 mA = zero speed
        await c.send("start")
        assert await _wait(lambda: sim.do.get(10) is True)     # RUN contact
        assert sim.ao[0] == pytest.approx(12 / 20)             # 50 % -> 12 mA
        assert sim.do.get(11) is False                         # forward
        assert await _wait(lambda: abs(c.motors["m"].actual_hz - 30) < 0.1)  # analog feedback
        snap = c.snapshot()
        raw = snap["motors"][0]["raw"]
        assert raw["ao_signal"] == pytest.approx(12.0) and raw["ao_unit"] == "mA"
        await c.send("sim", op="inject", id="X")               # physics still moves the belt
        assert await _wait(lambda: sim.items and sim.items[0]["pos_mm"] > 50)
        await c.send("stop")
        assert await _wait(lambda: sim.do.get(10) is False)
        assert sim.ao[0] == pytest.approx(4 / 20)
    finally:
        await c.stop()
    assert c.drivers["sim"].ao[0] == 0.0                       # all_off on shutdown


async def test_direction_change_drops_run_first():
    c = Controller(analog_profile(signal="0-10V", device_max=10))
    await c.start()
    try:
        await c.send("manual")
        await c.send("jog", direction="fwd", speed_pct=40)
        sim = c.drivers["sim"]
        assert await _wait(lambda: sim.do.get(10) is True)
        log = []
        orig = sim.write_do

        async def rec(ch, v):
            log.append((ch, v))
            await orig(ch, v)
        sim.write_do = rec
        await c.send("jog", direction="rev", speed_pct=40)
        assert await _wait(lambda: sim.do.get(11) is True)
        assert log[:3] == [(10, False), (11, True), (10, True)]
        assert sim.ao[0] == pytest.approx(0.4)
    finally:
        await c.stop()


async def test_feedback_wire_break_alarm():
    p = analog_profile()
    p.motors[0].feedback[0].signal = "4-20mA"
    p.motors[0].feedback[0].device_max = 20
    c = Controller(p)
    sim_read = None
    await c.start()
    try:
        sim = c.drivers["sim"]
        sim_read = sim.read_ai

        async def broken(cfg, motor=None):
            return 0.0                                          # 0 mA
        sim.read_ai = broken
        assert await _wait(lambda: "AI_WIRE_m_hz" in c.alarms.active)
        assert not c.alarms.has_blocking()                      # warning only
        sim.read_ai = sim_read
        assert await _wait(lambda: "AI_WIRE_m_hz" not in c.alarms.active)
    finally:
        await c.stop()


# ------------------------------------------------------------------ lint / presets
def test_analog_lint():
    assert any(m["id"] == "analog" for m in MOTOR_TYPES)
    p = analog_profile()
    assert not [i for i in lint_profile(p) if i["level"] == "error"]
    raw = p.model_dump(mode="json")
    raw["motors"][0]["analog"]["device"] = "pwm"               # pwm needs a gpio driver
    raw["motors"][0]["analog"]["device_max"] = 10              # 20 mA can't come from 10
    raw["motors"][0]["run_do"] = None
    msgs = " ".join(i["msg"] for i in lint_profile(raw) if i["level"] == "error")
    assert "gpio" in msgs and "장치 최대" in msgs and "run_do" in msgs


def test_unknown_analog_driver_rejected():
    raw = analog_profile().model_dump(mode="json")
    raw["motors"][0]["analog"]["driver"] = "nope"
    with pytest.raises(ValueError):
        Profile.model_validate(raw)
