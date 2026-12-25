# API / 프로토콜

## REST (`/api`)
| Method | Path | 설명 |
|---|---|---|
| GET | `/status` | 전체 스냅샷(상태, 센서, 출력, 모터, 알람, 카운트, sim) |
| GET | `/health` | `{ok, version, loop_age_ms, state}` — 워치독/OTA 헬스체크 |
| POST | `/control/{start\|stop\|reset\|manual\|auto\|release}` | 상태 전이. 불가 시 409 |
| POST | `/control/jog` | `{motor?, direction, speed_pct, run, ttl_ms?}` (manual 전용). `ttl_ms` 를 주면 그 시간 안에 다시 보내지 않을 때 모터가 멈춘다(데드맨) |
| POST | `/control/speed` | `{pct: 20~150}` 레시피 속도에 대한 실시간 배율(저장 안 됨, 레시피 변경 시 100%) |
| POST | `/control/recipe` | `{name}` 활성 레시피 변경(저장됨) |
| POST | `/io/do/{name}` | `{value}` 수동 출력(manual 전용) |
| GET | `/alarms` · POST `/alarms/{code}/ack` | 활성 알람 |
| GET | `/events?kind=&limit=` | SQLite 이벤트 로그 |
| GET/PUT | `/config/profile` | 활성 프로파일 조회/저장(저장 시 컨트롤러 재시작, 422=검증 실패) |
| GET | `/config/versions` · `/config/versions/{id}` | 설정 이력 / 한 버전의 내용·바뀐 점(`diff`)·지금과 다른 점(`restore_diff`). PIN·MQTT 비밀번호는 기록하지 않음 |
| PATCH | `/config/versions/{id}` | `{note, pinned}` — 이름, 고정(최근 200개가 넘어도 지우지 않음) |
| POST | `/config/versions/{id}/restore` | 이전 설정 적용(운전/수동 중 409). 현재 PIN·비밀번호·작업 모드는 유지되고 새 버전으로 기록 |
| POST | `/config/import` | 내보낸 설정 파일 적용(비밀값은 현재 값 유지) |
| POST | `/control/clear_counts` | 개수 초기화 |
| POST | `/config/profile/validate` | 저장 없이 검증 |
| GET | `/config/profiles` · `/config/profiles/{file}` | 템플릿 목록/내용 |
| POST | `/config/wizard` | 쉬운 설정 답변 → `{profile, wiring, notes, issues, speed}`. 저장하지 않음 |
| GET | `/config/schema` | 프로파일 JSON Schema |
| GET | `/config/presets` | 설정 카탈로그: 센서 역할(기본 NC/디바운스/위치)·센서 종류·컨베이어 타입별 추천 센서 세트·모터 종류(필요 필드, 레지스터 키, 제조사 예시 맵) |
| POST | `/config/profile/lint` | 저장 없이 설정 점검 → `{ok, issues:[{level: error\|warning\|info, path, msg}]}` (E-Stop NO 배선, 채널 중복, 모터/드라이버 불일치, 레지스터 누락, 잼 타임아웃 vs 예상 이송시간 등) |
| POST | `/sim` | 시뮬레이션 전용 (아래 표) |
| GET/POST | `/ota/status` · `/ota/check` · `/ota/apply` · `/ota/rollback` · `/ota/switch` `{tag}` | OTA (apply/rollback/switch 는 운전/수동 중 409) |

### `/sim` 동작 (`sim` 드라이버가 있는 프로파일에서만)
| op | 인자 | 설명 |
|---|---|---|
| `inject` | `id?, size?, length_mm?, width_mm?, height_mm?, weight_kg?, color?` | 입구(0mm)에 물품 투입. `id` 는 캐리어 ID 로 전달 |
| `place` | `pos_mm` + 위와 동일 | 임의 위치에 물품 올리기(물품 중심 기준). 겹치면 409 |
| `remove` / `clear` | `id` / - | 물품 제거 / 전체 제거 |
| `auto_feed` | `interval_ms` (0=중지), `size?` (`random`·`small`·`medium`·`large`·`tote`·`pallet`) | 입구가 비면 주기적으로 자동 투입 |
| `force_di` · `fault` · `estop` · `snapshot` | (기존) | 입력 강제, 모터 고장, 비상정지, 시뮬 상태 |

시뮬 물리: 첫 번째 모터 속도에 비례해 이동(`params.mm_per_s` 또는 모터 `max_rpm/gear_ratio·π·pulley_dia_mm`), 물품끼리 겹치지 않고 줄을 서며(축적), 스토퍼 ON 시 출구에서 정지, `position_mm` 이 있는(또는 입구/중간/출구) 센서는 물품이 그 위치를 덮을 때 ON, 적재 무게만큼 모터 전류 증가.

## 권한 (개발자 / 운영자)
프로파일 `auth.enabled=true` 이면 `POST /auth/login {pin}` 으로 받은 토큰을 `Authorization: Bearer <token>`(또는 `?token=`)으로 보낸다. 꺼져 있으면 모든 요청이 개발자 권한(벤치/시운전용). 기존 `admin_pin`·`admin` 역할은 `developer` 로 해석된다.

| 권한 | 최소 역할 | API |
|---|---|---|
| `view` | viewer | GET 전부, `/ws/status` (PIN·MQTT 비밀번호는 개발자 외에는 `••••` 로 가려짐) |
| `run` | operator | `/control/{start,stop,reset,release,manual,auto}`, `/control/recipe`, `/control/carrier`, `/alarms/{code}/ack`, `/line/{action}` |
| `manual` | operator | `/control/jog`, `/io/do/{name}` |
| `robot` | operator | `/robot/place`, `/robot/done` (로봇 클라이언트도 운영자 토큰 필요; MQTT 경로는 브로커 인증으로 보호) |
| `config` | developer | `PUT /config/profile` (`••••` 로 온 비밀값은 기존 값 유지) |
| `sim` | developer | `/sim` |
| `ota` | developer | `/ota/check·apply·rollback·switch`, `/line/ota/start` |

`GET /auth/me` → `{role, enabled, perms:[...]}`, `GET /auth/permissions` → 표 전체. Modbus TCP 서버·OPC UA·MQTT `cmd` 는 각 프로토콜/네트워크 수준에서 보호해야 한다(별도 인증 없음).

## WebSocket `/ws/status`
10Hz 로 `{"type":"status","data":<snapshot>}`, 이벤트 발생 시 `{"type":"state"|"alarm"|"alarm_clear","data":...}`.

### 스냅샷의 조작 보조 필드
`readiness`: 시작 전 점검 `[{id: io\|estop\|overload\|motor\|alarms\|downstream, ok, blocking, detail}]` · `hold`: 출구 대기 이유(`downstream`\|`stop_at_exit`\|`delay`\|null) · `speed`: `{override, effective_pct, adjustable}`

`stop` 은 어떤 상태에서도 받아들인다. `reset` 은 끊긴 I/O 를 다시 연결하며, 실패하면 409. 운전/수동 중 `PUT /config/profile` 은 409.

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
| `robot/request` (retained) | pub | 출구 홀드 시 `{"op":"pick","slot":"exit","carrier","module","ts"}`, 완료 시 `{"op":null}` |
| `robot/done` | sub | `{"carrier"}` — 홀드 해제(방출). 물리적 완료는 출구 센서 OFF 로 판정 |
| `robot/place` | sub | `{"carrier"}` — 플레이스 예약(+캐리어 ID 부여). 불가 시 `robot/place_rejected` 발행 |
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

## Modbus TCP 서버 맵 (구현됨, PLC 연계, 기본 unit 1 · port 5020, 프로파일 `northbound.modbus_server`)
| 영역 | 주소 | 내용 |
|---|---|---|
| Coils(FC5) | 0 start · 1 stop · 2 reset · 3 release · 4 manual · 5 auto | 명령. 서버가 실행 후 자동 클리어(펄스) |
| Discrete In(FC2) | 0 running · 1 idle · 2 fault · 3 estop · 4 jam · 5 entry · 6 exit · 7 ready · 8 busy | 상태 |
| Holding/Input(FC3/FC4) | 0 state(init0 idle1 running2 jam3 fault4 manual5 estop6) · 1 speed_pct · 2 recipe idx(이름 정렬) · 3 alarm count · 4 items_in_transit · 10-11 in count(u32 hi/lo) · 12-13 out count(u32) | 100ms 주기 갱신 |


## 라인 / 플릿 REST (모든 모듈이 라인 마스터 가능, MQTT 필요)
| Method | Path | 설명 |
|---|---|---|
| GET | `/api/line` | 브로커의 모든 모듈: discovery+status 병합, `chains` = 상류→하류 정렬 |
| POST | `/api/line/{start\|stop\|reset\|release}` | `{targets?: [id]}` — 각 모듈 `cmd` 토픽으로 발행(생략 시 전체) |
| GET | `/api/line/ota/status` | 플릿 롤아웃 상태(로그·모듈별 결과) |
| POST | `/api/line/ota/start` | `{targets?}` — 체인 순서대로 각 모듈 REST OTA check→apply→새 버전 헬스 확인. 실패 시 중단(해당 모듈은 자체 롤백) |

## 로봇 REST
| Method | Path | 설명 |
|---|---|---|
| GET | `/api/robot/task` | 현재 픽 요청/통계 (`northbound.robot.enabled` 필요) |
| GET | `/api/robot/place_ready` | `{ready}` — idle/running & 입구 비어있음 & 인계 수신 없음 & 차단 알람 없음 |
| POST | `/api/robot/place` | `{carrier?}` 플레이스 예약(다음 입구 감지 물품에 ID 부여) |
| POST | `/api/robot/done` | `{carrier?}` 픽 완료 ack(출구 홀드 해제) |


## OPC UA (구현됨, `northbound.opcua`, 기본 opc.tcp://<ip>:4840/linkcnv/)
ns=2(`http://linkcnv.local`), Objects/LinkCnv 아래:
`State, Recipe, ItemsInTransit, CountIn/Out/Jams, AlarmCount, Sensors/<name>, Motors/<name>/{Running,SpeedPct,ActualHz,CurrentA,Fault}` (200ms 갱신, 읽기 전용) + 메서드 `Start() Stop() Reset() Release()` → Boolean.

## 인증 (`auth`, 기본 비활성)
- `POST /api/auth/login {pin}` → `{token, role}` (HMAC 서명, `token_ttl_min`), `GET /api/auth/me`
- 역할: viewer(조회) < operator(운전/조그/레시피/캐리어/라인 제어) < admin(프로파일 저장, OTA 적용/롤백, 플릿 OTA)
- 비활성 시 모든 요청이 admin으로 처리(벤치/테스트 편의). 활성 시 토큰 없는 쓰기 요청은 403.

## 진단 (`diagnostics`)
- `GET /api/metrics/{motor}?minutes=&source=ram|db` → `{columns:[ts,current_a,hz,running], data, diag}`
- 1초 샘플(RAM 링버퍼 2시간) + N번째마다 SQLite `metrics` 저장(`retention_hours` 보존)
- 운전 중 속도 버킷(10% 단위)별 전류 베이스라인(Welford) 학습, z-score ≥ `current_zscore`가 `current_sustain_s` 지속되면 `PREDICTIVE_<motor>` 경고(warning) — 베어링 마모·장력 이상 조기 감지 용도

## CANopen / EtherCAT (드라이버 kind: `canopen`, `ethercat`)
- 모터: CiA 402 velocity mode. 공용 로직 `hal/cia402.py`(statusword 해석, 기동 시퀀스 controlword) — 단위테스트 완료.
- `motors[].regs`: `{mode: 3, velocity_scale, rated_current_a}`. CANopen `addr`=node id, EtherCAT `addr`=슬레이브 위치(1부터).
- I/O: CiA 401 스타일 노드(`io_node`/`io_slave`, `di_index`/`do_index`, 8ch/서브인덱스).
- 설치: `pip install 'linkcnv[can]'` (python-can+canopen) / `'linkcnv[ethercat]'` (pysoem, CAP_NET_RAW 필요). **실기 하드웨어 검증 필수** — SDO 주기 통신 기반이므로 고밀도 라인은 PDO 최적화 여지 있음.
