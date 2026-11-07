/* Lightweight i18n: source strings are Korean; t() maps to English when lang=en.
   Missing keys fall back to Korean, so new strings degrade gracefully. */
import { createContext, useContext, useEffect, useState } from 'react'

const EN: Record<string, string> = {
  '대시보드': 'Dashboard', '수동조작': 'Manual', '프로파일': 'Profile', '라인': 'Line',
  '알람/이벤트': 'Alarms', '업데이트': 'Update', '진단': 'Diagnostics',
  '컨트롤러 연결 중…': 'Connecting to controller…',
  // states
  '초기화': 'INIT', '대기': 'IDLE', '운전': 'RUN', '잼(끼임)': 'JAM', '고장': 'FAULT',
  '수동': 'MANUAL', '비상정지': 'E-STOP',
  // dashboard
  '모듈 상태': 'Module state', '정지': 'Stop', '리셋': 'Reset', '방출': 'Release',
  '레시피': 'Recipe', '속도': 'Speed', '방향': 'Direction', '잼 T/O': 'Jam T/O',
  '정': 'FWD', '역': 'REV', '컨베이어': 'Conveyor', '입고': 'In', '출고': 'Out',
  '이송 중': 'In transit', '잼': 'Jams', '시뮬레이션:': 'Simulation:',
  '+ 물품 투입': '+ Inject item', '모터 고장': 'Motor fault', 'E-Stop 누름': 'Press E-Stop',
  'E-Stop 해제': 'Release E-Stop', '센서 (DI)': 'Sensors (DI)', '출력 (DO)': 'Outputs (DO)',
  '모터': 'Motors', '지령': 'Cmd', '출력': 'Actual', '전류': 'Current', '모터 없음': 'No motors',
  '드라이버:': 'Drivers:', '가동': 'up', '분': 'min',
  '앞/뒤 컨베이어 연계': 'Neighbour link', 'MQTT 연결': 'MQTT connected', 'MQTT 미연결': 'MQTT offline',
  '인계 수신': 'handoffs in', '인계 송출': 'handoffs out', '타임아웃': 'timeouts',
  '상류 (앞)': 'Upstream', '하류 (뒤)': 'Downstream', '연결 없음': 'not linked',
  '상류 BUSY': 'UP BUSY', '내 READY': 'MY READY', '하류 READY': 'DOWN READY', '내 BUSY': 'MY BUSY',
  '캐리어:': 'Carriers:', '출구': 'exit', '네트워크 모듈:': 'Network modules:',
  '로봇 연계': 'Robot', '픽 요청 중:': 'Pick requested:', '(무기명)': '(unnamed)',
  '대기 중': 'idle', '플레이스 가능': 'Place ready', '픽': 'picks', '플레이스': 'places',
  '픽 완료 처리': 'Mark picked',
  // 3D view
  '컨베이어 벨트. 드래그해서 시점을 돌릴 수 있습니다.': 'Conveyor belt. Drag to rotate the view.',
  '벨트를 구동하는 모터(인버터). 출구 쪽 구동 롤러에 연결되어 있습니다.': 'Drive motor (inverter), coupled to the drive roller at the exit end.',
  '길이': 'Length', '폭': 'Width', '안 함': 'off', '상태': 'State', '센서': 'Sensor', '값': 'Value',
  '감지': 'detected', '없음': 'clear', '스토퍼': 'Stopper', '물품': 'Item', '위치': 'Position',
  '진행률': 'Progress', '현재 속도': 'Current speed', '가속 속도': 'Accel speed', '감속 속도': 'Decel speed',
  '정상 구간': 'Normal', '가속 구간': 'Accel zone', '감속 구간': 'Decel zone', '범위': 'Range',
  '동작 중': 'active', '위치(mm)': 'Position (mm)', '가속 속도 %': 'Accel speed %', '감속 속도 %': 'Decel speed %', '위': 'Top', '측면': 'Side', '드래그: 회전 · 더블클릭: 초기화': 'Drag: rotate · Double-click: reset',
  // conveyor types
  '벨트': 'Belt', '롤러': 'Roller', '체인': 'Chain', '틸트 트레이': 'Tilt tray', '분기': 'Divert', '리프트': 'Lift',
  '사용자 정의': 'Custom', '분기 암': 'Diverter arm', '직진': 'Straight', '리프트 상승': 'Lift up', '리프트 하강': 'Lift down',
  '알람 해제 + 컨베이어 위 물품 모두 제거': 'Clear alarms + remove all items from the conveyor',
  // routing
  '분기 투입': 'Inject → branch', '이 물품은 분기 라인으로 보냄': 'This item goes to the branch line',
  '레시피의 분기 모드대로 경로 결정': 'Route follows the recipe divert mode',
  '분기 제어': 'Routing', '분기 모드': 'Divert mode', '분기 위치': 'Divert point', '최근 분기': 'Last diverted',
  '다음 투입 물품 경로': 'Route of next item', '레시피대로': 'By recipe',
  '항상 직진': 'Always straight', '모두 분기': 'Divert all', '교대 (2개 중 1개)': 'Alternate (1 of 2)', 'ID 패턴': 'ID pattern', '지정 물품만': 'Flagged items only',
  '분기 동작에 필요한 I/O가 없습니다': 'Routing I/O is missing', '필요': 'Needed',
  'diverter 액추에이터(DO)': 'diverter actuator (DO)', 'divert 역할 센서(DI)': 'divert role sensor (DI)',
  '프로파일 → 모듈에서 "필요 I/O 추가"를 누르세요.': 'Use "Add required I/O" in Profile → Module.',
  '필요한 I/O가 빠져 있습니다': 'required I/O is missing', '필요 I/O 추가': 'Add required I/O',
  '분기 ID 패턴': 'Divert id pattern', '분기 유지(ms)': 'Divert hold (ms)', '분기 위치(mm)': 'Divert point (mm)', '폭(mm)': 'Width (mm)',
  '분기 라인': 'Branch', '경로': 'Route',
  '분기 암 출력(diverter)과 분기 위치 센서(divert)가 있어야 물품별로 직진/분기를 제어합니다.': 'A diverter output and a divert-point sensor are needed to route each item straight or to the branch.',
  '트레이 틸트 출력(diverter)과 틸트 위치 센서(divert)가 있어야 물품별로 배출을 제어합니다.': 'A tilt output (diverter) and a tilt-point sensor (divert) are needed to discharge items individually.',
  // lift
  '리프트 출력(lift)이 없습니다': 'No lift output', '리프트 출력 추가': 'Add lift output', '상승': 'Up', '하강': 'Down',
  '정지(대기) 상태에서 추가하세요': 'Stop the conveyor (idle) first',
  '운전 중에는 리프트를 움직일 수 없습니다. 정지 후 조작하세요.': 'The lift cannot move while running. Stop first.',
  '리프트 상승/하강 출력(lift)이 있어야 대시보드에서 리프트를 올리고 내릴 수 있습니다.': 'A lift output is needed to raise and lower the lift from the dashboard.',
  '리프트 출력 없음': 'No lift output', '▲ 리프트 상승': '▲ Lift up', '▼ 리프트 하강': '▼ Lift down',
  // redesign
  '운전 제어': 'Operation', '입출력': 'I/O', '시뮬레이션': 'Simulation', '물품 투입': 'Inject item',
  '변경됨': 'Modified', '변경 취소': 'Discard changes', '저장하지 않은 변경사항이 있습니다. "저장 & 적용"을 눌러야 컨트롤러와 대시보드(3D 포함)에 반영됩니다.': 'Unsaved changes. Press "Save & apply" to apply them to the controller and the dashboard (incl. 3D).', '추가': 'Add', '수동 모드 — 조그와 출력을 직접 조작합니다.': 'Manual mode — jog the motor and drive outputs directly.',
  '역방향': 'Reverse', '정방향': 'Forward', '누르는 동안': 'hold to run', '시뮬레이션: 강제 입력': 'Simulation: force input',
  '전체 운전': 'Start all', '전체 정지': 'Stop all',
  // manual
  '모드': 'Mode', '수동 조작': 'Manual control', '자동': 'Auto', '수동 진입': 'Enter manual',
  '자동 복귀': 'Back to auto', '수동 조작은 대기(idle) 상태에서 "수동 진입" 후 가능합니다.':
    'Manual control requires idle state, then "Enter manual".',
  '모터 조그': 'Motor jog', '◀ 역방향': '◀ Reverse', '정방향 ▶': 'Forward ▶',
  '연속 정방향': 'Run forward', '모터 정지': 'Stop motor', '상태:': 'State:',
  '액추에이터 (DO)': 'Actuators (DO)', '액추에이터 없음': 'No actuators',
  '강제 ON': 'Force ON', '해제': 'Clear',
  // profile
  '프로파일 편집': 'Profile editor',
  '컨베이어 구조·I/O·레시피를 설정합니다. 저장하면 컨트롤러가 재시작됩니다.':
    'Configure conveyor structure, I/O and recipes. Saving restarts the controller.',
  '템플릿 불러오기…': 'Load template…', '폼 보기': 'Form view', '저장 & 적용': 'Save & apply',
  '저장됨 ✓': 'Saved ✓', '운전/수동 중에는 저장할 수 없습니다. 먼저 정지하세요.':
    'Cannot save while running/manual. Stop first.',
  '모듈': 'Module', '이름': 'Name', '타입': 'Type', '길이(mm)': 'Length (mm)',
  '제어주기(ms)': 'Loop period (ms)', '워치독(ms)': 'Watchdog (ms)',
  '드라이버 (I/O 버스)': 'Drivers (I/O buses)', '+ 추가': '+ Add', '종류': 'Kind',
  '파라미터(JSON)': 'Params (JSON)', '드라이버': 'Driver', '주소/ID': 'Addr/ID',
  '최대 Hz': 'Max Hz', '레지스터 맵(JSON, MODBUS)': 'Register map (JSON, Modbus)',
  '명령 워드(JSON)': 'Command words (JSON)', 'DI 채널': 'DI ch', '역할': 'Role',
  'NC 접점': 'NC contact', '활성=LOW': 'active=LOW', '디바운스(ms)': 'Debounce (ms)',
  'DO 채널': 'DO ch', '앞/뒤 연계 (핸드셰이크)': 'Neighbour handshake',
  '상류(앞) 모드': 'Upstream mode', '하류(뒤) 모드': 'Downstream mode',
  '이웃 모듈 ID (mqtt)': 'Neighbour id (mqtt)', '드라이버 (hw)': 'Driver (hw)',
  'READY 출력 DO': 'READY out DO', 'BUSY 입력 DI': 'BUSY in DI',
  'READY 입력 DI': 'READY in DI', 'BUSY 출력 DO': 'BUSY out DO',
  '상류 BUSY 시 자동 운전': 'Auto start on upstream BUSY', '사용': 'on',
  'BUSY 유지(ms)': 'BUSY hold (ms)', '인계 타임아웃(ms)': 'Handoff timeout (ms)',
  'READY 조건: 입구 비어있음': 'READY requires entry clear', '필수': 'required',
  'MQTT (상위 연계 · 이웃 탐색)': 'MQTT (upper level · discovery)', '활성': 'enabled',
  '브로커 호스트': 'Broker host', '포트': 'Port', '토픽 접두어': 'Topic prefix',
  '사용자': 'Username', '비밀번호': 'Password',
  '상위 연계 (PLC · 로봇)': 'Upper level (PLC · Robot)', 'Modbus TCP 서버': 'Modbus TCP server',
  '로봇 게이트웨이': 'Robot gateway', '픽 타임아웃(ms)': 'Pick timeout (ms)',
  '속도 %': 'Speed %', '잼 타임아웃(ms)': 'Jam timeout (ms)', '방출 지연(ms)': 'Release delay (ms)',
  '출구 정지(축적)': 'Stop at exit (accumulate)', '무부하 정지(ms)': 'Idle stop (ms)', '기본': 'default',
  // alarms
  '활성 알람': 'Active alarms', '전체 리셋': 'Reset all', '알람 없음': 'No alarms',
  '확인': 'Ack', '이벤트 로그': 'Event log', '전체': 'all',
  // ota
  '소프트웨어 업데이트 (OTA)': 'Software update (OTA)', '현재 버전': 'Current version',
  '사용 가능 버전': 'Available version', '채널': 'Channel', '마지막 확인': 'Last check',
  '업데이트 확인': 'Check for update', '업데이트 적용': 'Apply update',
  '이전 버전으로 롤백': 'Roll back',
  // line
  '라인 전체 제어': 'Line control', '개 모듈': ' modules', '이 모듈:': 'this module:',
  '▶ 전체 운전': '▶ Start all', '■ 전체 정지': '■ Stop all', '↺ 전체 리셋': '↺ Reset all',
  '플릿 OTA (순차 롤아웃)': 'Fleet OTA (sequential rollout)', '진행 중:': 'running:',
  '전체 업데이트 시작': 'Start rollout',
  '라인 뷰를 사용할 수 없습니다. 프로파일에서 MQTT를 활성화하고 모든 모듈이 같은 브로커에 연결되어야 합니다.':
    'Line view unavailable. Enable MQTT in the profile; all modules must share a broker.',
  '상류→하류 순서로 한 모듈씩 업데이트하고, 새 버전 헬스체크 성공 후 다음으로 넘어갑니다. 실패한 모듈은 자체 롤백되고 롤아웃이 중단됩니다.':
    'Modules update one at a time, upstream to downstream; each must pass the health check on the new version before the next starts. A failed module rolls itself back and the rollout stops.',
  // diagnostics
  '모터 전류 트렌드': 'Motor current trend', '회전 속도': 'Speed', '샘플': 'samples',
  '이상 감지': 'anomaly', '베이스라인': 'baseline', '데이터 없음': 'No data yet — run the conveyor.',
  '표로 보기': 'Table view', '차트로 보기': 'Chart view', '시간': 'Time', '루프(ms)': 'Loop (ms)',
  // auth
  '로그인': 'Log in', '로그아웃': 'Log out', 'PIN 입력': 'Enter PIN',
  '운영자 또는 관리자 PIN을 입력하세요.': 'Enter the operator or admin PIN.',
  '지우기': 'Clear', '뷰어': 'viewer', '운영자': 'operator', '관리자': 'admin',
  '권한이 필요합니다': 'Permission required',
}

type Lang = 'ko' | 'en'
const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: (s: string) => string }>({
  lang: 'ko', setLang: () => {}, t: (s) => s,
})

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => {
    try { return (localStorage.getItem('linkcnv.lang') as Lang) || 'ko' } catch { return 'ko' }
  })
  const setLang = (l: Lang) => { setLangState(l); try { localStorage.setItem('linkcnv.lang', l) } catch { /* ignore */ } }
  const t = (s: string) => (lang === 'ko' ? s : EN[s] ?? s)
  useEffect(() => { document.documentElement.lang = lang }, [lang])
  return <Ctx.Provider value={{ lang, setLang, t }}>{children}</Ctx.Provider>
}

export function useI18n() { return useContext(Ctx) }
export function useT() { return useContext(Ctx).t }
