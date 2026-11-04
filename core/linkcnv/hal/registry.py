from __future__ import annotations

from ..config.schema import DriverCfg, DriverKind, Profile
from .base import Driver
from .sim import SimDriver


def make_driver(cfg: DriverCfg) -> Driver:
    if cfg.kind == DriverKind.sim:
        return SimDriver(cfg.name, cfg.params)
    if cfg.kind == DriverKind.gpio:
        from .gpio import GpioDriver
        return GpioDriver(cfg.name, cfg.params)
    if cfg.kind == DriverKind.modbus_rtu:
        from .modbus import ModbusRtuDriver
        return ModbusRtuDriver(cfg.name, cfg.params)
    if cfg.kind == DriverKind.modbus_tcp:
        from .modbus import ModbusTcpDriver
        return ModbusTcpDriver(cfg.name, cfg.params)
    if cfg.kind == DriverKind.canopen:
        from .canopen_drv import CanopenDriver
        return CanopenDriver(cfg.name, cfg.params)
    if cfg.kind == DriverKind.ethercat:
        from .ethercat import EthercatDriver
        return EthercatDriver(cfg.name, cfg.params)
    raise ValueError(f"unknown driver kind {cfg.kind}")


def build_drivers(profile: Profile) -> dict[str, Driver]:
    drivers = {d.name: make_driver(d) for d in profile.drivers}
    # auto-wire sim physics to sensor roles / stoppers so sim "just works"
    for d in drivers.values():
        if isinstance(d, SimDriver):
            for s in profile.sensors:
                if s.driver != d.name:
                    continue
                if s.role.value == "estop":
                    d.estop_ch = s.di
                    d.di[s.di] = s.nc  # healthy: NC contact closed == HIGH
                    continue
                pos = profile.sensor_position(s)
                if pos is not None:
                    d.presence[s.di] = pos       # photo-eye at that position
                    if s.nc:
                        d.presence_inv.add(s.di)  # NC eye: raw LOW while blocked
                elif s.nc:
                    d.di[s.di] = True            # NC contact (overload...) healthy == closed
                if s.role.value == "entry" and d.entry_ch is None:
                    d.entry_ch = s.di
                elif s.role.value == "exit" and d.exit_ch is None:
                    d.exit_ch = s.di
            d.params.setdefault("stopper_chs", [a.do for a in profile.actuators
                                                if a.driver == d.name and a.kind == "stopper"])
            d.length_mm = float(d.params.get("length_mm", profile.module.length_mm))
            if "mm_per_s" not in d.params:
                # derive belt speed from the motor's pulley/gear geometry when given
                speeds = [m.surface_speed_mm_s() for m in profile.motors if m.driver == d.name]
                if speeds and speeds[0]:
                    d.mm_per_s_at_100 = speeds[0]
            d._update_sensors()
    return drivers
