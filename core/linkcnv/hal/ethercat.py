"""EtherCAT driver via pysoem (SOEM master). CiA 402 over CoE (SDO-based,
matching the CANopen driver; PDO cyclic exchange is a later optimisation).

`MotorCfg.addr` = slave position (1-based). Driver params:
  { ifname: "eth0", io_slave: pos, di_index: 0x6000, do_index: 0x7200 }
Requires raw-socket capability (run as root / CAP_NET_RAW) and hardware
validation on the Pi - the state/command logic itself is shared with CANopen
(hal/cia402.py) and unit-tested there.
"""
from __future__ import annotations

import asyncio
import struct

from ..config.schema import MotorCfg
from .base import Driver, HalError, MotorStatus
from .cia402 import (
    OD_ACTUAL_VELOCITY,
    OD_CONTROLWORD,
    OD_CURRENT,
    OD_ERROR_CODE,
    OD_MODE,
    OD_STATUSWORD,
    OD_TARGET_VELOCITY,
    Cia402State,
    decode_state,
    next_controlword,
    rpm_to_velocity,
)

try:
    import pysoem
    _HAVE_PYSOEM = True
except Exception:  # noqa: BLE001
    _HAVE_PYSOEM = False


class EthercatDriver(Driver):
    kind = "ethercat"

    def __init__(self, name: str, params: dict):
        super().__init__(name, params)
        self.master = None
        self._motors: dict[str, MotorStatus] = {}
        self._want: dict[str, bool] = {}
        self._lock = asyncio.Lock()
        self.io_slave = params.get("io_slave")
        self.di_index = int(params.get("di_index", 0x6000))
        self.do_index = int(params.get("do_index", 0x7200))
        self._do_cache: dict[int, int] = {}

    async def open(self) -> None:
        if not _HAVE_PYSOEM:
            raise HalError("pysoem not installed - pip install 'linkcnv[ethercat]'")

        def do():
            m = pysoem.Master()
            m.open(self.params.get("ifname", "eth0"))
            if m.config_init() <= 0:
                raise HalError("no EtherCAT slaves found")
            m.config_map()
            m.state = pysoem.SAFEOP_STATE
            m.write_state()
            m.state_check(pysoem.SAFEOP_STATE, 2_000_000)
            m.state = pysoem.OP_STATE
            m.write_state()
            m.state_check(pysoem.OP_STATE, 2_000_000)
            return m

        try:
            self.master = await asyncio.get_running_loop().run_in_executor(None, do)
        except HalError:
            raise
        except Exception as e:  # noqa: BLE001
            raise HalError(f"EtherCAT open failed: {e}") from e
        await super().open()

    async def close(self) -> None:
        await self.all_off()
        if self.master:
            try:
                self.master.close()
            except Exception:  # noqa: BLE001
                pass
        await super().close()

    def _slave(self, pos: int):
        try:
            return self.master.slaves[pos - 1]
        except IndexError as e:
            raise HalError(f"no slave at position {pos}") from e

    async def _sdo_read(self, pos: int, index: int, sub: int, size: int) -> int:
        def do():
            data = self._slave(pos).sdo_read(index, sub, size)
            return int.from_bytes(data, "little")
        async with self._lock:
            try:
                return await asyncio.get_running_loop().run_in_executor(None, do)
            except Exception as e:  # noqa: BLE001
                raise HalError(f"CoE read {index:#06x}: {e}") from e

    async def _sdo_write(self, pos: int, index: int, sub: int, value: int, size: int) -> None:
        def do():
            self._slave(pos).sdo_write(index, sub,
                                       int(value).to_bytes(size, "little", signed=value < 0))
        async with self._lock:
            try:
                await asyncio.get_running_loop().run_in_executor(None, do)
            except Exception as e:  # noqa: BLE001
                raise HalError(f"CoE write {index:#06x}: {e}") from e

    async def read_di(self, ch: int) -> bool:
        if self.io_slave is None:
            raise HalError("no io_slave configured")
        byte = await self._sdo_read(self.io_slave, self.di_index, 1 + ch // 8, 1)
        return bool(byte & (1 << (ch % 8)))

    async def write_do(self, ch: int, value: bool) -> None:
        if self.io_slave is None:
            raise HalError("no io_slave configured")
        sub = 1 + ch // 8
        cur = self._do_cache.get(sub, 0)
        cur = cur | (1 << (ch % 8)) if value else cur & ~(1 << (ch % 8))
        await self._sdo_write(self.io_slave, self.do_index, sub, cur, 1)
        self._do_cache[sub] = cur

    async def motor_setup(self, m: MotorCfg) -> None:
        self._motors[m.name] = MotorStatus()
        await self._sdo_write(m.addr, OD_MODE, 0, int(m.regs.get("mode", 3)), 1)

    async def motor_run(self, m: MotorCfg, direction: str, speed_pct: float) -> None:
        scale = float(m.regs.get("velocity_scale", 1.0))
        target = rpm_to_velocity(speed_pct, direction, m.max_rpm, scale)
        self._want[m.name] = speed_pct > 0
        await self._sdo_write(m.addr, OD_TARGET_VELOCITY, 0, target, 4)
        await self._step_402(m)
        st = self._motors.setdefault(m.name, MotorStatus())
        st.running, st.direction, st.speed_pct = speed_pct > 0, direction, speed_pct

    async def motor_stop(self, m: MotorCfg) -> None:
        self._want[m.name] = False
        await self._sdo_write(m.addr, OD_TARGET_VELOCITY, 0, 0, 4)
        await self._step_402(m)
        st = self._motors.setdefault(m.name, MotorStatus())
        st.running, st.speed_pct = False, 0

    async def motor_reset(self, m: MotorCfg) -> None:
        await self._sdo_write(m.addr, OD_CONTROLWORD, 0, 0x0080, 2)
        await self._sdo_write(m.addr, OD_CONTROLWORD, 0, 0x0006, 2)

    async def motor_status(self, m: MotorCfg) -> MotorStatus:
        st = self._motors.setdefault(m.name, MotorStatus())
        sw = await self._sdo_read(m.addr, OD_STATUSWORD, 0, 2)
        s402 = decode_state(sw)
        st.raw["statusword"] = sw
        st.raw["cia402"] = s402.value
        st.fault = s402 in (Cia402State.fault, Cia402State.fault_reaction)
        if st.fault:
            try:
                st.fault_code = await self._sdo_read(m.addr, OD_ERROR_CODE, 0, 2)
            except HalError:
                pass
        try:
            raw = await self._sdo_read(m.addr, OD_ACTUAL_VELOCITY, 0, 4)
            vel = struct.unpack("<i", raw.to_bytes(4, "little"))[0]
            scale = float(m.regs.get("velocity_scale", 1.0))
            st.raw["rpm"] = vel / scale
            st.actual_hz = abs(vel / scale) / 60.0 * (m.max_hz * 60.0 / m.max_rpm if m.max_rpm else 1)
        except HalError:
            pass
        try:
            cur = await self._sdo_read(m.addr, OD_CURRENT, 0, 2)
            rated = float(m.regs.get("rated_current_a", 0))
            st.current_a = cur / 1000.0 * rated if rated else cur / 10.0
        except HalError:
            pass
        await self._step_402(m, sw)
        return st

    async def _step_402(self, m: MotorCfg, sw: int | None = None) -> None:
        if sw is None:
            sw = await self._sdo_read(m.addr, OD_STATUSWORD, 0, 2)
        cw = next_controlword(decode_state(sw), self._want.get(m.name, False))
        if cw is not None:
            await self._sdo_write(m.addr, OD_CONTROLWORD, 0, cw, 2)

    async def all_off(self) -> None:
        for sub in list(self._do_cache):
            try:
                await self._sdo_write(self.io_slave, self.do_index, sub, 0, 1)
                self._do_cache[sub] = 0
            except Exception:  # noqa: BLE001
                pass
