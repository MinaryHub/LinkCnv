/* Plain-language guidance: what is happening, what to do next, and what a message means.
   One place, both languages, so every screen explains things the same way. */
import type { Alarm, Snapshot } from './api'

export type Lang = 'ko' | 'en'
export type Step = { text: string; done?: boolean }
export type Guide = {
  tone: 'ready' | 'run' | 'wait' | 'warn' | 'stop' | 'manual'
  title: string
  desc?: string
  steps: Step[]
  action?: { do: 'reset' | 'auto' | 'release'; label: string }
}
const pick = (lang: Lang) => (ko: string, en: string) => (lang === 'en' ? en : ko)

/* ------------------------------------------------------------------ names */
const ROLE: Record<string, [string, string]> = {
  entry: ['입구 센서', 'Entry'], exit: ['출구 센서', 'Exit'], mid: ['중간 센서', 'Middle'], accel: ['가속 구간', 'Accel zone'],
  decel: ['감속 구간', 'Decel zone'], divert: ['분기 위치', 'Divert point'], estop: ['비상정지', 'E-Stop'],
  overload: ['과부하', 'Overload'], home: ['원점', 'Home'], generic: ['일반 입력', 'Input'],
}
const KIND: Record<string, [string, string]> = {
  stopper: ['스토퍼', 'Stopper'], lift: ['리프트', 'Lift'], diverter: ['분기 장치', 'Diverter'], lamp: ['표시등', 'Lamp'], generic: ['일반 출력', 'Output'],
}
const RECIPE: Record<string, [string, string]> = { default: ['기본', 'Normal'], slow: ['저속', 'Low speed'], accumulate: ['출구에서 멈춤', 'Stop at exit'] }
export const roleName = (r: string, lang: Lang) => (ROLE[r] ? pick(lang)(...ROLE[r]) : r)
export const kindName = (k: string, lang: Lang) => (KIND[k] ? pick(lang)(...KIND[k]) : k)
export const recipeName = (n: string, lang: Lang) => (RECIPE[n] ? pick(lang)(...RECIPE[n]) : n)

/* ------------------------------------------------------------------ alarms */
/** Title, cause and remedy of an alarm. `snap` ticks off steps that are already done. */
export function alarmHelp(a: Alarm, lang: Lang, snap?: Snapshot): { title: string; cause: string; steps: Step[] } {
  const L = pick(lang)
  const ready = (id: string) => snap?.readiness?.find((r) => r.id === id)?.ok
  const itemSensors = snap?.sensors.filter((s) => ['entry', 'exit', 'mid', 'divert'].includes(s.role)) ?? []
  const clear = snap ? itemSensors.every((s) => !s.value) : undefined
  const c = a.code
  if (c === 'ESTOP') return {
    title: L('비상정지 상태입니다', 'Emergency stop'), cause: L('비상정지 버튼이 눌렸거나 배선이 끊어졌습니다.', 'The E-Stop was pressed or its wiring is open.'),
    steps: [{ text: L('위험 요소가 없는지 확인하세요', 'Make sure the area is safe') },
      { text: L('비상정지 버튼을 돌리거나 당겨서 해제하세요', 'Twist or pull the E-Stop button to release it'), done: ready('estop') }],
  }
  if (c === 'JAM') {
    const atExit = a.detail?.reason === 'exit_blocked'
    return {
      title: L('물품이 걸렸습니다', 'An item is stuck'),
      cause: atExit ? L('출구 센서 앞의 물품이 빠져나가지 못했습니다.', 'The item at the exit did not leave.')
        : L('입구를 지난 물품이 시간 안에 출구에 도착하지 않았습니다.', 'An item passed the entry but did not reach the exit in time.'),
      steps: [{ text: atExit ? L('출구에 걸린 물품을 치우세요', 'Remove the item at the exit') : L('입구와 출구 사이에 걸린 물품을 치우세요', 'Remove the item stuck between entry and exit') },
        { text: L('벨트 위에 남은 물품을 모두 내리세요', 'Take the remaining items off the belt') },
        { text: L('센서 앞이 비었는지 확인하세요', 'Check that nothing blocks the sensors'), done: clear }],
    }
  }
  if (c === 'OVERLOAD') return {
    title: L('모터 과부하', 'Motor overload'), cause: L('과부하 계전기가 동작했습니다. 무거운 물품이나 끼임이 원인일 수 있습니다.', 'The overload relay tripped - too much load or something is jammed.'),
    steps: [{ text: L('끼인 물건이나 무거운 물품을 치우세요', 'Remove jammed or heavy items') },
      { text: L('모터가 식은 뒤 제어반의 과부하 계전기를 복귀시키세요', 'Let the motor cool, then reset the overload relay in the panel'), done: ready('overload') }],
  }
  if (c.startsWith('MOTOR_')) return {
    title: L('모터 드라이브 이상', 'Motor drive fault'), cause: L(`모터 ${c.slice(6)} 의 드라이브가 고장 신호를 보냈습니다. ${a.message.match(/code \S+/)?.[0]?.replace('code', '코드') ?? ''}`, a.message),
    steps: [{ text: L('드라이브 표시창의 고장 코드를 확인하세요', 'Read the fault code on the drive display') },
      { text: L('끼임·과열·전원 이상이 없는지 확인하세요', 'Check for jams, overheating or power problems') }],
  }
  if (c === 'HAL_IO' || c === 'HAL_OPEN') return {
    title: L('I/O 장치와 통신이 끊겼습니다', 'I/O device offline'), cause: L(`모터는 안전을 위해 정지했습니다. (${a.message})`, `Motors were stopped for safety. (${a.message})`),
    steps: [{ text: L('I/O 모듈과 드라이브의 전원을 확인하세요', 'Check power of the I/O modules and drive') },
      { text: L('통신 케이블이 빠지지 않았는지 확인하세요', 'Check the communication cable') }],
  }
  if (c.startsWith('AI_WIRE_')) return {
    title: L('아날로그 신호 이상', 'Analog signal lost'), cause: L('피드백 신호선이 끊어졌을 수 있습니다. 운전은 계속됩니다.', 'The feedback wire may be broken. Operation continues.'),
    steps: [{ text: L('드라이브 AO 단자의 배선을 확인하세요', 'Check the wiring at the drive AO terminal') }],
  }
  if (c === 'HANDOFF_TIMEOUT') return {
    title: L('앞 컨베이어의 물품이 오지 않습니다', 'Item did not arrive from upstream'), cause: L('앞 컨베이어가 보냈다고 알렸지만 입구 센서에 감지되지 않았습니다.', 'Upstream announced an item but the entry sensor never saw it.'),
    steps: [{ text: L('두 컨베이어 사이에 물품이 걸렸는지 확인하세요', 'Check for an item stuck between the conveyors') }],
  }
  if (c === 'ROBOT_TIMEOUT') return {
    title: L('로봇이 물품을 가져가지 않습니다', 'Robot did not pick the item'), cause: L('픽 요청 후 정해진 시간이 지났습니다.', 'The pick request timed out.'),
    steps: [{ text: L('로봇의 상태를 확인하세요', 'Check the robot') }],
  }
  if (c.startsWith('PREDICTIVE_')) return {
    title: L('모터 상태가 평소와 다릅니다', 'Motor behaves unusually'), cause: L('전류가 평소 범위를 벗어났습니다. 고장 전 점검을 권합니다.', 'The current is outside its normal range. Inspect before it fails.'),
    steps: [{ text: L('베어링·벨트 장력·이물질을 점검하세요', 'Inspect bearings, belt tension and debris') }],
  }
  if (c === 'LOOP') return {
    title: L('제어기 내부 오류', 'Controller error'), cause: a.message, steps: [{ text: L('리셋 후에도 반복되면 관리자에게 알리세요', 'If it returns after a reset, tell your administrator') }],
  }
  return { title: a.code, cause: a.message, steps: [] }
}

const SEV: Record<string, number> = { info: 0, warning: 1, error: 2, critical: 3 }
export const topAlarm = (s: Snapshot): Alarm | undefined => [...s.alarms].sort((a, b) => (SEV[b.severity] ?? 0) - (SEV[a.severity] ?? 0))[0]
export const isBlocking = (a: Alarm) => (SEV[a.severity] ?? 0) >= 2

/** Can "start" be pressed right now? */
export const canStart = (s: Snapshot) => s.state === 'idle' && (s.readiness ?? []).every((r) => r.ok || !r.blocking)

/* ------------------------------------------------------------------ what now? */
export function guideFor(s: Snapshot, lang: Lang): Guide {
  const L = pick(lang)
  const reset = { do: 'reset' as const, label: L('조치 완료 · 다시 준비', 'Done · get ready again') }
  const ds = s.readiness?.find((r) => r.id === 'downstream')
  if (s.state === 'estop' || s.state === 'fault' || s.state === 'jam') {
    const a = s.alarms.find((x) => (s.state === 'estop' ? x.code === 'ESTOP' : s.state === 'jam' ? x.code === 'JAM' : isBlocking(x))) ?? topAlarm(s)
    if (s.state === 'estop' && s.readiness?.find((r) => r.id === 'estop')?.ok) {
      return { tone: 'warn', title: L('비상정지가 해제되었습니다', 'E-Stop released'), desc: L('주변이 안전하면 다시 준비를 누르세요. 바로 움직이지는 않습니다.', 'If it is safe, press the button. Nothing moves yet.'), steps: [], action: reset }
    }
    if (a) {
      const h = alarmHelp(a, lang, s)
      return { tone: s.state === 'jam' ? 'warn' : 'stop', title: h.title, desc: h.cause, steps: h.steps, action: s.state === 'estop' ? undefined : reset }
    }
    return { tone: 'stop', title: L('정지 상태입니다', 'Stopped'), steps: [], action: reset }
  }
  if (s.state === 'manual') return {
    tone: 'manual', title: L('수동 모드입니다', 'Manual mode'), desc: L('자동 운전을 하려면 수동 모드를 끄세요.', 'Leave manual mode to run automatically.'), steps: [],
    action: { do: 'auto', label: L('수동 모드 끄기', 'Leave manual mode') },
  }
  if (s.state === 'running') {
    const n = s.items_in_transit + (s.exit_carrier ? 1 : 0)
    if (s.hold === 'downstream') return { tone: 'wait', title: L('다음 컨베이어를 기다리는 중', 'Waiting for the next conveyor'), desc: L('준비되면 자동으로 내보냅니다.', 'The item leaves automatically when it is ready.'), steps: [] }
    if (s.hold === 'stop_at_exit') return {
      tone: 'wait', title: L('출구에 물품이 기다리고 있습니다', 'An item is waiting at the exit'), desc: L('물품을 가져가거나, 버튼을 눌러 내보내세요.', 'Take it, or press the button to send it out.'), steps: [],
      action: { do: 'release', label: L('물품 내보내기', 'Send it out') },
    }
    const moving = s.motors.some((m) => m.running)
    if (!moving) return { tone: 'wait', title: L('물품을 기다리는 중', 'Waiting for items'), desc: L('물품이 들어오면 자동으로 움직입니다.', 'The belt starts when an item arrives.'), steps: [] }
    return { tone: 'run', title: L('운전 중', 'Running'), desc: n ? L(`물품 ${n}개를 옮기고 있습니다.`, `Moving ${n} item(s).`) : L('벨트가 비어 있습니다.', 'The belt is empty.'), steps: [] }
  }
  const missing = (s.readiness ?? []).filter((r) => !r.ok && r.blocking)
  if (missing.length) {
    const txt: Record<string, string> = {
      io: L(`I/O 장치 연결 안 됨 (${missing.find((m) => m.id === 'io')?.detail ?? ''})`, `I/O offline (${missing.find((m) => m.id === 'io')?.detail ?? ''})`),
      estop: L('비상정지 버튼을 해제하세요', 'Release the E-Stop'), overload: L('과부하 계전기를 복귀시키세요', 'Reset the overload relay'),
      motor: s.motors.length ? L('모터 이상을 해결하세요', 'Clear the motor fault') : L('모터가 설정되지 않았습니다', 'No motor configured'), alarms: L('알람을 해결하세요', 'Clear the alarms'),
    }
    return { tone: 'warn', title: L('아직 시작할 수 없습니다', 'Not ready yet'), steps: missing.map((m) => ({ text: txt[m.id] ?? m.id, done: false })), action: { do: 'reset', label: L('다시 확인', 'Check again') } }
  }
  return {
    tone: 'ready', title: L('시작할 준비가 되었습니다', 'Ready to start'),
    desc: ds && !ds.ok ? L('다음 컨베이어가 준비되지 않아, 물품은 출구에서 기다립니다.', 'The next conveyor is not ready: items will wait at the exit.') : L('시작 버튼을 누르면 컨베이어가 움직입니다.', 'The conveyor moves when you press Start.'), steps: [],
  }
}

/* ------------------------------------------------------------------ errors */
const ERR: [RegExp, string, string][] = [
  [/active alarms/, '알람을 먼저 해결한 뒤 "다시 준비"를 누르세요.', 'Clear the alarm first, then press reset.'],
  [/E-Stop still active/, '비상정지 버튼이 아직 눌려 있습니다. 버튼을 돌려서 해제하세요.', 'The E-Stop is still pressed. Release it first.'],
  [/I\/O not connected: (.*)/, 'I/O 장치에 연결할 수 없습니다: $1 — 전원과 케이블을 확인하세요.', 'I/O not connected: $1 - check power and cable.'],
  [/cannot start from/, '지금은 시작할 수 없습니다. 화면의 안내를 먼저 따라 주세요.', 'Cannot start now. Follow the instructions on screen.'],
  [/cannot enter manual/, '정지한 뒤에 수동 모드를 켤 수 있습니다.', 'Stop the conveyor before entering manual mode.'],
  [/(jog|manual output) only in manual/, '수동 모드에서만 움직일 수 있습니다.', 'Only possible in manual mode.'],
  [/lift only when stopped/, '정지 상태에서만 리프트를 움직일 수 있습니다.', 'Stop the conveyor before moving the lift.'],
  [/stop the conveyor before changing/, '운전 중에는 설정을 바꿀 수 없습니다. 먼저 정지하세요.', 'Stop the conveyor before changing the configuration.'],
  [/space occupied/, '그 자리에는 이미 물품이 있습니다.', 'There is already an item there.'],
  [/off the conveyor/, '컨베이어 밖입니다.', 'That is off the conveyor.'],
  [/wrong PIN/, 'PIN이 맞지 않습니다.', 'Wrong PIN.'],
  [/Failed to fetch|timed out|aborted|NetworkError|Load failed/, '컨트롤러와 연결이 끊겼습니다. 명령이 전달되지 않았습니다.', 'Connection lost. The command was not delivered.'],
]
export function friendlyError(msg: string, lang: Lang): string {
  for (const [re, ko, en] of ERR) {
    const m = msg.match(re)
    if (m) return (lang === 'en' ? en : ko).replace('$1', m[1] ?? '')
  }
  return msg
}

/* ------------------------------------------------------------------ event log */
const STATE: Record<string, [string, string]> = {
  init: ['초기화', 'starting up'], idle: ['대기', 'idle'], running: ['운전', 'running'], jam: ['걸림', 'jam'], fault: ['고장', 'fault'], manual: ['수동 모드', 'manual mode'], estop: ['비상정지', 'emergency stop'],
}
const CMD: Record<string, [string, string]> = {
  start: ['운전 시작', 'Start'], stop: ['정지', 'Stop'], reset: ['리셋', 'Reset'], manual: ['수동 모드 켜기', 'Manual on'], auto: ['수동 모드 끄기', 'Manual off'],
  release: ['물품 내보내기', 'Release'], recipe: ['작업 모드 변경', 'Change mode'], speed: ['속도 조절', 'Speed'],
}
const SRC: Record<string, string> = { mqtt: 'MQTT', modbus: 'PLC (Modbus)', opcua: 'OPC UA' }
export function eventText(kind: string, d: any, lang: Lang): string {
  const L = pick(lang)
  if (kind === 'state') return L('상태 → ', 'State → ') + (STATE[d.state] ? L(...STATE[d.state]) : d.state)
  if (kind === 'alarm') return alarmHelp(d, lang).title
  if (kind === 'alarm_clear') return L('해제: ', 'Cleared: ') + alarmHelp(d, lang).title
  if (kind === 'command') {
    const who = d.source ? ` · ${SRC[d.source] ?? d.source}` : ''
    const extra = d.action === 'speed' && d.result ? ` ${d.result.speed_pct}%` : ''
    return (CMD[d.action] ? L(...CMD[d.action]) : d.action) + extra + who + (d.error ? L(' (거부됨)', ' (refused)') : '')
  }
  if (kind === 'config') return L('설정이 저장되었습니다', 'Configuration saved')
  if (kind === 'system') return d.action === 'boot' ? L('제어기가 켜졌습니다', 'Controller started') : L('제어기가 꺼졌습니다', 'Controller stopped')
  return Object.values(d).filter((x) => typeof x !== 'object').join(' · ')
}
export const kindLabel = (k: string, lang: Lang) => {
  const m: Record<string, [string, string]> = { alarm: ['알람', 'Alarm'], alarm_clear: ['해제', 'Cleared'], state: ['상태', 'State'], command: ['조작', 'Command'], config: ['설정', 'Config'], system: ['시스템', 'System'], robot: ['로봇', 'Robot'] }
  return m[k] ? pick(lang)(...m[k]) : k
}
