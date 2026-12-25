/* Configuration changes in words: "sensors/in_pe/di" -> "센서 in_pe · DI 채널". */
import { recipeName, roleName, kindName, type Lang } from './guide'

const TOP: Record<string, [string, string]> = {
  module: ['컨베이어', 'Conveyor'], drivers: ['연결', 'Connection'], motors: ['모터', 'Motor'], sensors: ['센서', 'Sensor'], actuators: ['출력', 'Output'],
  recipes: ['작업 모드', 'Work mode'], handshake: ['앞/뒤 연계', 'Neighbour link'], mqtt: ['MQTT', 'MQTT'], northbound: ['상위 연계', 'Upper level'], diagnostics: ['진단', 'Diagnostics'],
  control_period_ms: ['제어 주기', 'Loop period'], watchdog_ms: ['응답 감시 시간', 'Watchdog'],
}
const FIELD: Record<string, [string, string, string?]> = {
  id: ['ID', 'ID'], name: ['이름', 'Name'], type: ['종류', 'Type'], kind: ['종류', 'Kind'], role: ['역할', 'Role'], length_mm: ['길이', 'Length', 'mm'], width_mm: ['폭', 'Width', 'mm'],
  driver: ['연결 장치', 'Driver'], di: ['입력 채널', 'Input channel'], do: ['출력 채널', 'Output channel'], nc: ['B접점(NC)', 'NC contact'], debounce_ms: ['흔들림 무시 시간', 'Debounce', 'ms'], pos_mm: ['위치', 'Position', 'mm'],
  speed_pct: ['속도', 'Speed', '%'], accel_speed_pct: ['가속 속도', 'Accel speed', '%'], decel_speed_pct: ['감속 속도', 'Decel speed', '%'], direction: ['방향', 'Direction'], jam_timeout_ms: ['걸림 감지 시간', 'Jam timeout', 'ms'],
  release_delay_ms: ['방출 지연', 'Release delay', 'ms'], stop_at_exit: ['출구에서 멈춤', 'Stop at exit'], idle_stop_ms: ['무부하 정지', 'Idle stop', 'ms'], divert_mode: ['분기 모드', 'Divert mode'],
  max_hz: ['최대 주파수', 'Max frequency', 'Hz'], max_rpm: ['최대 회전수', 'Max speed', 'rpm'], gear_ratio: ['감속비', 'Gear ratio'], pulley_dia_mm: ['풀리 지름', 'Pulley diameter', 'mm'], addr: ['주소', 'Address'], run_do: ['운전 출력', 'Run output'],
  dir_do: ['방향 출력', 'Direction output'], pwm_ch: ['PWM 채널', 'PWM channel'], reversible: ['역회전 허용', 'Reversible'], accel_ms: ['가속 시간', 'Accel time', 'ms'], decel_ms: ['감속 시간', 'Decel time', 'ms'], enabled: ['사용', 'Enabled'], port: ['포트', 'Port'],
  host: ['주소', 'Host'], mode: ['방식', 'Mode'], module_id: ['이웃 모듈', 'Neighbour'], default_on: ['시작할 때 켜기', 'On at start'], params: ['연결 정보', 'Parameters'], regs: ['레지스터', 'Registers'], cmd_words: ['명령 값', 'Command words'],
  analog: ['아날로그 지령', 'Analog reference'], feedback: ['아날로그 피드백', 'Analog feedback'], signal: ['신호 범위', 'Signal range'], device: ['장치', 'Device'], channel: ['채널', 'Channel'], auto_start: ['자동 시작', 'Auto start'],
  upstream: ['앞', 'Upstream'], downstream: ['뒤', 'Downstream'], modbus_server: ['Modbus 서버', 'Modbus server'], robot: ['로봇', 'Robot'], opcua: ['OPC UA', 'OPC UA'],
}
const L = (x: [string, string, string?], lang: Lang) => (lang === 'en' ? x[1] : x[0])

export function changeLabel(path: string, lang: Lang): { group: string; field: string } {
  const [top, ...rest] = path.split('/')
  const group = TOP[top] ? L(TOP[top], lang) : top
  const named = ['drivers', 'motors', 'sensors', 'actuators', 'recipes'].includes(top)
  const item = named ? rest.shift() : undefined
  const field = rest.map((k) => (FIELD[k] ? L(FIELD[k], lang) : k)).join(' · ')
  return { group: item ? `${group} ${top === 'recipes' ? recipeName(item, lang) : item}` : group, field }
}

export function changeValue(path: string, v: unknown, lang: Lang): string {
  const key = path.split('/').pop()!
  if (v == null || v === '') return lang === 'en' ? 'none' : '없음'
  if (typeof v === 'boolean') return lang === 'en' ? (v ? 'on' : 'off') : v ? '켬' : '끔'
  if (typeof v === 'object') return Object.entries(v as object).filter(([, x]) => x != null && typeof x !== 'object').slice(0, 4).map(([k, x]) => `${FIELD[k] ? L(FIELD[k], lang) : k} ${changeValue(k, x, lang)}`).join(', ') || JSON.stringify(v)
  if (key === 'direction') return lang === 'en' ? String(v) : v === 'rev' ? '뒤로' : '앞으로'
  if (key === 'role') return roleName(String(v), lang)
  if (key === 'kind') return kindName(String(v), lang)
  const unit = FIELD[key]?.[2]
  return unit ? `${v} ${unit}` : String(v)
}
