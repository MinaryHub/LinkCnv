"""Conveyor module profile schema.

A profile fully describes one unit conveyor: its motors, sensors, actuators,
I/O mapping, neighbour handshake, and run recipes. Conveyor *type* is data,
not code - new mechanical structures are supported by adding a profile.
"""
from __future__ import annotations

from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator


class DriverKind(str, Enum):
    sim = "sim"
    gpio = "gpio"
    modbus_rtu = "modbus_rtu"
    modbus_tcp = "modbus_tcp"
    canopen = "canopen"
    ethercat = "ethercat"


class DriverCfg(BaseModel):
    """One HAL driver instance (a bus / chip). Referenced by name from I/O points."""
    name: str
    kind: DriverKind
    # driver specific params: e.g. port, baudrate for RTU; host, port for TCP
    params: dict[str, Any] = Field(default_factory=dict)


class SensorRole(str, Enum):
    entry = "entry"       # photo-eye at upstream end
    exit = "exit"         # photo-eye at downstream end
    mid = "mid"           # intermediate presence
    estop = "estop"       # emergency stop (NC contact)
    overload = "overload" # motor/thermal fault input
    home = "home"         # actuator home position
    accel = "accel"       # start of acceleration zone: speed up to recipe.accel_speed_pct
    decel = "decel"       # start of deceleration zone: slow down to recipe.decel_speed_pct
    divert = "divert"     # item at the diverter / tilt tray: routing decision point
    generic = "generic"


# roles that detect items at a point along the belt (used for positioning / sim physics)
POSITION_ROLES = {SensorRole.entry, SensorRole.exit, SensorRole.mid, SensorRole.accel, SensorRole.decel,
                  SensorRole.divert}


class SensorCfg(BaseModel):
    name: str
    driver: str
    di: int = Field(..., description="digital input channel / coil address")
    role: SensorRole = SensorRole.generic
    nc: bool = Field(False, description="normally-closed: active when input is LOW")
    debounce_ms: int = 20
    pos_mm: float | None = Field(
        None, ge=0,
        description="position along the belt from the entry end (mm). Default: entry 0, "
                    "exit = length, other point sensors = middle",
    )


class ActuatorCfg(BaseModel):
    """Simple ON/OFF actuator: stopper, lift, diverter arm, indicator lamp."""
    name: str
    driver: str
    do: int = Field(..., description="digital output channel / coil address")
    kind: Literal["stopper", "lift", "diverter", "lamp", "generic"] = "generic"
    pulse_ms: int | None = Field(None, description="if set, output is a pulse")
    default_on: bool = False
    pos_mm: float | None = Field(
        None, ge=0,
        description="diverter only: position along the belt where items leave for the branch (mm). "
                    "Default: diverter type 66% of the length, tilt type the last tray",
    )


class MotorCfg(BaseModel):
    name: str
    driver: str
    addr: int = Field(1, description="slave id (modbus) or channel (gpio)")
    max_rpm: float = 1750
    accel_ms: int = 500
    decel_ms: int = 500
    reversible: bool = True
    # GPIO motor: run/dir relay outputs, optional speed via PWM channel
    run_do: int | None = None
    dir_do: int | None = None
    pwm_ch: int | None = None
    # Modbus motor: register map (inverter-vendor specific, injected via profile)
    regs: dict[str, int | float] = Field(
        default_factory=dict,
        description="bus-specific map: modbus register addresses (int), or canopen/ethercat "
                    "params like velocity_scale / rated_current_a (float)",
    )
    cmd_words: dict[str, int] = Field(
        default_factory=lambda: {"fwd": 1, "rev": 2, "stop": 5, "reset": 7},
    )
    freq_scale: float = Field(100.0, description="register units per Hz (e.g. 100 => 0.01Hz)")
    max_hz: float = 60.0


class Recipe(BaseModel):
    speed_pct: float = Field(60, ge=0, le=100)
    direction: Literal["fwd", "rev"] = "fwd"
    jam_timeout_ms: int = Field(8000, description="max time item may take entry->exit")
    release_delay_ms: int = Field(0, description="hold at exit before release (accumulation)")
    stop_at_exit: bool = Field(False, description="stop motor when item reaches exit (accumulate)")
    idle_stop_ms: int = Field(0, description="stop motor after N ms with no item (0 = run continuously)")
    accel_speed_pct: float = Field(100, ge=0, le=100, description="speed after an accel sensor detects an item")
    decel_speed_pct: float = Field(30, ge=0, le=100, description="speed after a decel sensor detects an item, until it leaves the exit")
    # routing (diverter / tilt): decided per item when it enters, applied at the divert sensor
    divert_mode: Literal["off", "all", "alternate", "pattern", "command"] = Field(
        "off", description="off: always straight | all: divert every item | alternate: every 2nd item | "
                           "pattern: carrier id matches divert_pattern | command: only items flagged via API/UI")
    divert_pattern: str = Field("", description="comma separated glob patterns on the carrier id, e.g. 'B*,RET-*'")
    divert_hold_ms: int = Field(300, ge=0, description="keep the diverter ON this long after the item has left")


class HandshakeSide(BaseModel):
    """Neighbour link. Phase 2: hw signals and/or MQTT."""
    mode: Literal["none", "hw", "mqtt", "hw+mqtt"] = "none"
    driver: str | None = None
    ready_do: int | None = None
    ready_di: int | None = None
    busy_do: int | None = None
    busy_di: int | None = None
    module_id: str | None = Field(None, description="neighbour module id (MQTT)")


class HandshakeCfg(BaseModel):
    upstream: HandshakeSide = Field(default_factory=HandshakeSide)
    downstream: HandshakeSide = Field(default_factory=HandshakeSide)
    auto_start: bool = Field(True, description="idle -> running when upstream signals BUSY")
    hold_ms: int = Field(300, description="keep BUSY asserted after exit sensor clears")
    handoff_timeout_ms: int = Field(5000, description="upstream BUSY but no entry -> warning")
    ready_requires_entry_clear: bool = True


class MqttCfg(BaseModel):
    enabled: bool = False
    host: str = "127.0.0.1"
    port: int = 1883
    base_topic: str = "linkcnv"
    username: str | None = None
    password: str | None = None
    status_period_ms: int = 1000


class ModbusServerCfg(BaseModel):
    enabled: bool = False
    port: int = 5020
    unit: int = 1


class RobotCfg(BaseModel):
    enabled: bool = False
    pick_timeout_ms: int = Field(30000, description="robot/request unanswered -> warning (0 = off)")


class OpcuaCfg(BaseModel):
    enabled: bool = False
    port: int = 4840


class NorthboundCfg(BaseModel):
    modbus_server: ModbusServerCfg = Field(default_factory=ModbusServerCfg)
    robot: RobotCfg = Field(default_factory=RobotCfg)
    opcua: OpcuaCfg = Field(default_factory=OpcuaCfg)


class AuthCfg(BaseModel):
    """Role-based access. Disabled by default (open access, e.g. bench setup).
    PINs are numeric strings shown on the touch panel keypad."""
    enabled: bool = False
    operator_pin: str = "1234"
    admin_pin: str = "9999"
    token_ttl_min: int = 720


class DiagnosticsCfg(BaseModel):
    sample_period_s: float = 1.0
    persist_every_n: int = 10            # write every Nth sample to sqlite
    retention_hours: int = 72
    current_zscore: float = Field(3.0, description="anomaly threshold (0 = disable)")
    current_sustain_s: int = 10
    min_baseline_samples: int = 60


class ModuleInfo(BaseModel):
    id: str = "CNV-01"
    name: str = "Conveyor"
    type: Literal["belt", "roller", "chain", "tilt", "diverter", "lift", "custom"] = "belt"
    length_mm: int = 1000
    width_mm: int = 500


class Profile(BaseModel):
    version: int = 1
    module: ModuleInfo = Field(default_factory=ModuleInfo)
    drivers: list[DriverCfg] = Field(default_factory=lambda: [DriverCfg(name="sim", kind=DriverKind.sim)])
    motors: list[MotorCfg] = Field(default_factory=list)
    actuators: list[ActuatorCfg] = Field(default_factory=list)
    sensors: list[SensorCfg] = Field(default_factory=list)
    handshake: HandshakeCfg = Field(default_factory=HandshakeCfg)
    mqtt: MqttCfg = Field(default_factory=MqttCfg)
    northbound: NorthboundCfg = Field(default_factory=NorthboundCfg)
    auth: AuthCfg = Field(default_factory=AuthCfg)
    diagnostics: DiagnosticsCfg = Field(default_factory=DiagnosticsCfg)
    recipes: dict[str, Recipe] = Field(default_factory=lambda: {"default": Recipe()})
    active_recipe: str = "default"
    control_period_ms: int = Field(20, ge=5, le=200)
    watchdog_ms: int = Field(500, description="outputs forced OFF if loop stalls this long")

    @field_validator("motors", "actuators", "sensors")
    @classmethod
    def _unique_names(cls, v):
        names = [x.name for x in v]
        if len(names) != len(set(names)):
            raise ValueError(f"duplicate names: {names}")
        return v

    @model_validator(mode="after")
    def _check_refs(self):
        dnames = {d.name for d in self.drivers}
        for grp in (self.motors, self.actuators, self.sensors):
            for x in grp:
                if x.driver not in dnames:
                    raise ValueError(f"{x.name}: unknown driver '{x.driver}'")
        if self.active_recipe not in self.recipes:
            raise ValueError(f"active_recipe '{self.active_recipe}' not in recipes")
        for side_name in ("upstream", "downstream"):
            side: HandshakeSide = getattr(self.handshake, side_name)
            if "hw" in side.mode and (side.driver is None or side.driver not in dnames):
                raise ValueError(f"handshake.{side_name}: hw mode needs a valid driver")
            if "mqtt" in side.mode and not side.module_id:
                raise ValueError(f"handshake.{side_name}: mqtt mode needs module_id")
        return self

    # convenience -------------------------------------------------------
    def sensor_pos_mm(self, s: SensorCfg) -> float | None:
        """Position of a point sensor along the belt (None for non-positional roles)."""
        if s.role not in POSITION_ROLES:
            return None
        if s.pos_mm is not None:
            return min(float(s.pos_mm), float(self.module.length_mm))
        if s.role == SensorRole.entry:
            return 0.0
        if s.role == SensorRole.exit:
            return float(self.module.length_mm)
        if s.role == SensorRole.divert:
            return self.divert_pos_mm()
        return self.module.length_mm / 2

    def divert_pos_mm(self) -> float:
        """Where diverted items leave the main line (mm from the entry end)."""
        L = float(self.module.length_mm)
        for a in self.actuators:
            if a.kind == "diverter" and a.pos_mm is not None:
                return min(float(a.pos_mm), L)
        if self.module.type == "tilt":
            n = max(4, min(20, round(L / 350)))
            return L - L / n / 2          # centre of the last tray
        return L * 0.66

    @property
    def has_diverter(self) -> bool:
        return any(a.kind == "diverter" for a in self.actuators)

    def sensors_by_role(self, role: SensorRole) -> list[SensorCfg]:
        return [s for s in self.sensors if s.role == role]

    @property
    def recipe(self) -> Recipe:
        return self.recipes[self.active_recipe]
