# API / 프로토콜

## REST (`/api`)
| Method | Path | 설명 |
|---|---|---|
| GET | `/status` | 전체 스냅샷(상태, 센서, 출력, 모터, 알람, 카운트, sim) |
| GET | `/health` | `{ok, version, loop_age_ms, state}` — 워치독/OTA 헬스체크 |
| POST | `/control/{start\|stop\|reset\|manual\|auto\|release}` | 상태 전이. 불가 시 409 |
| POST | `/control/jog` | `{motor?, direction, speed_pct, run}` (manual 전용) |
| POST | `/control/recipe` | `{name}` 활성 레시피 변경(저장됨) |
| POST | `/io/do/{name}` | `{value}` 수동 출력(manual 전용) |
| GET | `/alarms` · POST `/alarms/{code}/ack` | 활성 알람 |
| GET | `/events?kind=&limit=` | SQLite 이벤트 로그 |
| GET/PUT | `/config/profile` | 활성 프로파일 조회/저장(저장 시 컨트롤러 재시작, 422=검증 실패) |
| POST | `/config/profile/validate` | 저장 없이 검증 |
| GET | `/config/profiles` · `/config/profiles/{file}` | 템플릿 목록/내용 |
| GET | `/config/schema` | 프로파일 JSON Schema |
| POST | `/sim` | `{op: inject\|force_di\|fault\|estop\|snapshot, ...}` 시뮬레이션 전용 |
| GET/POST | `/ota/status` · `/ota/check` · `/ota/apply` · `/ota/rollback` | OTA |

## WebSocket `/ws/status`
10Hz 로 `{"type":"status","data":<snapshot>}`, 이벤트 발생 시 `{"type":"state"|"alarm"|"alarm_clear","data":...}`.

## 알람 코드
`ESTOP`(critical) · `JAM`(reason: transit_timeout | exit_blocked) · `OVERLOAD` · `MOTOR_<name>` · `HAL_IO` · `HAL_OPEN` · `LOOP`

## MQTT 토픽 (구현됨, 접두어 `linkcnv/<module_id>/`, 프로파일 `mqtt.base_topic`)
| 토픽 | 방향 | 페이로드 |
|---|---|---|
| `status` (retained) | pub | `{state, items_in_transit, alarms:[codes], counts, ready, busy, ts}` `mqtt.status_period_ms` 주기 |
| `cmd` | sub | `{"action":"start"\|"stop"\|"reset"\|"release"\|"manual"\|"auto"\|"recipe","name":...}` 결과는 이벤트 로그(`source: mqtt`) |
| `handshake/ready` (retained) | pub | `{"ready": bool, "module"}` — idle/running & (옵션)입구 비어있음 & 차단 알람 없음 |
| `handshake/busy` (retained) | pub | `{"busy": bool, "carrier": id, "module"}` — 출구 센서 ON(홀드 아님) ~ OFF + `hold_ms` |
| `carrier` | pub | 출구 통과 완료 시 `{"id", "from", "to", "ts"}` |
| `alarm` | pub | 알람 dict + `event: raise\|clear` |
| `robot/request` · `robot/done` | pub/sub | (Phase 3) 로봇 픽/플레이스 요청·완료 `{"slot":"exit","carrier":...}` |
| `linkcnv/discovery/<id>` (retained, LWT) | pub | `{"id","name","type","ip","port","online","upstream","downstream","ts"}` — 각 모듈이 구독해 `link.discovered` 로 노출, 라인 구성 툴이 수집 |

## 하드와이어 핸드셰이크 (구현됨, 모듈 간 4선 + 공통)
| 신호 | 방향(A→B: A 상류, B 하류) | 의미 |
|---|---|---|
| `B_READY` | B → A (A: `downstream.ready_di`, B: `upstream.ready_do`) | B가 물품 수신 가능(idle/running & 입구 비어있음 & 알람 없음) |
| `A_BUSY`  | A → B (A: `downstream.busy_do`, B: `upstream.busy_di`) | A가 물품을 방출 중(출구 센서 ON ~ OFF 후 `t_hold`) |

타이밍: A는 출구 도착 시 `B_READY` 확인 후 방출 시작 → `A_BUSY`=1 → 출구 센서 OFF 후 `t_hold`(기본 300ms) 유지 → `A_BUSY`=0.
B는 `A_BUSY` 상승 에지에서 모터 기동(idle_stop 상태라도), 입구 센서 감지 시 정상 이송. `A_BUSY` 후 `jam_timeout_ms` 내 입구 미감지 → `HANDOFF_TIMEOUT` 경고.
신호는 24V 릴레이/포토커플러, NPN 오픈컬렉터 권장. MQTT 모드에서는 동일 의미를 `handshake/*` 토픽으로 전달. `hw+mqtt` 이면 READY는 AND(보수적), BUSY는 OR(어느 쪽 에지든 기동).

구현 규칙(`core/linkcnv/link/handshake.py`):
- 하류 미준비(`downstream_ready()==False`)면 시퀀서가 출구에서 홀드(모터 정지·스토퍼 ON), 이때 BUSY는 내보내지 않음. 하류 없음(`mode: none`)이면 항상 READY로 간주.
- 상류 BUSY 상승 에지: 캐리어 ID를 큐에 넣고(`incoming_carriers`), `auto_start` 시 idle→running, 무부하 정지 해제. `handoff_timeout_ms` 내 입구 미감지 → `HANDOFF_TIMEOUT` 경고(운전 지속).
- 입구 감지 시 큐의 캐리어 ID가 이송물에 부여되고, 출구 통과 완료 시 `carrier` 토픽으로 하류에 전달. ID가 없으면 `C<ms>` 자동 생성.
- 프로파일 검증: `hw` 모드는 `driver` 필수, `mqtt` 모드는 `module_id` 필수.

## Modbus TCP 서버 맵 (Phase 3, PLC 연계, unit 1, port 5020)
| 영역 | 주소 | 내용 |
|---|---|---|
| Coils(FC5) | 0 start · 1 stop · 2 reset · 3 release · 4 manual · 5 auto | 명령(펄스) |
| Discrete In(FC2) | 0 running · 1 idle · 2 fault · 3 estop · 4 jam · 5 entry · 6 exit · 7 ready · 8 busy | 상태 |
| Holding(FC3/6) | 0 state(enum) · 1 speed_pct · 2 recipe idx · 3 alarm count · 4 items_in_transit · 10-11 in count(u32) · 12-13 out count(u32) | 데이터 |
