"""Raspberry Pi GPIO driver (relay/DI HAT). Uses gpiozero with lgpio backend.

Motor via GPIO: run relay (+ optional direction relay) and optional PWM speed
reference (e.g. to an inverter's 0-10V via PWM->analog board).
Falls back to a mock pin factory when not on a Pi (import error).
"""
from __future__ import annotations

import asyncio

from ..config.schema import AnalogInCfg, AnalogOutCfg, MotorCfg
from . import analog as A
from .base import Driver, HalError, MotorStatus

try:  # pragma: no cover - hardware only
    from gpiozero import MCP3008, DigitalInputDevice, DigitalOutputDevice, PWMOutputDevice
    _HAVE_GPIO = True
except Exception:  # noqa: BLE001
    _HAVE_GPIO = False


class GpioDriver(Driver):
    kind = "gpio"

    def __init__(self, name: str, params: dict):
        super().__init__(name, params)
        self._in: dict[int, object] = {}
        self._out: dict[int, object] = {}
        self._pwm: dict[int, object] = {}
        self._motors: dict[str, MotorStatus] = {}
        self._adc: dict[tuple[int, int], object] = {}
        self._ao: dict[tuple, AnalogOutCfg] = {}     # outputs written, zeroed by all_off()
        self.pull_up = bool(params.get("pull_up", True))
        self.active_high = bool(params.get("active_high", True))
        self.pwm_hz = int(params.get("pwm_hz", 1000))

    async def open(self) -> None:
        if not _HAVE_GPIO:
            raise HalError("gpiozero not available - install linkcnv[pi] on the Pi")
        await super().open()

    async def close(self) -> None:
        await self.all_off()
        for d in (list(self._in.values()) + list(self._out.values()) + list(self._pwm.values())
                  + list(self._adc.values())):
            try:
                d.close()  # type: ignore[attr-defined]
            except Exception:  # noqa: BLE001
                pass
        await super().close()

    def _input(self, ch: int):
        if ch not in self._in:
            self._in[ch] = DigitalInputDevice(ch, pull_up=self.pull_up)
        return self._in[ch]

    def _output(self, ch: int):
        if ch not in self._out:
            self._out[ch] = DigitalOutputDevice(ch, active_high=self.active_high, initial_value=False)
        return self._out[ch]

    def _pwmout(self, ch: int):
        if ch not in self._pwm:
            self._pwm[ch] = PWMOutputDevice(ch, frequency=self.pwm_hz, initial_value=0)
        return self._pwm[ch]

    async def read_di(self, ch: int) -> bool:
        return bool(self._input(ch).value)

    async def write_do(self, ch: int, value: bool) -> None:
        self._output(ch).value = 1 if value else 0

    async def motor_setup(self, m: MotorCfg) -> None:
        self._motors[m.name] = MotorStatus()
        if m.run_do is not None:
            self._output(m.run_do)
        if m.dir_do is not None:
            self._output(m.dir_do)
        if m.pwm_ch is not None:
            self._pwmout(m.pwm_ch)

    async def motor_run(self, m: MotorCfg, direction: str, speed_pct: float) -> None:
        if m.run_do is None:
            raise HalError(f"motor {m.name}: run_do not configured")
        if m.dir_do is not None:
            self._output(m.dir_do).value = 1 if direction == "rev" else 0
            await asyncio.sleep(0.02)  # let contactor settle before run
        if m.pwm_ch is not None:
            self._pwmout(m.pwm_ch).value = max(0.0, min(1.0, speed_pct / 100))
        self._output(m.run_do).value = 1 if speed_pct > 0 else 0
        st = self._motors.setdefault(m.name, MotorStatus())
        st.running, st.direction, st.speed_pct = speed_pct > 0, direction, speed_pct

    async def motor_stop(self, m: MotorCfg) -> None:
        if m.run_do is not None:
            self._output(m.run_do).value = 0
        if m.pwm_ch is not None:
            self._pwmout(m.pwm_ch).value = 0
        st = self._motors.setdefault(m.name, MotorStatus())
        st.running, st.speed_pct = False, 0

    async def motor_status(self, m: MotorCfg) -> MotorStatus:
        return self._motors.setdefault(m.name, MotorStatus())

    # ---- analog --------------------------------------------------------
    async def write_ao(self, cfg: AnalogOutCfg, fraction: float) -> None:
        self._ao[(cfg.device, cfg.channel, cfg.i2c_bus, cfg.i2c_addr)] = cfg
        try:
            if cfg.device == "pwm":
                self._pwmout(cfg.channel).value = max(0.0, min(1.0, fraction))
            elif cfg.device == "mcp4725":
                await asyncio.to_thread(A.mcp4725_write, cfg.i2c_bus, cfg.i2c_addr,
                                        A.fraction_to_raw(fraction, 4095))
            elif cfg.device == "gp8403":
                await asyncio.to_thread(A.gp8403_write, cfg.i2c_bus, cfg.i2c_addr, cfg.channel,
                                        A.fraction_to_raw(fraction, 4095), cfg.device_max > 5)
            else:
                await super().write_ao(cfg, fraction)
        except HalError:
            raise
        except Exception as e:  # noqa: BLE001 - I2C/OS errors -> HAL fault handling
            raise HalError(f"{self.name}: analog out {cfg.device}: {e}") from e

    async def read_ai(self, cfg: AnalogInCfg, motor: MotorCfg | None = None) -> float:
        try:
            if cfg.device == "mcp3008":
                key = (cfg.channel, cfg.unit or 0)
                if key not in self._adc:
                    self._adc[key] = MCP3008(channel=cfg.channel, device=cfg.unit or 0)
                return float(self._adc[key].value)  # type: ignore[attr-defined]
            if cfg.device == "ads1115":
                return await asyncio.to_thread(A.ads1115_read, cfg.i2c_bus, cfg.i2c_addr,
                                               cfg.channel)
        except Exception as e:  # noqa: BLE001
            raise HalError(f"{self.name}: analog in {cfg.device}: {e}") from e
        return await super().read_ai(cfg, motor)

    async def all_off(self) -> None:
        for cfg in list(self._ao.values()):
            if cfg.device == "pwm":
                continue  # covered below
            try:
                await self.write_ao(cfg, 0.0)
            except Exception:  # noqa: BLE001
                pass
        for d in self._out.values():
            try:
                d.value = 0  # type: ignore[attr-defined]
            except Exception:  # noqa: BLE001
                pass
        for d in self._pwm.values():
            try:
                d.value = 0  # type: ignore[attr-defined]
            except Exception:  # noqa: BLE001
                pass
