# 하드웨어 참조 구성 (라즈베리파이 5)

## BOM (예시, 최소 구성)
| 항목 | 예시 | 비고 |
|---|---|---|
| SBC | Raspberry Pi 5 (4GB) + 공식 전원 + 32GB A2 SD (또는 NVMe HAT) | Pi OS Lite 64bit |
| DI/DO HAT | 24V 절연 8DI/8DO 릴레이·포토커플러 HAT (또는 PCF8574/MCP23017 기반) | 센서·E-Stop·스토퍼·핸드셰이크 |
| RS485 | USB-RS485 어댑터(FTDI) 또는 RS485 HAT | 인버터/BLDC Modbus RTU |
| 모터 드라이브 | 범용 인버터(LS M100/iS7, Delta MS300) 또는 Modbus 지원 BLDC 롤러 드라이버 | 프로파일 `regs`로 맵 지정 |
| 센서 | 포토 센서 NPN 24V ×2(입구/출구) + E-Stop(NC 2접점) | |
| 터치패널(옵션) | 7~10" HDMI 터치 | 키오스크 브라우저 |
| 전원 | 24V SMPS, Pi용 5V/5A | |

## 기본 GPIO 매핑 (`profiles/belt_1motor_gpio_rtu.yaml`)
| BCM | 용도 | 프로파일 키 |
|---|---|---|
| 17 | 입구 포토센서 | `sensors[in_pe].di` |
| 27 | 출구 포토센서 | `sensors[out_pe].di` |
| 22 | E-Stop (NC, 정상=HIGH) | `sensors[estop].di, nc: true` |
| 23 | 오버로드/드라이브 폴트 입력 | `sensors[ovl].di` |
| 5 | 스토퍼 솔레노이드 | `actuators[stopper].do` |
| 6 | 운전 램프 | `actuators[lamp_run].do` |
| 12 / 16 | 상류 Ready 출력 / 상류 Busy 입력 | `handshake.upstream` |
| 20 / 21 | 하류 Ready 입력 / 하류 Busy 출력 | `handshake.downstream` |

HAT의 실제 핀 배치에 맞게 UI 프로파일 편집기에서 채널 번호만 바꾸면 된다. `gpio` 드라이버 params: `pull_up`(기본 true), `active_high`(릴레이 보드가 LOW 활성이면 false), `pwm_hz`.

## 인버터 Modbus RTU
- RS485 A/B, 종단 120Ω, 9600 8N1 기본(프로파일 `drivers[].params`).
- 프로파일 `motors[].regs`: `cmd`(운전 명령 워드), `freq`(주파수 지령), `status`, `out_freq`, `current`, `fault_code`, `current_scale`, `fault_mask`. `cmd_words`: fwd/rev/stop/reset 값. 매뉴얼의 통신 주소표를 그대로 옮긴다.
- 인버터 자체 파라미터: 운전지령/주파수지령 소스 = 통신(RS485), 통신 타임아웃 시 정지(Loss of communication → Free run/Decel stop) 반드시 설정 — 소프트웨어 워치독의 마지막 안전망.

## 안전 회로
E-Stop은 소프트웨어 입력(정지 상태 표시·리셋 요구)과 **별도로** 하드웨어 안전 릴레이로 인버터 전원/STO 입력을 직접 차단해야 한다. 소프트웨어는 보조 수단이며 안전 등급(ISO 13849)을 대체하지 않는다.

## GPIO 검증 절차
1. `sim` 프로파일로 UI 동작 확인 → 2. gpio 드라이버 + 루프백 보드(DO→DI 연결)로 수동조작 화면에서 출력 ON 시 입력 반응 확인 → 3. 인버터 단독: 수동 조그 정/역/속도, `/api/status` 의 `actual_hz`/`current_a` 확인 → 4. 센서 부착 후 자동 운전, 잼 타임아웃 튜닝 → 5. E-Stop 반응시간(제어주기 20ms + 디바운스 20ms ≈ <50ms) 확인.
