# 아키텍처

## 프로세스 구성 (Raspberry Pi 5)
| 프로세스 | 실행 | 역할 |
|---|---|---|
| `linkcnv-core` | docker (`core`) | FastAPI + 제어루프 + HAL. UI 정적 파일 서빙(:8080) |
| `mosquitto` | docker (`mqtt`) | 로컬 MQTT 브로커(:1883). Phase 2/3 연계용 |
| `linkcnv-updater` | 호스트 systemd | OTA. docker pull/compose up/rollback. unix socket으로 core와 통신 |

## core 내부
```
main.py (lifespan) ─┬─ Controller.start()  → build_drivers(profile) → Driver.open()
                    ├─ EventStore(sqlite)   ← on_event(kind, data) (state/alarm/command/config)
                    └─ Broadcast            → /ws/status 클라이언트

Controller._run()  [asyncio task, control_period_ms 마다]
   1. 명령 큐 drain → _handle(cmd)  (start/stop/reset/manual/auto/jog/set_do/release/recipe/sim)
   2. _cycle():
        _read_sensors() (디바운스, NC 반전) → _read_motors()
        안전: E-Stop → estop 상태 / overload, 모터 fault → fault 상태
        running: Sequencer.step(entry, exit, motor_running) → 모터·스토퍼 출력
        manual : 조그 지령 반영
        기타   : 모터 정지, estop/fault면 출력 OFF
```
- **단일 하드웨어 접근 경로**: API는 `Controller.send()`로 명령을 큐에 넣고 `Future`로 결과를 받음. 하드웨어를 직접 만지는 코드는 제어루프만.
- **HalError 5회 연속** → `HAL_IO` Fault. 드라이버 open 실패 → `HAL_OPEN` critical (Fault 상태로 부팅, UI에서 확인 가능).
- **워치독**: `loop_age_ms > watchdog_ms` 이면 `/api/health` 가 `ok:false` → docker HEALTHCHECK가 재시작, updater 가 OTA 실패 판정.

## 프로파일이 결정하는 것
모터 수/드라이버, 센서 채널과 **역할(entry/exit/estop/overload…)**, 액추에이터 종류(stopper/diverter…), 레시피(속도/방향/잼 타임아웃/축적), 핸드셰이크 배선. 시퀀서는 역할만 보고 동작하므로 벨트·롤러·분기 컨베이어 모두 같은 코드로 제어된다.

## 확장 포인트
- 새 I/O 버스: `hal/base.Driver` 상속 + `hal/registry.make_driver` 등록
- 새 동작 규칙: `control/sequencer.py` (Phase 2 `downstream_ready` 훅 이미 존재)
- 외부 연계: `northbound/` (MQTT/Modbus TCP 서버/로봇), `link/` (앞뒤 핸드셰이크)
