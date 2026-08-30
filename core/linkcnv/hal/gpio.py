"""Raspberry Pi GPIO driver (relay/DI HAT). Uses gpiozero with lgpio backend.

Motor via GPIO: run relay (+ optional direction relay) and optional PWM speed
reference (e.g. to an inverter's 0-10V via PWM->analog board).
Falls back to a mock pin factory when not on a Pi (import error).
"""
from __future__ import annotations

import asyncio

from ..config.schema import MotorCfg
from .base import Driver, HalError, MotorStatus

try:  # pragma: no cover - hardware only
    from gpiozero import DigitalInputDevice, DigitalOutputDevice, PWMOutputDevice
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
        self.pull_up = bool(params.get("pull_up", True))
        self.active_high = bool(params.get("active_high", True))
        self.pwm_hz = int(params.get("pwm_hz", 1000))

    async def open(self) -> None:
        if not _HAVE_GPIO:
            raise HalError("gpiozero not available - install linkcnv[pi] on the Pi")
        await super().open()

    async def close(self) -> None:
        await self.all_off()
        for d in list(self._in.values()) + list(self._out.values()) + list(self._pwm.values()):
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

    async def all_off(self) -> None:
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
