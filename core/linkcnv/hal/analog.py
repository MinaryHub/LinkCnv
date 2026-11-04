"""Analog speed reference / feedback: scaling + small chip backends.

Scaling (pure, unit-tested):
    speed % --(signal range, min speed, invert)--> signal (V or mA)
    signal  --(/ device_max)--> fraction 0..1 of the output device's full scale
    fraction --(* raw_max)--> counts for a DAC / Modbus AO register (PWM uses the fraction as duty)
Feedback is the reverse: counts -> fraction -> signal -> engineering value
(Hz / A / rpm), with live-zero wire-break detection for 4-20mA / 2-10V / 1-5V.

Chip backends (blocking I2C/SPI calls, run via asyncio.to_thread by the GPIO driver):
    MCP4725  12-bit I2C DAC (usually 0-VDD; 0-10V/4-20mA needs a conditioning board)
    GP8403   2-ch 12-bit I2C DAC with 0-5V / 0-10V output (e.g. DFRobot DFR0971)
    ADS1115  16-bit I2C ADC (single-shot, PGA ±4.096V) - scale 0-10V down with a divider
    MCP3008  10-bit SPI ADC (via gpiozero)
Register layouts follow the chip datasheets / vendor libraries; verify on your board.
"""
from __future__ import annotations

import time

from ..config.schema import AnalogInCfg, AnalogOutCfg

# signal name -> (low, high, unit)
SIGNALS: dict[str, tuple[float, float, str]] = {
    "0-10V": (0.0, 10.0, "V"), "2-10V": (2.0, 10.0, "V"), "0-5V": (0.0, 5.0, "V"),
    "1-5V": (1.0, 5.0, "V"), "4-20mA": (4.0, 20.0, "mA"), "0-20mA": (0.0, 20.0, "mA"),
}


def _clamp(x: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return max(lo, min(hi, x))


# ------------------------------------------------------------------ output
def speed_to_signal(cfg: AnalogOutCfg, speed_pct: float, running: bool) -> float:
    """Signal level (V/mA) for a speed command. Stopped -> signal low end (zero speed)."""
    lo, hi, _ = SIGNALS[cfg.signal]
    p = _clamp(speed_pct, cfg.min_speed_pct, 100.0) if running and speed_pct > 0 else 0.0
    f = p / 100.0
    if cfg.invert:
        f = 1.0 - f
    return lo + (hi - lo) * f


def signal_to_fraction(signal: float, device_max: float) -> float:
    return _clamp(signal / device_max)


def fraction_to_raw(fraction: float, raw_max: int) -> int:
    return int(round(_clamp(fraction) * raw_max))


# ------------------------------------------------------------------ feedback
def fraction_to_value(cfg: AnalogInCfg, fraction: float) -> tuple[float, bool]:
    """ADC fraction -> (engineering value, wire_break). Wire break = live-zero signal
    well below its low end (e.g. < 2 mA on 4-20mA)."""
    lo, hi, _ = SIGNALS[cfg.signal]
    signal = _clamp(fraction) * cfg.device_max
    wire_break = lo > 0 and signal < lo * 0.5
    t = _clamp((signal - lo) / (hi - lo))
    return cfg.value_min + t * (cfg.value_max - cfg.value_min), wire_break


def value_to_fraction(cfg: AnalogInCfg, value: float) -> float:
    """Inverse of fraction_to_value (used by the simulator)."""
    lo, hi, _ = SIGNALS[cfg.signal]
    span = cfg.value_max - cfg.value_min
    t = _clamp((value - cfg.value_min) / span) if span else 0.0
    return signal_to_fraction(lo + t * (hi - lo), cfg.device_max)


def unit_of(signal: str) -> str:
    return SIGNALS[signal][2]


# ------------------------------------------------------------------ chips (blocking)
_buses: dict[int, object] = {}


def _i2c(bus: int):
    if bus not in _buses:
        from smbus2 import SMBus  # optional: pip install linkcnv[pi]
        _buses[bus] = SMBus(bus)
    return _buses[bus]


def mcp4725_write(bus: int, addr: int, code: int) -> None:
    """Fast-mode write: [0 0 PD1 PD0 D11..D8] [D7..D0]."""
    code = int(_clamp(code, 0, 4095))
    _i2c(bus).write_i2c_block_data(addr, (code >> 8) & 0x0F, [code & 0xFF])


_gp8403_ranged: set[tuple[int, int, bool]] = set()


def gp8403_write(bus: int, addr: int, channel: int, code: int, ten_volt: bool = True) -> None:
    """GP8403: range reg 0x01 (0x11 = 0-10V, 0x00 = 0-5V); data reg 0x02 (ch0) / 0x04 (ch1),
    12-bit value left-aligned (<<4), low byte first."""
    b = _i2c(bus)
    key = (bus, addr, ten_volt)
    if key not in _gp8403_ranged:
        b.write_i2c_block_data(addr, 0x01, [0x11 if ten_volt else 0x00])
        _gp8403_ranged.add(key)
    data = int(_clamp(code, 0, 4095)) << 4
    b.write_i2c_block_data(addr, 0x02 if channel == 0 else 0x04, [data & 0xFF, (data >> 8) & 0xFF])


def ads1115_read(bus: int, addr: int, channel: int) -> float:
    """Single-shot single-ended read, PGA ±4.096V, 128 SPS. Returns fraction of 4.096V."""
    cfg = 0x8000 | ((4 + (channel & 3)) << 12) | (1 << 9) | (1 << 8) | (4 << 5) | 0x3
    b = _i2c(bus)
    b.write_i2c_block_data(addr, 0x01, [(cfg >> 8) & 0xFF, cfg & 0xFF])
    time.sleep(0.009)
    hi, lo = b.read_i2c_block_data(addr, 0x00, 2)
    raw = (hi << 8) | lo
    if raw & 0x8000:
        raw -= 1 << 16
    return _clamp(raw / 32767)
