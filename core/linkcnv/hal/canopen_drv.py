"""CANopen driver (python-canopen over python-can, e.g. Pi CAN HAT / USB-CAN).

Motors: CiA 402 velocity mode via SDO (simple & robust; PDO optimisation can
come later). `MotorCfg.addr` = node id. Per-motor overrides in `regs`:
  { velocity_scale: units per rpm (default 1), mode: 3 }
Digital I/O: another CANopen node (e.g. CiA 401 remote I/O) -
params: { io_node: 0x20, di_index: 0x6000, do_index: 0x6200 } (bytes, 8 ch/subindex).
Driver params: { channel: "can0", bustype: "socketcan", bitrate: 500000, eds: optional path }
"""
from __future__ import annotations

import asyncio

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
    import canopen
    _HAVE_CANOPEN = True
except Exception:  # noqa: BLE001
    _HAVE_CANOPEN = False


class CanopenDriver(Driver):
    kind = "canopen"

    def __init__(self, name: str, params: dict):
        super().__init__(name, params)
        self.network = None
        self._nodes: dict[int, object] = {}
        self._motors: dict[str, MotorStatus] = {}
        self._want: dict[str, tuple[bool, int]] = {}   # name -> (run, target_vel)
        self._lock = asyncio.Lock()
        self.io_node_id = params.get("io_node")
        self.di_index = int(params.get("di_index", 0x6000))
        self.do_index = int(params.get("do_index", 0x6200))
        self._do_cache: dict[int, int] = {}

    async def open(self) -> None:
        if not _HAVE_CANOPEN:
            raise HalError("canopen not installed - pip install 'linkcnv[can]'")
        try:
            self.network = canopen.Network()
            self.network.connect(
                channel=self.params.get("channel", "can0"),
                bustype=self.params.get("bustype", "socketcan"),
                bitrate=int(self.params.get("bitrate", 500000)),
            )
        except Exception as e:  # noqa: BLE001
            raise HalError(f"CAN connect failed: {e}") from e
        await super().open()

    async def close(self) -> None:
        await self.all_off()
        if self.network:
            try:
                self.network.disconnect()
            except Exception:  # noqa: BLE001
                pass
        await super().close()

    def _node(self, node_id: int):
        if node_id not in self._nodes:
            eds = self.params.get("eds")
            self._nodes[node_id] = self.network.add_node(node_id, eds)
        return self._nodes[node_id]

    # --- raw SDO helpers (blocking canopen calls kept off the event loop) ---
    async def _sdo_read(self, node_id: int, index: int, sub: int = 0) -> int:
        def do():
            return int.from_bytes(self._node(node_id).sdo.upload(index, sub), "little", signed=False)
        async with self._lock:
            try:
                return await asyncio.get_running_loop().run_in_executor(None, do)
            except Exception as e:  # noqa: BLE001
                raise HalError(f"SDO read {index:#06x}: {e}") from e

    async def _sdo_write(self, node_id: int, index: int, sub: int, value: int, size: int) -> None:
        def do():
            self._node(node_id).sdo.download(index, sub,
                                             int(value).to_bytes(size, "little", signed=value < 0))
        async with self._lock:
            try:
                await asyncio.get_running_loop().run_in_executor(None, do)
            except Exception as e:  # noqa: BLE001
                raise HalError(f"SDO write {index:#06x}: {e}") from e

    # --- digital I/O (CiA 401 style) ---
    async def read_di(self, ch: int) -> bool:
        if self.io_node_id is None:
            raise HalError("no io_node configured")
        byte = await self._sdo_read(self.io_node_id, self.di_index, 1 + ch // 8)
        return bool(byte & (1 << (ch % 8)))

    async def write_do(self, ch: int, value: bool) -> None:
        if self.io_node_id is None:
            raise HalError("no io_node configured")
        sub = 1 + ch // 8
        cur = self._do_cache.get(sub, 0)
        cur = cur | (1 << (ch % 8)) if value else cur & ~(1 << (ch % 8))
        await self._sdo_write(self.io_node_id, self.do_index, sub, cur, 1)
        self._do_cache[sub] = cur

    # --- CiA 402 motor ---
    async def motor_setup(self, m: MotorCfg) -> None:
        self._motors[m.name] = MotorStatus()
        mode = int(m.regs.get("mode", 3))
        await self._sdo_write(m.addr, OD_MODE, 0, mode, 1)

    async def motor_run(self, m: MotorCfg, direction: str, speed_pct: float) -> None:
        scale = float(m.regs.get("velocity_scale", 1.0))
        target = rpm_to_velocity(speed_pct, direction, m.max_rpm, scale)
        self._want[m.name] = (speed_pct > 0, target)
        await self._sdo_write(m.addr, OD_TARGET_VELOCITY, 0, target, 4)
        await self._step_402(m)
        st = self._motors.setdefault(m.name, MotorStatus())
        st.running, st.direction, st.speed_pct = speed_pct > 0, direction, speed_pct

    async def motor_stop(self, m: MotorCfg) -> None:
        self._want[m.name] = (False, 0)
        await self._sdo_write(m.addr, OD_TARGET_VELOCITY, 0, 0, 4)
        await self._step_402(m)
        st = self._motors.setdefault(m.name, MotorStatus())
        st.running, st.speed_pct = False, 0

    async def motor_reset(self, m: MotorCfg) -> None:
        await self._sdo_write(m.addr, OD_CONTROLWORD, 0, 0x0080, 2)  # fault reset
        await self._sdo_write(m.addr, OD_CONTROLWORD, 0, 0x0006, 2)

    async def motor_status(self, m: MotorCfg) -> MotorStatus:
        st = self._motors.setdefault(m.name, MotorStatus())
        sw = await self._sdo_read(m.addr, OD_STATUSWORD, 0)
        s402 = decode_state(sw)
        st.raw["statusword"] = sw
        st.raw["cia402"] = s402.value
        st.fault = s402 in (Cia402State.fault, Cia402State.fault_reaction)
        if st.fault:
            try:
                st.fault_code = await self._sdo_read(m.addr, OD_ERROR_CODE, 0)
            except HalError:
                pass
        try:
            vel = await self._sdo_read(m.addr, OD_ACTUAL_VELOCITY, 0)
            if vel >= 0x80000000:
                vel -= 0x100000000
            scale = float(m.regs.get("velocity_scale", 1.0))
            st.actual_hz = abs(vel / scale) / 60.0 * (m.max_hz * 60.0 / m.max_rpm if m.max_rpm else 1)
            st.raw["rpm"] = vel / scale
        except HalError:
            pass
        try:
            cur = await self._sdo_read(m.addr, OD_CURRENT, 0)
            rated = float(m.regs.get("rated_current_a", 0))
            st.current_a = cur / 1000.0 * rated if rated else cur / 10.0
        except HalError:
            pass
        # keep walking the 402 state machine toward the wanted state
        await self._step_402(m, sw)
        return st

    async def _step_402(self, m: MotorCfg, sw: int | None = None) -> None:
        if sw is None:
            sw = await self._sdo_read(m.addr, OD_STATUSWORD, 0)
        want_run = self._want.get(m.name, (False, 0))[0]
        cw = next_controlword(decode_state(sw), want_run)
        if cw is not None:
            await self._sdo_write(m.addr, OD_CONTROLWORD, 0, cw, 2)

    async def all_off(self) -> None:
        for sub in list(self._do_cache):
            try:
                await self._sdo_write(self.io_node_id, self.do_index, sub, 0, 1)
                self._do_cache[sub] = 0
            except Exception:  # noqa: BLE001
                pass
        for m_name, (_run, _t) in list(self._want.items()):
            self._want[m_name] = (False, 0)
