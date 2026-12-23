"""Modbus RTU (RS485) and Modbus TCP drivers built on pymodbus async clients.

Generic inverter/BLDC control via a register map supplied by the profile
(`MotorCfg.regs`, `cmd_words`, `freq_scale`), so vendor differences
(LS, Delta, Mitsubishi, Oriental...) are handled in data, not code.

Digital I/O uses coils (write_do) and discrete inputs (read_di) at `unit`
given in params (default 1). For remote I/O modules over TCP this is usually
all you need.
"""
from __future__ import annotations

import asyncio

from ..config.schema import AnalogInCfg, AnalogOutCfg, MotorCfg
from . import analog as A
from .base import Driver, HalError, MotorStatus

try:
    from pymodbus.client import AsyncModbusSerialClient, AsyncModbusTcpClient
    _HAVE_PYMODBUS = True
except Exception:  # noqa: BLE001
    _HAVE_PYMODBUS = False


class _ModbusBase(Driver):
    def __init__(self, name: str, params: dict):
        super().__init__(name, params)
        self.client = None
        self.io_unit = int(params.get("io_unit", 1))
        self.di_offset = int(params.get("di_offset", 0))
        self.do_offset = int(params.get("do_offset", 0))
        self._motors: dict[str, MotorStatus] = {}
        self._lock = asyncio.Lock()
        self.timeout = float(params.get("timeout", 0.3))
        self._ao_cfgs: dict[int, AnalogOutCfg] = {}

    def _make_client(self):  # pragma: no cover
        raise NotImplementedError

    async def open(self) -> None:
        if not _HAVE_PYMODBUS:
            raise HalError("pymodbus not installed")
        self.client = self._make_client()
        ok = await self.client.connect()
        if not ok:
            raise HalError(f"{self.name}: modbus connect failed")
        await super().open()

    async def close(self) -> None:
        await self.all_off()
        if self.client:
            self.client.close()
        await super().close()

    @staticmethod
    def _chk(rr, what: str):
        if rr is None or rr.isError():
            raise HalError(f"modbus {what} error: {rr}")
        return rr

    async def read_di(self, ch: int) -> bool:
        async with self._lock:
            rr = await self.client.read_discrete_inputs(self.di_offset + ch, count=1, slave=self.io_unit)
        return bool(self._chk(rr, "read_di").bits[0])

    async def read_di_many(self, chs: list[int]) -> dict[int, bool]:
        if not chs:
            return {}
        lo, hi = min(chs), max(chs)
        async with self._lock:
            rr = await self.client.read_discrete_inputs(self.di_offset + lo, count=hi - lo + 1,
                                                        slave=self.io_unit)
        bits = self._chk(rr, "read_di_many").bits
        return {c: bool(bits[c - lo]) for c in chs}

    async def write_do(self, ch: int, value: bool) -> None:
        async with self._lock:
            rr = await self.client.write_coil(self.do_offset + ch, bool(value), slave=self.io_unit)
        self._chk(rr, "write_do")

    # ---- motor via holding registers ---------------------------------
    def _reg(self, m: MotorCfg, key: str) -> int:
        if key not in m.regs:
            raise HalError(f"motor {m.name}: register '{key}' not in profile regs")
        return m.regs[key]

    async def _wr(self, m: MotorCfg, key: str, value: int) -> None:
        async with self._lock:
            rr = await self.client.write_register(self._reg(m, key), int(value) & 0xFFFF, slave=m.addr)
        self._chk(rr, f"write {key}")

    async def _rd(self, m: MotorCfg, key: str) -> int | None:
        if key not in m.regs:
            return None
        async with self._lock:
            rr = await self.client.read_holding_registers(m.regs[key], count=1, slave=m.addr)
        return int(self._chk(rr, f"read {key}").registers[0])

    async def motor_setup(self, m: MotorCfg) -> None:
        self._motors[m.name] = MotorStatus()

    async def motor_run(self, m: MotorCfg, direction: str, speed_pct: float) -> None:
        if m.by_contacts:                          # relay / MDR card on remote I/O coils
            st = self._motors.setdefault(m.name, MotorStatus())
            if m.dir_do is not None:
                if st.running and st.direction != direction:
                    await self.write_do(m.run_do, False)   # never flip direction under RUN
                await self.write_do(m.dir_do, direction == "rev")
            await self.write_do(m.run_do, speed_pct > 0)
            st.running, st.direction, st.speed_pct = speed_pct > 0, direction, speed_pct
            return
        hz = m.max_hz * max(0.0, min(100.0, speed_pct)) / 100
        await self._wr(m, "freq", round(hz * m.freq_scale))
        await self._wr(m, "cmd", m.cmd_words["rev" if direction == "rev" else "fwd"])
        st = self._motors.setdefault(m.name, MotorStatus())
        st.running, st.direction, st.speed_pct = speed_pct > 0, direction, speed_pct

    async def motor_stop(self, m: MotorCfg) -> None:
        if m.by_contacts:
            await self.write_do(m.run_do, False)
            st = self._motors.setdefault(m.name, MotorStatus())
            st.running, st.speed_pct = False, 0
            return
        await self._wr(m, "cmd", m.cmd_words["stop"])
        st = self._motors.setdefault(m.name, MotorStatus())
        st.running, st.speed_pct = False, 0

    async def motor_reset(self, m: MotorCfg) -> None:
        # some drives (e.g. Delta) take reset on a separate register: regs.reset
        if "reset" in m.cmd_words and not m.by_contacts:
            await self._wr(m, "reset" if "reset" in m.regs else "cmd", m.cmd_words["reset"])

    async def motor_status(self, m: MotorCfg) -> MotorStatus:
        st = self._motors.setdefault(m.name, MotorStatus())
        out = await self._rd(m, "out_freq")
        if out is not None:
            st.actual_hz = out / m.freq_scale
        cur = await self._rd(m, "current")
        if cur is not None:
            st.current_a = cur / float(m.regs.get("current_scale", 10) or 10)
        status = await self._rd(m, "status")
        if status is not None:
            st.raw["status"] = status
            fault_mask = m.regs.get("fault_mask", 0)
            st.fault = bool(status & fault_mask) if fault_mask else False
        code = await self._rd(m, "fault_code")
        if code is not None:
            st.fault_code = code
            if code:
                st.fault = True
        return st

    # ---- analog (remote I/O AO/AI modules) ---------------------------------
    async def write_ao(self, cfg: AnalogOutCfg, fraction: float) -> None:
        if cfg.device != "modbus_ao":
            return await super().write_ao(cfg, fraction)
        self._ao_cfgs[cfg.channel] = cfg
        async with self._lock:
            raw = A.fraction_to_raw(fraction, cfg.raw_max)
            rr = await self.client.write_register(cfg.channel, raw, slave=cfg.unit or self.io_unit)
        self._chk(rr, "write_ao")

    async def read_ai(self, cfg: AnalogInCfg, motor: MotorCfg | None = None) -> float:
        if cfg.device != "modbus_ai":
            return await super().read_ai(cfg, motor)
        async with self._lock:
            rr = await self.client.read_input_registers(cfg.channel, count=1,
                                                        slave=cfg.unit or self.io_unit)
        raw = int(self._chk(rr, "read_ai").registers[0])
        return max(0.0, min(1.0, raw / cfg.raw_max))

    async def all_off(self) -> None:
        for cfg in list(self._ao_cfgs.values()):
            try:
                if self.client and self.client.connected:
                    await self.write_ao(cfg, 0.0)
            except Exception:  # noqa: BLE001
                pass
        try:
            if self.client and self.client.connected:
                for ch in self.params.get("all_off_coils", []):
                    async with self._lock:
                        await self.client.write_coil(self.do_offset + ch, False, slave=self.io_unit)
        except Exception:  # noqa: BLE001
            pass


class ModbusRtuDriver(_ModbusBase):
    kind = "modbus_rtu"

    def _make_client(self):
        p = self.params
        return AsyncModbusSerialClient(
            port=p.get("port", "/dev/ttyUSB0"),
            baudrate=int(p.get("baudrate", 9600)),
            parity=p.get("parity", "N"),
            stopbits=int(p.get("stopbits", 1)),
            bytesize=int(p.get("bytesize", 8)),
            timeout=self.timeout,
        )


class ModbusTcpDriver(_ModbusBase):
    kind = "modbus_tcp"

    def _make_client(self):
        p = self.params
        return AsyncModbusTcpClient(host=p.get("host", "192.168.0.10"), port=int(p.get("port", 502)),
                                    timeout=self.timeout)
