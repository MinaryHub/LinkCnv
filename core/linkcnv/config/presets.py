"""Setup catalogue for the profile editor: sensor roles, sensor sets and motor types.

The UI reads this (GET /api/config/presets) so that a technician can
  * pick a sensor *role* (entry/exit/E-Stop...) and get sane defaults
    (NC contact, debounce, sensor kind, mounting position),
  * apply a recommended sensor set for the conveyor type in one click,
  * pick a motor *type* (inverter, BLDC, relay, MDR, servo...) and see only
    the fields that type needs, with vendor register-map examples.

`lint_profile()` returns human-readable warnings/errors for a profile
(missing E-Stop, NO E-Stop contact, duplicate channels, motor/driver
mismatch...) without rejecting it - schema validation stays the hard gate.

NOTE: vendor register maps are *examples* of common layouts. Always verify
against the drive manual of the exact model/firmware before running.
"""
from __future__ import annotations

from typing import Any

from pydantic import ValidationError

from .schema import Profile

# --------------------------------------------------------------------- sensors
SENSOR_KINDS: list[dict[str, str]] = [
    {"id": "photo_eye", "label": "광전센서 (투과/확산)", "label_en": "Photo-eye"},
    {"id": "reflector", "label": "반사판형 광전센서", "label_en": "Retro-reflective"},
    {"id": "proximity", "label": "근접센서", "label_en": "Proximity"},
    {"id": "limit_switch", "label": "리밋 스위치", "label_en": "Limit switch"},
    {"id": "push_button", "label": "푸시 버튼", "label_en": "Push button"},
    {"id": "safety", "label": "안전 회로 (E-Stop/안전릴레이)", "label_en": "Safety circuit"},
    {"id": "thermal", "label": "열동/과부하 계전기 접점", "label_en": "Thermal/overload contact"},
    {"id": "generic", "label": "기타", "label_en": "Other"},
]

SENSOR_ROLES: list[dict[str, Any]] = [
    {"id": "entry", "label": "입구 감지", "label_en": "Entry",
     "desc": "물품이 컨베이어에 들어오는 순간을 감지합니다. 이송 추적·잼 타이머의 시작점입니다.",
     "kind": "photo_eye", "nc": False, "debounce_ms": 20, "position": "start", "required": True},
    {"id": "exit", "label": "출구 감지", "label_en": "Exit",
     "desc": "물품이 끝단에 도착했는지 감지합니다. 축적·방출·하류 인계의 기준입니다.",
     "kind": "photo_eye", "nc": False, "debounce_ms": 20, "position": "end", "required": True},
    {"id": "mid", "label": "중간 감지", "label_en": "Mid",
     "desc": "긴 컨베이어/존 축적에서 중간 위치의 물품 유무를 감지합니다.",
     "kind": "photo_eye", "nc": False, "debounce_ms": 20, "position": "middle", "required": False},
    {"id": "accel", "label": "가속 구간 시작", "label_en": "Accel zone",
     "desc": "이 센서를 지난 물품은 레시피의 가속 속도로 이송합니다 (존 속도 제어).",
     "kind": "photo_eye", "nc": False, "debounce_ms": 20, "position": "middle", "required": False},
    {"id": "decel", "label": "감속 구간 시작", "label_en": "Decel zone",
     "desc": "이 센서를 지난 물품은 레시피의 감속 속도로 이송합니다 (출구 정지 전 충격 완화).",
     "kind": "photo_eye", "nc": False, "debounce_ms": 20, "position": "middle", "required": False},
    {"id": "divert", "label": "분기 위치", "label_en": "Divert point",
     "desc": "분기기/틸트 트레이 위치의 물품 감지. 물품별 직진/분기 결정이 여기서 적용됩니다.",
     "kind": "photo_eye", "nc": False, "debounce_ms": 20, "position": "divert", "required": False},
    {"id": "estop", "label": "비상정지 (E-Stop)", "label_en": "E-Stop",
     "desc": "최우선 정지 입력. 단선 시에도 정지하도록 반드시 NC(B접점)로 배선합니다.",
     "kind": "safety", "nc": True, "debounce_ms": 5, "position": None, "required": True},
    {"id": "overload", "label": "과부하/모터 이상", "label_en": "Overload",
     "desc": "열동계전기·인버터 이상 출력. 활성 시 즉시 고장(Fault) 처리합니다. NC 권장.",
     "kind": "thermal", "nc": True, "debounce_ms": 50, "position": None, "required": False},
    {"id": "home", "label": "원점/위치 확인", "label_en": "Home",
     "desc": "리프트·스토퍼·분기 암의 원점(위치) 확인용 리밋 스위치입니다.",
     "kind": "limit_switch", "nc": False, "debounce_ms": 20, "position": None, "required": False},
    {"id": "generic", "label": "일반 입력", "label_en": "Generic",
     "desc": "제어 로직에 쓰이지 않는 모니터링용 입력입니다.",
     "kind": "generic", "nc": False, "debounce_ms": 20, "position": None, "required": False},
]

# recommended sensor sets per conveyor type: (name, role)
SENSOR_SETS: dict[str, list[tuple[str, str]]] = {
    "belt": [("in_pe", "entry"), ("out_pe", "exit"), ("estop", "estop"), ("ovl", "overload")],
    "roller": [("in_pe", "entry"), ("mid_pe", "mid"), ("out_pe", "exit"), ("estop", "estop")],
    "chain": [("in_pe", "entry"), ("out_pe", "exit"), ("estop", "estop"), ("ovl", "overload")],
    "diverter": [("in_pe", "entry"), ("div_pe", "divert"), ("out_pe", "exit"), ("arm_home", "home"),
                 ("estop", "estop")],
    "lift": [("in_pe", "entry"), ("out_pe", "exit"), ("lift_home", "home"), ("estop", "estop")],
    "tilt": [("in_pe", "entry"), ("div_pe", "divert"), ("out_pe", "exit"), ("estop", "estop")],
    "custom": [("in_pe", "entry"), ("out_pe", "exit"), ("estop", "estop")],
}

# --------------------------------------------------------------------- motors
_INV_REGS = ["cmd", "freq", "out_freq", "current", "status", "fault_code", "fault_mask",
             "current_scale", "reset"]

MOTOR_TYPES: list[dict[str, Any]] = [
    {
        "id": "inverter", "label": "인버터 + 3상 유도전동기", "label_en": "VFD + induction motor",
        "desc": "가장 일반적인 벨트/체인 구동. RS485(Modbus RTU) 또는 Modbus TCP로 운전·주파수 지령.",
        "drivers": ["modbus_rtu", "modbus_tcp"],
        "fields": ["addr", "max_hz", "max_rpm", "freq_scale", "accel_ms", "decel_ms", "regs", "cmd_words"],
        "reg_keys": _INV_REGS,
        "defaults": {"addr": 1, "max_hz": 60, "max_rpm": 1750, "freq_scale": 100, "accel_ms": 1000,
                     "decel_ms": 1000, "reversible": True, "gear_ratio": 30, "pulley_dia_mm": 100},
        "vendors": [
            {"id": "ls_is7", "label": "LS 계열 (iS7 형식) 예시",
             "values": {"freq_scale": 100,
                        "regs": {"cmd": 0x0006, "freq": 0x0005, "status": 0x000E, "out_freq": 0x000A,
                                 "current": 0x0008, "fault_code": 0x000F, "current_scale": 10,
                                 "fault_mask": 0x0008},
                        "cmd_words": {"fwd": 2, "rev": 4, "stop": 1, "reset": 8}}},
            {"id": "delta", "label": "Delta (VFD/C2000 계열) 예시",
             "values": {"freq_scale": 100,
                        "regs": {"cmd": 0x2000, "freq": 0x2001, "reset": 0x2002, "fault_code": 0x2100,
                                 "out_freq": 0x2103, "current": 0x2104, "current_scale": 100},
                        "cmd_words": {"fwd": 0x12, "rev": 0x22, "stop": 0x01, "reset": 0x02}}},
            {"id": "manual", "label": "직접 입력 (매뉴얼 참조)",
             "values": {"regs": {}, "cmd_words": {"fwd": 1, "rev": 2, "stop": 5, "reset": 7}}},
        ],
    },
    {
        "id": "analog", "label": "인버터 아날로그 제어 (0~10V / 4~20mA)", "label_en": "VFD analog reference (0-10V / 4-20mA)",
        "desc": "운전·방향은 접점(DO)으로, 속도는 아날로그 신호로 인버터 AI 단자에 지령. 출력: PWM→0~10V 보드, I²C DAC(MCP4725/GP8403), Modbus 리모트 I/O AO. 인버터 AO(출력 주파수/전류)를 피드백으로 읽을 수 있습니다.",
        "drivers": ["gpio", "modbus_tcp", "modbus_rtu", "sim"],
        "fields": ["run_do", "dir_do", "max_hz", "max_rpm", "analog", "feedback"],
        "reg_keys": [],
        "defaults": {"max_hz": 60, "max_rpm": 1750, "reversible": True, "gear_ratio": 30, "pulley_dia_mm": 100,
                     "accel_ms": 1000, "decel_ms": 1000,
                     "analog": {"device": "pwm", "channel": 18, "signal": "0-10V", "device_max": 10.0,
                                "raw_max": 4095, "min_speed_pct": 0, "invert": False},
                     "feedback": []},
        "vendors": [],
    },
    {
        "id": "bldc", "label": "BLDC 모터 + 드라이버", "label_en": "BLDC motor + driver",
        "desc": "소형·고효율 컨베이어. Modbus로 속도(rpm) 지령 — max_hz 칸을 최대 rpm, freq_scale=1 로 사용합니다.",
        "drivers": ["modbus_rtu", "modbus_tcp"],
        "fields": ["addr", "max_hz", "max_rpm", "freq_scale", "accel_ms", "decel_ms", "regs", "cmd_words"],
        "reg_keys": _INV_REGS,
        "defaults": {"addr": 1, "max_hz": 3000, "max_rpm": 3000, "freq_scale": 1, "accel_ms": 500,
                     "decel_ms": 500, "reversible": True, "gear_ratio": 30, "pulley_dia_mm": 80},
        "vendors": [
            {"id": "manual", "label": "직접 입력 (매뉴얼 참조)",
             "values": {"regs": {}, "cmd_words": {"fwd": 1, "rev": 2, "stop": 0, "reset": 4}}},
        ],
    },
    {
        "id": "gpio_relay", "label": "릴레이 직입 (정속 AC/DC 모터)", "label_en": "Relay on/off (fixed speed)",
        "desc": "전자접촉기/릴레이로 ON/OFF만 하는 정속 모터. 운전 DO + (가역 시) 방향 DO.",
        "drivers": ["gpio", "modbus_tcp", "sim"],
        "fields": ["run_do", "dir_do", "max_rpm"],
        "reg_keys": [],
        "defaults": {"max_rpm": 1750, "reversible": False, "gear_ratio": 30, "pulley_dia_mm": 100},
        "vendors": [],
    },
    {
        "id": "gpio_pwm", "label": "릴레이 + 아날로그 속도지령 (PWM→0~10V)", "label_en": "Relay + PWM speed ref",
        "desc": "운전/방향은 DO, 속도는 PWM→0~10V 변환 보드로 인버터 아날로그 입력에 지령.",
        "drivers": ["gpio"],
        "fields": ["run_do", "dir_do", "pwm_ch", "max_hz", "max_rpm"],
        "reg_keys": [],
        "defaults": {"max_hz": 60, "max_rpm": 1750, "reversible": True, "gear_ratio": 30, "pulley_dia_mm": 100},
        "vendors": [],
    },
    {
        "id": "mdr", "label": "MDR 모터롤러 (24V DC)", "label_en": "Motor-driven roller (24V)",
        "desc": "롤러 컨베이어 존 구동용 모터 내장 롤러. 컨트롤 카드의 RUN/DIR 입력 + 속도(PWM/아날로그).",
        "drivers": ["gpio", "modbus_tcp"],
        "fields": ["run_do", "dir_do", "pwm_ch", "max_rpm"],
        "reg_keys": [],
        "defaults": {"max_rpm": 4000, "reversible": True, "gear_ratio": 20, "pulley_dia_mm": 50,
                     "accel_ms": 200, "decel_ms": 200},
        "vendors": [],
    },
    {
        "id": "servo", "label": "서보/스테핑 드라이브 (CiA 402)", "label_en": "Servo drive (CiA 402)",
        "desc": "CANopen 또는 EtherCAT 서보. 속도 모드(mode 3)로 구동, 정밀 위치결정·인덱싱 컨베이어용.",
        "drivers": ["canopen", "ethercat"],
        "fields": ["addr", "max_rpm", "accel_ms", "decel_ms", "regs"],
        "reg_keys": ["mode", "velocity_scale", "rated_current_a"],
        "defaults": {"addr": 1, "max_rpm": 3000, "accel_ms": 300, "decel_ms": 300, "reversible": True,
                     "gear_ratio": 10, "pulley_dia_mm": 60,
                     "regs": {"mode": 3, "velocity_scale": 1, "rated_current_a": 2.0}},
        "vendors": [],
    },
    {
        "id": "sim", "label": "시뮬레이션 모터", "label_en": "Simulated motor",
        "desc": "하드웨어 없이 동작 확인용. 3D 시뮬레이션에서 물품이 실제 속도로 이동합니다.",
        "drivers": ["sim"],
        "fields": ["max_hz", "max_rpm"],
        "reg_keys": [],
        "defaults": {"max_hz": 60, "max_rpm": 1750, "reversible": True, "gear_ratio": 30, "pulley_dia_mm": 100},
        "vendors": [],
    },
]

_MOTOR_BY_ID = {m["id"]: m for m in MOTOR_TYPES}


# analog output / input devices: which driver kinds can host them + sensible defaults
ANALOG_OUT_DEVICES: list[dict[str, Any]] = [
    {"id": "pwm", "label": "PWM → 0~10V 변환 보드 (GPIO)", "drivers": ["gpio"],
     "defaults": {"channel": 18, "device_max": 10.0, "raw_max": 4095},
     "hint": "channel = BCM 핀. 하드웨어 PWM 핀(12/13/18/19) 권장. device_max = 변환 보드 최대 출력(V 또는 mA)."},
    {"id": "gp8403", "label": "GP8403 I²C DAC 0~10V 2채널 (GPIO/I²C)", "drivers": ["gpio"],
     "defaults": {"channel": 0, "device_max": 10.0, "raw_max": 4095, "i2c_bus": 1, "i2c_addr": 0x5F},
     "hint": "channel 0/1, I²C 주소는 보드 점퍼 확인(DFRobot 기본 0x5F). device_max 10 → 0~10V 레인지, 5 이하 → 0~5V."},
    {"id": "mcp4725", "label": "MCP4725 I²C DAC (+ 신호변환 보드)", "drivers": ["gpio"],
     "defaults": {"channel": 0, "device_max": 10.0, "raw_max": 4095, "i2c_bus": 1, "i2c_addr": 0x60},
     "hint": "칩 자체는 0~VDD. 0~10V/4~20mA 는 증폭·변환 보드 출력 최대값을 device_max 로."},
    {"id": "modbus_ao", "label": "Modbus 리모트 I/O 아날로그 출력(AO)", "drivers": ["modbus_tcp", "modbus_rtu"],
     "defaults": {"channel": 0, "device_max": 10.0, "raw_max": 4095},
     "hint": "channel = AO 홀딩 레지스터 주소, raw_max = 풀스케일 값(모듈 매뉴얼: 4095/10000/27648 등)."},
    {"id": "sim", "label": "시뮬레이션", "drivers": ["sim"], "defaults": {"channel": 0, "device_max": 10.0}, "hint": ""},
]
ANALOG_IN_DEVICES: list[dict[str, Any]] = [
    {"id": "modbus_ai", "label": "Modbus 리모트 I/O 아날로그 입력(AI)", "drivers": ["modbus_tcp", "modbus_rtu"],
     "defaults": {"channel": 0, "device_max": 10.0, "raw_max": 4095},
     "hint": "channel = AI 입력 레지스터 주소(FC4), raw_max = 풀스케일 값."},
    {"id": "ads1115", "label": "ADS1115 I²C ADC (분압 필요)", "drivers": ["gpio"],
     "defaults": {"channel": 0, "device_max": 10.0, "i2c_bus": 1, "i2c_addr": 0x48},
     "hint": "ADC 풀스케일 4.096V. 0~10V 는 분압해서 입력하고, ADC 풀스케일에 해당하는 신호값을 device_max 로."},
    {"id": "mcp3008", "label": "MCP3008 SPI ADC (분압 필요)", "drivers": ["gpio"],
     "defaults": {"channel": 0, "device_max": 10.0},
     "hint": "Vref 풀스케일에 해당하는 신호값을 device_max 로. unit = SPI CE 번호(0/1)."},
    {"id": "sim", "label": "시뮬레이션", "drivers": ["sim"], "defaults": {"channel": 0, "device_max": 10.0}, "hint": ""},
]
ANALOG_SIGNALS = ["0-10V", "2-10V", "0-5V", "1-5V", "4-20mA", "0-20mA"]


def catalogue() -> dict:
    return {"sensor_roles": SENSOR_ROLES, "sensor_kinds": SENSOR_KINDS,
            "sensor_sets": {k: [{"name": n, "role": r} for n, r in v] for k, v in SENSOR_SETS.items()},
            "motor_types": MOTOR_TYPES,
            "analog": {"out_devices": ANALOG_OUT_DEVICES, "in_devices": ANALOG_IN_DEVICES,
                       "signals": ANALOG_SIGNALS}}


# --------------------------------------------------------------------- lint
def _issue(level: str, path: str, msg: str, msg_en: str | None = None) -> dict:
    return {"level": level, "path": path, "msg": msg, **({"msg_en": msg_en} if msg_en else {})}


def lint_profile(raw: dict | Profile) -> list[dict]:
    """Return a list of {level: error|warning|info, path, msg}. Never raises."""
    if isinstance(raw, Profile):
        p = raw
    else:
        try:
            p = Profile.model_validate(raw)
        except ValidationError as e:
            return [_issue("error", ".".join(str(x) for x in err["loc"]) or "profile", err["msg"])
                    for err in e.errors()]
    out: list[dict] = []
    kinds = {d.name: d.kind.value for d in p.drivers}
    roles = {s.role.value for s in p.sensors}
    length = float(p.module.length_mm)

    # --- sensors
    if p.module.type in ("belt", "roller", "chain", "custom"):
        for r in ("entry", "exit"):
            if r not in roles:
                out.append(_issue("warning", "sensors",
                                  f"'{r}' 역할 센서가 없습니다 - 이송 추적/잼 감지가 제한됩니다."))
    if "estop" not in roles:
        out.append(_issue("warning", "sensors", "E-Stop 센서가 없습니다. 실제 설비에는 반드시 필요합니다."))
    for i, s in enumerate(p.sensors):
        if s.role.value == "estop" and not s.nc:
            out.append(_issue("error", f"sensors.{i}.nc",
                              f"{s.name}: E-Stop은 NC(B접점)여야 단선 시에도 정지합니다."))
        if s.pos_mm is not None and not (0 <= s.pos_mm <= length):
            out.append(_issue("warning", f"sensors.{i}.pos_mm",
                              f"{s.name}: 위치 {s.pos_mm}mm 가 컨베이어 길이(0~{int(length)}) 밖입니다."))
        if s.debounce_ms > 200:
            out.append(_issue("info", f"sensors.{i}.debounce_ms",
                              f"{s.name}: 디바운스 {s.debounce_ms}ms 는 길어 응답이 느려질 수 있습니다."))

    # --- access control
    au = p.auth
    if au.enabled:
        if au.operator_pin == au.developer_pin:
            out.append(_issue("error", "auth", "운영자 PIN 과 개발자 PIN 이 같습니다 - 모두 개발자로 로그인됩니다."))
        if (au.operator_pin, au.developer_pin) == ("1234", "9999"):
            out.append(_issue("warning", "auth", "기본 PIN(1234/9999)을 사용 중입니다. 현장 설치 전에 변경하세요."))
        for k in ("operator_pin", "developer_pin"):
            v = getattr(au, k)
            if v != "••••" and (not v.isdigit() or not 4 <= len(v) <= 8):
                out.append(_issue("error", f"auth.{k}", f"{k}: 4~8자리 숫자여야 터치 키패드로 입력할 수 있습니다."))

    # --- channel collisions (per driver)
    di_use: dict[tuple[str, int], list[str]] = {}
    do_use: dict[tuple[str, int], list[str]] = {}
    for s in p.sensors:
        di_use.setdefault((s.driver, s.di), []).append(f"센서 {s.name}")
    for a in p.actuators:
        do_use.setdefault((a.driver, a.do), []).append(f"액추에이터 {a.name}")
    for m in p.motors:
        for attr in ("run_do", "dir_do", "pwm_ch"):
            ch = getattr(m, attr)
            if ch is not None and kinds.get(m.driver) in ("gpio", "sim", "modbus_tcp"):
                do_use.setdefault((m.driver, ch), []).append(f"모터 {m.name}.{attr}")
    for side in ("upstream", "downstream"):
        h = getattr(p.handshake, side)
        if "hw" in h.mode and h.driver:
            for attr in ("ready_di", "busy_di"):
                if getattr(h, attr) is not None:
                    di_use.setdefault((h.driver, getattr(h, attr)), []).append(f"{side}.{attr}")
            for attr in ("ready_do", "busy_do"):
                if getattr(h, attr) is not None:
                    do_use.setdefault((h.driver, getattr(h, attr)), []).append(f"{side}.{attr}")
    # GPIO pins are one pool: the same pin can't be an input and an output
    for m in p.motors:
        if m.analog is not None and m.analog.device == "pwm":
            do_use.setdefault((m.analog.driver or m.driver, m.analog.channel), []).append(
                f"모터 {m.name} PWM")
    for key in di_use.keys() & do_use.keys():
        if kinds.get(key[0]) == "gpio":
            out.append(_issue("error", "sensors", f"GPIO {key[1]} 핀이 입력과 출력에 함께 쓰였습니다 → "
                                                  f"{', '.join(di_use[key] + do_use[key])}"))
    for (drv, ch), users in di_use.items():
        if len(users) > 1:
            out.append(_issue("error", "sensors", f"입력 채널 중복 {drv}:DI{ch} → {', '.join(users)}"))
    for (drv, ch), users in do_use.items():
        if len(users) > 1:
            out.append(_issue("error", "actuators", f"출력 채널 중복 {drv}:DO{ch} → {', '.join(users)}"))

    # --- motors
    if not p.motors:
        out.append(_issue("warning", "motors", "모터가 없습니다."))
    for i, m in enumerate(p.motors):
        dk = kinds.get(m.driver)
        mt = _MOTOR_BY_ID.get(m.type or "")
        if mt and dk and dk not in mt["drivers"]:
            out.append(_issue("warning", f"motors.{i}.driver",
                              f"{m.name}: '{mt['label']}' 은(는) 보통 {', '.join(mt['drivers'])} 드라이버를 씁니다 "
                              f"(현재 {dk})."))
        if dk == "gpio" and m.run_do is None:
            out.append(_issue("error", f"motors.{i}.run_do", f"{m.name}: GPIO 모터는 운전 DO(run_do)가 필요합니다."))
        if dk in ("modbus_rtu", "modbus_tcp") and m.type in ("gpio_relay", "mdr") and m.run_do is None:
            out.append(_issue("error", f"motors.{i}.run_do", f"{m.name}: 운전 DO(run_do)가 필요합니다."))
        if dk in ("modbus_rtu", "modbus_tcp") and m.type not in ("gpio_relay", "mdr", "analog") \
                and m.analog is None:
            for k in ("cmd", "freq"):
                if k not in m.regs:
                    out.append(_issue("error", f"motors.{i}.regs",
                                      f"{m.name}: Modbus 레지스터 '{k}' 주소가 필요합니다."))
            if "stop" not in m.cmd_words or "fwd" not in m.cmd_words:
                out.append(_issue("error", f"motors.{i}.cmd_words", f"{m.name}: 명령 워드 fwd/stop 이 필요합니다."))
        out.extend(_lint_analog(i, m, kinds))
        if p.recipe.direction == "rev" and not m.reversible:
            out.append(_issue("warning", f"motors.{i}.reversible",
                              f"{m.name}: 비가역 모터인데 활성 레시피가 역방향입니다."))
        v = m.surface_speed_mm_s()
        if v is not None:
            out.append(_issue("info", f"motors.{i}",
                              f"{m.name}: 최대 이송 속도 ≈ {v / 1000 * 60:.1f} m/min ({v:.0f} mm/s)",
                              f"{m.name}: top conveying speed ≈ {v / 1000 * 60:.1f} m/min ({v:.0f} mm/s)"))
            r = p.recipe
            if v > 0 and r.speed_pct > 0:
                travel_ms = length / (v * r.speed_pct / 100) * 1000
                if travel_ms * 1.5 > r.jam_timeout_ms:
                    out.append(_issue("warning", "recipes",
                                      f"잼 타임아웃 {r.jam_timeout_ms}ms 가 예상 이송시간 {travel_ms:.0f}ms 에 "
                                      f"비해 짧습니다 (권장 ≥ {travel_ms * 2:.0f}ms)."))
    return out


def _lint_analog(i: int, m, kinds: dict[str, str]) -> list[dict]:
    from ..hal.analog import SIGNALS
    out: list[dict] = []
    if m.type == "analog" and m.analog is None:
        out.append(_issue("error", f"motors.{i}.analog", f"{m.name}: 아날로그 출력 설정이 필요합니다."))
    for label, cfg, devs in ([("출력", m.analog, ANALOG_OUT_DEVICES)] if m.analog else []) + \
            [("피드백", fb, ANALOG_IN_DEVICES) for fb in m.feedback]:
        dname = cfg.driver or m.driver
        dk = kinds.get(dname)
        meta = next((d for d in devs if d["id"] == cfg.device), None)
        if meta and dk and dk not in meta["drivers"]:
            out.append(_issue("error", f"motors.{i}.analog",
                              f"{m.name}: 아날로그 {label} '{cfg.device}' 는 {'/'.join(meta['drivers'])} "
                              f"드라이버에서만 동작합니다 (현재 {dname}={dk})."))
        lo, hi, unit = SIGNALS[cfg.signal]
        if hi > cfg.device_max + 1e-9:
            out.append(_issue("error", f"motors.{i}.analog",
                              f"{m.name}: {label} 신호 {cfg.signal} 최대 {hi}{unit} 가 장치 최대 "
                              f"{cfg.device_max} 보다 큽니다."))
        if cfg.device == "pwm" and unit == "mA":
            out.append(_issue("info", f"motors.{i}.analog",
                              f"{m.name}: PWM 으로 {cfg.signal} 를 내려면 PWM→전류 변환 보드가 필요합니다."))
    if m.analog is not None:
        if m.run_do is None:
            out.append(_issue("error", f"motors.{i}.run_do",
                              f"{m.name}: 아날로그 제어는 인버터 운전 접점(run_do)이 필요합니다."))
        if m.reversible and m.dir_do is None:
            out.append(_issue("warning", f"motors.{i}.dir_do",
                              f"{m.name}: 가역 모터인데 방향 접점(dir_do)이 없습니다 - 역방향 지령이 무시됩니다."))
        if m.analog.device == "pwm" and m.pwm_ch is not None:
            out.append(_issue("warning", f"motors.{i}.pwm_ch",
                              f"{m.name}: pwm_ch 와 analog 출력이 함께 설정됨 - analog 가 사용됩니다."))
    return out
