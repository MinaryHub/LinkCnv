<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/logo-wordmark-dark.svg">
  <img src="assets/logo-wordmark-light.svg" alt="LinkCnv" height="96">
</picture>

# LinkCnv — 컨베이어 단위 모듈 제어 소프트웨어

**컨베이어를 쉽게 설정하고 운전하는 라즈베리파이 제어 프로그램입니다.** 몇 가지만 고르면 설정과 배선표가 만들어지고, 터치 화면에서 시작·정지·속도를 다룹니다. 걸림이나 고장이 나면 조치 순서를 안내하고, 장비가 없어도 3D 시뮬레이션으로 미리 시험할 수 있습니다.

*Set up and run a conveyor from a Raspberry Pi: guided setup with a wiring table, a clear touch screen, step-by-step help when something jams, and a 3D simulation to try it without hardware.*

| 운전 | 3D 시뮬레이션 |
|---|---|
| ![운전 화면](screenshots/ko/01-run.png) | ![3D 시뮬레이션](screenshots/ko/02-3d-simulation.png) |
| **문제 해결 안내** | **쉬운 설정** |
| ![걸림 조치 안내](screenshots/ko/03-problem-guide.png) | ![쉬운 설정](screenshots/ko/04-easy-setup.png) |

더 많은 화면은 [screenshots](screenshots/README.md), 앱 등록용 문구와 로고는 [docs/app-listing.md](docs/app-listing.md) 에 있습니다.

라즈베리파이 5급 저가 하드웨어에서 **컨베이어 한 대(단위 모듈)** 를 제어하고, 이 모듈들을 앞/뒤로 연결해 물류 라인을 구성하기 위한 소프트웨어입니다.
컨베이어 구조(벨트/롤러/분기 등)는 코드가 아닌 **프로파일(설정)** 로 정의하므로, 어떤 컨베이어든 웹 UI에서 설정·조작할 수 있습니다.

```
UI(React) ── HTTP/WS ── linkcnv-core(FastAPI, 제어루프) ── HAL ── GPIO / RS485 Modbus RTU / Modbus TCP
                                │
                       MQTT · REST · Modbus TCP 서버  ←→  앞/뒤 컨베이어 · 상위(WMS/MES/PLC) · 로봇
                                │
                       OTA updater(호스트 systemd) ── 서명된 매니페스트 · 자동 롤백
```

## 쉬운 조작 — 여기서 시작하세요
1. **설정**: `쉬운 설정` 메뉴에서 컨베이어 종류 → 크기·속도 → 연결 방법을 고르면 나머지(채널, NC 접점, 디바운스, 걸림 감지 시간)는 자동으로 채워지고 **배선표**가 나옵니다. 적용 후 `시운전 점검`에서 센서와 회전 방향을 하나씩 확인합니다. (`POST /api/config/wizard`)
2. **운전**: `운전` 화면에 지금 상태와 다음에 할 일이 문장으로 나옵니다. **시작 / 정지**는 항상 같은 자리에 있고, 다른 화면에서는 위쪽 막대에 있습니다. 속도는 천천히·보통·빠르게 또는 −/+ 로 바로 조절합니다(레시피는 바뀌지 않음).
3. **문제 해결**: 걸림·고장·비상정지 때 원인과 조치 순서를 보여 주고, 센서로 확인되는 항목은 자동으로 체크됩니다. `조치 완료 · 다시 준비` 는 알람만 해제하며 **저절로 움직이지 않습니다**.
4. **수동 조작**: 누르고 있는 동안만 움직입니다. 손을 떼거나 화면이 꺼지거나 통신이 끊기면 0.7초 안에 멈춥니다(`ttl_ms`).

## 기능 (Phase 1 ~ 4 — 현재)
- 상태기계: `init → idle → running → jam/fault → idle`, `manual`, 최우선 `estop`
- 시퀀서: 입구/출구 센서 기반 이송, 잼 감지(이송 타임아웃·출구 막힘), 축적(출구 정지·스토퍼), 방출 지연, 무부하 정지
- HAL 플러그인: `sim`(시뮬레이션), `gpio`(Pi GPIO HAT), `modbus_rtu`(RS485 인버터/BLDC), `modbus_tcp`(리모트 I/O)
- 웹 UI(터치패널용): 대시보드(실시간 컨베이어 뷰·제어), 수동 조작(조그/출력), 프로파일 편집기(폼/JSON, 템플릿), 알람/이벤트 로그, OTA
- 안전: E-Stop(NC) 최우선 정지, 오버로드 입력, 모터 폴트, I/O 버스 오류 → Fault, 워치독
- REST + WebSocket API, SQLite 이벤트 로그
- **앞/뒤 컨베이어 연계(Phase 2)**: Ready/Busy 핸드셰이크를 하드와이어 I/O·MQTT·둘 다로 지원, 하류 미준비 시 출구 홀드, 상류 BUSY 시 자동 운전, 캐리어(이송물) ID 전달, 인계 타임아웃 경고, MQTT `discovery` 로 이웃 자동 탐색, `cmd`/`status`/`alarm` 토픽
- **상위/로봇 연계(Phase 3)**: Modbus TCP 서버(PLC용 코일/레지스터 맵, 기본 :5020), 로봇 픽/플레이스 게이트웨이(`robot/request`·`done`·`place`, REST 동등 API), 라인 뷰(브로커의 모든 모듈을 체인으로 정렬)와 라인 일괄 운전/정지/리셋, 순차 플릿 OTA
- **확장(Phase 4)**: CANopen(CiA 402/401)·EtherCAT(CoE, pysoem) 드라이버, OPC UA 서버(asyncua, 변수+Start/Stop/Reset 메서드), 역할 기반 접근제어(PIN → viewer/operator/admin, 기본 비활성), UI 다국어(한국어/English), 진단·예지(모터 전류/속도 트렌드, 베이스라인 z-score 이상 감지 → `PREDICTIVE_*` 경고)
- **쉬운 설정**: 센서는 역할 버튼(입구/출구/중간/E-Stop/과부하…)이나 "추천 센서 세트"로 추가 — NC·디바운스·센서 종류·설치 위치 기본값 자동, 채널 자동 배정, 실시간 값 표시. 모터는 종류(인버터/BLDC/릴레이/PWM/MDR 모터롤러/서보 CiA402/시뮬)를 고르면 필요한 칸만 표시하고 제조사 예시 레지스터 맵 적용, 감속비·풀리 지름으로 이송 속도(m/min) 계산. 저장 전 "설정 점검"(E-Stop NO 배선, 채널 중복, 레지스터 누락 등)
- **모터 아날로그 제어**: 인버터 AI 로 0~10V / 2~10V / 0~5V / 1~5V / 4~20mA / 0~20mA 속도 지령(PWM→0~10V 보드, I²C DAC GP8403·MCP4725, Modbus 리모트 I/O AO), 최소 속도·반전, 인버터 AO 피드백(ADS1115·MCP3008·Modbus AI → Hz/A/rpm, 4~20mA 단선 경고). [하드웨어 문서](docs/hardware.md)
- **3D 뷰포트 설정 편집**(개발자): `3D 뷰` → `🛠 설정 편집` — 구성요소(모듈·센서·모터·스토퍼·경광등)를 클릭해 선택하고 우측 인스펙터에서 편집, 센서를 드래그해 설치 위치 지정, ▶ 핸들로 길이/폭 조절, 역할 버튼 후 벨트를 클릭해 센서 배치, 실시간 설정 점검 후 저장
- **개발자 / 운영자 권한 분리**: 뷰어(보기) < 운영자(운전·정지·리셋·레시피·알람 확인·수동 조작) < 개발자(설정·3D 편집·시뮬레이션·OTA). 프로파일 → 접근 권한에서 PIN 인증을 켜고 PIN 지정, UI 는 권한에 따라 탭·버튼을 숨김/비활성, API 가 최종 강제
- **3D 시뮬레이션**(`3D 시뮬` 탭, three.js): 벨트/롤러·센서 빔·스토퍼·경광등·E-Stop 를 실시간 표시, 벨트를 클릭해 크기별 가상 물품 올리기/제거, 자동 투입, 축적·잼·고장 재현. 실기 프로파일에서는 디지털 트윈(센서·모터 상태)으로 동작
- 버전 관리: 설정은 저장할 때마다 기록되어 비교·되돌리기·내보내기가 가능하고, 프로그램은 이 장비에서 쓴 버전으로 전환 가능
- OTA: Docker 이미지 태그 전환, ed25519 서명 매니페스트, 헬스체크 실패 시 자동 롤백, 전원 차단 복구

## 빠른 시작 (개발 PC, 시뮬레이션)
```bash
# 백엔드
cd core && python3 -m venv .venv && .venv/bin/pip install -e ".[dev]"
.venv/bin/python -m linkcnv.main --port 8080        # http://localhost:8080  (ui/dist 있으면 UI 포함 서빙)
.venv/bin/python -m pytest -q                        # 테스트

# 프론트엔드(개발 모드, /api·/ws 는 8080 으로 프록시)
cd ui && pnpm install && pnpm dev                    # http://localhost:5173
pnpm build                                           # -> ui/dist (core 가 정적 서빙)

# 또는 도커로 한 번에
docker compose up --build                            # http://localhost:8080
```
**두 모듈 연결 데모(브로커 없이, 한 PC에서):**
```bash
export LINKCNV_MQTT_INMEMORY=1   # 같은 프로세스 안에서만 유효 → 아래처럼 실제 브로커 사용 권장
# 실제 브로커: docker run -d -p 1883:1883 eclipse-mosquitto:2 mosquitto -c /mosquitto-no-auth.conf
LINKCNV_DATA=/tmp/A LINKCNV_DEFAULT_PROFILE=line_sim_A.yaml .venv/bin/python -m linkcnv.main --port 8080 &
LINKCNV_DATA=/tmp/B LINKCNV_DEFAULT_PROFILE=line_sim_B.yaml .venv/bin/python -m linkcnv.main --port 8081 &
# A(8080)에서 운전 → 물품 투입 → 출구 도달 시 BUSY → B(8081) 자동 운전, 캐리어 ID 전달
```

첫 실행 시 `profiles/belt_1motor_sim.yaml` 이 활성 프로파일로 복사됩니다(`~/.linkcnv/profile.yaml`). 대시보드의 "물품 투입" 버튼으로 이송을 시뮬레이션할 수 있습니다.

## 내려받기 — Windows · Linux · Android
[릴리스 페이지](https://github.com/MinaryHub/LinkCnv/releases/latest)에서 받습니다. 자세한 내용은 [docs/apps.md](docs/apps.md).
| 기기 | 파일 | 쓰임 |
|---|---|---|
| Windows 10/11 | `LinkCnv-Setup-….exe` | PC에서 연습·설정, Modbus TCP / RS485 로 직접 제어 |
| Linux PC | `linkcnv_…_amd64.deb` 또는 `….tar.gz` | 위와 같음 |
| Android 8 이상 | `LinkCnv-…-android.apk` | 라즈베리파이나 PC에 연결하는 조작 화면 |
| 라즈베리파이 | 아래 설치 명령 | 현장 제어기 (GPIO, 자동 시작, 원격 업데이트) |

## 라즈베리파이 설치
```bash
git clone https://github.com/MinaryHub/LinkCnv && cd LinkCnv
sudo ./deploy/install.sh ghcr.io/minaryhub/linkcnv 0.6.0
# UI: http://<pi-ip>:8080  /  http://linkcnv-<serial>.local:8080
```
설치 후 UI → 프로파일 → 템플릿 `belt_1motor_gpio_rtu.yaml` 을 불러와 GPIO 핀·RS485 포트·인버터 레지스터 맵을 현장에 맞게 수정하고 저장합니다.
OTA 사용 시 `/etc/linkcnv/ota_pub.key`(공개키)와 `/etc/linkcnv/updater.env`(매니페스트 URL)를 설정합니다. 자세한 내용은 [docs/ota.md](docs/ota.md).

## 저장소 구조
| 경로 | 내용 |
|---|---|
| `core/linkcnv/config` | 프로파일 스키마(pydantic)·로더 |
| `core/linkcnv/hal` | 드라이버 추상화 + sim/gpio/modbus |
| `core/linkcnv/control` | 상태기계·시퀀서·알람·컨트롤러(제어루프) |
| `core/linkcnv/api` | REST/WS 라우터 |
| `core/linkcnv/store` | SQLite 이벤트 로그 |
| `core/linkcnv/link`, `northbound` | Phase 2/3 (앞뒤 연계, 상위/로봇) |
| `ui/` | React + Vite + Tailwind UI (글꼴 Pretendard, SIL OFL 1.1 내장) |
| `updater/` | OTA 에이전트, 매니페스트 서명 툴 |
| `deploy/` | Dockerfile, compose, systemd, install.sh |
| `profiles/` | 컨베이어 프로파일 템플릿 |
| `apps/` | Windows·Linux 프로그램 묶기, Android 앱 |
| `docs/` | 아키텍처·프로토콜·하드웨어·OTA 문서 |

## 로드맵
- ~~Phase 2 앞/뒤 연계~~ 완료 (mDNS는 install.sh 의 avahi 호스트명 `linkcnv-<serial>.local` 로 대체)
- ~~Phase 3 상위/로봇 연계 + 라인 구성 + 플릿 OTA~~ 완료
- ~~Phase 4~~ 완료 (EtherCAT/CANopen은 하드웨어 검증 필요)

문서: [아키텍처](docs/architecture.md) · [API/프로토콜](docs/protocol.md) · [하드웨어 배선](docs/hardware.md) · [OTA](docs/ota.md) · [Windows·Linux·Android 앱](docs/apps.md)
