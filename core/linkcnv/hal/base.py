"""Hardware abstraction layer. One Driver instance == one bus/chip.

All methods are async so slow buses (RS485) don't block the control loop.
Drivers must be tolerant: transient bus errors raise HalError which the
control layer converts to a Fault after N consecutive failures.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field

from ..config.schema import AnalogInCfg, AnalogOutCfg, MotorCfg


class HalError(Exception):
    pass


@dataclass
class MotorStatus:
    running: bool = False
    direction: str = "fwd"       # fwd | rev
    speed_pct: float = 0.0       # commanded
    actual_hz: float = 0.0       # feedback (0 if not available)
    current_a: float = 0.0
    fault: bool = False
    fault_code: int = 0
    raw: dict = field(default_factory=dict)


class Driver(ABC):
    kind: str = "base"

    def __init__(self, name: str, params: dict):
        self.name = name
        self.params = params
        self.connected = False

    # lifecycle ---------------------------------------------------------
    async def open(self) -> None:
        self.connected = True

    async def close(self) -> None:
        self.connected = False

    # digital I/O -------------------------------------------------------
    @abstractmethod
    async def read_di(self, ch: int) -> bool: ...

    @abstractmethod
    async def write_do(self, ch: int, value: bool) -> None: ...

    async def read_di_many(self, chs: list[int]) -> dict[int, bool]:
        return {c: await self.read_di(c) for c in chs}

    # motor -------------------------------------------------------------
    async def motor_setup(self, m: MotorCfg) -> None:
        """Called once per motor bound to this driver."""

    @abstractmethod
    async def motor_run(self, m: MotorCfg, direction: str, speed_pct: float) -> None: ...

    @abstractmethod
    async def motor_stop(self, m: MotorCfg) -> None: ...

    async def motor_reset(self, m: MotorCfg) -> None:
        """Clear fault on drive (if supported)."""

    @abstractmethod
    async def motor_status(self, m: MotorCfg) -> MotorStatus: ...

    # analog ------------------------------------------------------------
    async def write_ao(self, cfg: AnalogOutCfg, fraction: float) -> None:
        """Set an analog output to `fraction` (0..1) of the device's full scale."""
        raise HalError(f"{self.name}: analog output '{cfg.device}' not supported by {self.kind}")

    async def read_ai(self, cfg: AnalogInCfg, motor: MotorCfg | None = None) -> float:
        """Read an analog input as a fraction (0..1) of the device's full scale."""
        raise HalError(f"{self.name}: analog input '{cfg.device}' not supported by {self.kind}")

    # safety ------------------------------------------------------------
    async def all_off(self) -> None:
        """Best-effort force every output off. Must never raise."""
