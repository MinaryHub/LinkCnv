export type Snapshot = {
  version?: string
  counts_since?: number
  last_hour?: number
  module: { id: string; name: string; type: string; length_mm: number; width_mm: number }
  state: 'init' | 'idle' | 'running' | 'jam' | 'fault' | 'manual' | 'estop'
  recipe: string
  recipe_cfg: Record<string, unknown>
  sensors: { name: string; role: string; kind?: string | null; di?: number; driver?: string; pos_mm?: number | null; value: boolean | null }[]
  readiness?: { id: string; ok: boolean; blocking: boolean; detail: string }[]
  hold?: 'downstream' | 'stop_at_exit' | 'delay' | null
  speed?: { override: number; effective_pct: number; adjustable: boolean }
  zone?: 'normal' | 'accel' | 'decel'
  divert?: { enabled: boolean; has_sensor: boolean; pos_mm: number; mode: string; pending: boolean | null; active: boolean; last: string | null }
  outputs: { name: string; kind: string; value: boolean }[]
  motors: { name: string; type: string | null; surface_mm_s: number | null; running: boolean; direction: string; speed_pct: number; actual_hz: number; current_a: number; fault: boolean; fault_code: number; raw: Record<string, any> }[]
  alarms: Alarm[]
  counts: { in: number; out: number; jams: number; divert?: number }
  items_in_transit: number
  loop_ms: number
  loop_age_ms: number
  uptime_s: number
  drivers: Record<string, boolean>
  link: {
    mqtt: boolean
    upstream: { mode: string; id: string | null; busy: boolean; ready_out: boolean; seen: number | null }
    downstream: { mode: string; id: string | null; ready: boolean; busy_out: boolean; seen: number | null }
    incoming_carriers: string[]
    stats: { handoffs_in: number; handoffs_out: number; handoff_timeouts: number }
    discovered: Record<string, { name?: string; type?: string; ip?: string; online?: boolean; upstream?: string | null; downstream?: string | null; seen: number }>
  } | null
  diag: Record<string, { last_z: number; anomaly: boolean; samples: number; baselines: Record<string, { n: number; mean: number; std: number }>; last: { ts: number; current_a: number; hz: number; running: boolean } | null }>
  auth_enabled: boolean
  robot: { enabled: boolean; task: { op: string; carrier: string | null } | null; place_ready: boolean; stats: { picks: number; places: number; timeouts: number } } | null
  modbus_server: { port: number; unit: number } | null
  carriers: string[]
  routes?: boolean[]
  exit_carrier: string | null
  sim: SimSnap | null
  ts: number
}
export type Alarm = { code: string; message: string; severity: string; ts: number; active: boolean; acked: boolean; detail?: Record<string, any> }
export type Profile = Record<string, any>
export type SimItem = { id: string; pos_mm: number; len_mm: number; width_mm: number; height_mm: number; weight_kg: number; color: string; branch_mm?: number | null }
export type ItemSize = { len_mm: number; width_mm: number; height_mm: number; weight_kg: number; color: string }
export type SimSnap = {
  items: SimItem[]; length_mm: number; mm_per_s: number; released: number; diverted?: number; branch_len_mm?: number; forced_di: Record<string, boolean>
  stopper: boolean; auto_feed_ms: number; auto_feed_size: string; sizes: Record<string, ItemSize>
}
export type LintIssue = { level: 'error' | 'warning' | 'info'; path: string; msg: string; msg_en?: string }
export type SensorRoleMeta = { id: string; label: string; label_en: string; desc: string; kind: string; nc: boolean; debounce_ms: number; position: 'start' | 'end' | 'middle' | 'divert' | null; required: boolean }
export type MotorTypeMeta = {
  id: string; label: string; label_en: string; desc: string; drivers: string[]; fields: string[]; reg_keys: string[]
  defaults: Record<string, any>; vendors: { id: string; label: string; values: Record<string, any> }[]
}
export type WizardResult = {
  ok: boolean; profile: Profile; issues: LintIssue[]; notes: string[]
  wiring: { what: string; where: string; name: string }[]
  speed: { pct: number; m_min: number; max_m_min: number }
}
export type ConfigVersion = { id: number; ts: number; source: string; role: string | null; note: string; pinned: boolean; changes: number; hash: string }
export type ConfigChange = { path: string; op: 'add' | 'remove' | 'change'; before: unknown; after: unknown }
export type ConfigVersionDetail = ConfigVersion & { data: Profile; previous: number | null; diff: ConfigChange[]; restore_diff: ConfigChange[] }
export type AnalogDeviceMeta = { id: string; label: string; drivers: string[]; defaults: Record<string, any>; hint: string }
export type Presets = {
  sensor_roles: SensorRoleMeta[]; sensor_kinds: { id: string; label: string; label_en: string }[]
  sensor_sets: Record<string, { name: string; role: string }[]>; motor_types: MotorTypeMeta[]
  analog: { out_devices: AnalogDeviceMeta[]; in_devices: AnalogDeviceMeta[]; signals: string[] }
  serial_ports: string[]; gpio: boolean
}

let _token: string | null = null
export function setToken(t: string | null) { _token = t }

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (_token) headers['Authorization'] = `Bearer ${_token}`
  // a command that can't be delivered must fail visibly, not hang
  const signal = AbortSignal.timeout(url.startsWith('/api/control') ? 5000 : 20000)
  const r = await fetch(url, { method, headers, signal, body: body !== undefined ? JSON.stringify(body) : undefined })
  if (!r.ok) {
    let msg = r.statusText
    try { const j = await r.json(); msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail) } catch { /* ignore */ }
    throw new Error(msg)
  }
  return r.json()
}

export const api = {
  status: () => req<Snapshot>('GET', '/api/status'),
  control: (a: 'start' | 'stop' | 'reset' | 'manual' | 'auto' | 'release') => req('POST', `/api/control/${a}`),
  jog: (b: { motor?: string; direction: string; speed_pct: number; run: boolean; ttl_ms?: number }) => req('POST', '/api/control/jog', b),
  recipe: (name: string) => req('POST', '/api/control/recipe', { name }),
  lift: (up: boolean) => req('POST', '/api/control/lift', { up }),
  route: (divert: boolean | null) => req('POST', '/api/control/route', { divert }),
  speed: (pct: number) => req('POST', '/api/control/speed', { pct }),
  wizard: (a: Record<string, unknown>) => req<WizardResult>('POST', '/api/config/wizard', a),
  setDo: (name: string, value: boolean) => req('POST', `/api/io/do/${name}`, { value }),
  ack: (code: string) => req('POST', `/api/alarms/${code}/ack`),
  events: (limit = 200) => req<{ id: number; ts: number; kind: string; data: any }[]>('GET', `/api/events?limit=${limit}`),
  profile: () => req<Profile>('GET', '/api/config/profile'),
  saveProfile: (p: Profile, source: 'edit' | 'wizard' | '3d' = 'edit', note = '') =>
    req<{ ok: boolean; state: string; version: number }>('PUT', `/api/config/profile?source=${source}&note=${encodeURIComponent(note)}`, p),
  versions: {
    list: () => req<{ current: number | null; versions: ConfigVersion[] }>('GET', '/api/config/versions'),
    get: (id: number) => req<ConfigVersionDetail>('GET', `/api/config/versions/${id}`),
    label: (id: number, note: string, pinned: boolean) => req('PATCH', `/api/config/versions/${id}`, { note, pinned }),
    restore: (id: number) => req<{ version: number; state: string }>('POST', `/api/config/versions/${id}/restore`),
    import: (d: unknown) => req<{ version: number; state: string }>('POST', '/api/config/import', d),
  },
  clearCounts: () => req('POST', '/api/control/clear_counts'),
  validate: (p: Profile) => req('POST', '/api/config/profile/validate', p),
  templates: () => req<{ file: string; id?: string; name?: string; type?: string; error?: string }[]>('GET', '/api/config/profiles'),
  template: (file: string) => req<Profile>('GET', `/api/config/profiles/${file}`),
  presets: () => req<Presets>('GET', '/api/config/presets'),
  lint: (p: Profile) => req<{ ok: boolean; issues: LintIssue[] }>('POST', '/api/config/profile/lint', p),
  sim: (b: Record<string, unknown>) => req('POST', '/api/sim', b),
  login: (pin: string) => req<{ token: string; role: string }>('POST', '/api/auth/login', { pin }),
  me: () => req<{ role: string; enabled: boolean; perms: string[] }>('GET', '/api/auth/me'),
  metrics: (motor: string, minutes = 30) => req<MetricsResp>('GET', `/api/metrics/${motor}?minutes=${minutes}`),
  line: () => req<LineSnap>('GET', '/api/line'),
  lineCmd: (action: string, targets?: string[]) => req('POST', `/api/line/${action}`, { targets }),
  fleet: {
    status: () => req<FleetState>('GET', '/api/line/ota/status'),
    start: (targets?: string[]) => req('POST', '/api/line/ota/start', { targets }),
  },
  robotDone: (carrier?: string) => req('POST', '/api/robot/done', { carrier: carrier ?? null }),
  ota: {
    status: () => req<any>('GET', '/api/ota/status'),
    check: () => req<any>('POST', '/api/ota/check'),
    apply: () => req<any>('POST', '/api/ota/apply'),
    rollback: () => req<any>('POST', '/api/ota/rollback'),
    switch: (tag: string) => req<any>('POST', '/api/ota/switch', { tag }),
  },
}

export type LineModule = {
  id: string; name?: string; type?: string; ip?: string; port: number; online: boolean
  upstream?: string | null; downstream?: string | null
  state?: string; alarms: string[]; counts?: { in: number; out: number; jams: number }
  ready?: boolean; busy?: boolean; stale: boolean
}
export type LineSnap = { modules: Record<string, LineModule>; chains: string[][]; self: string }
export type FleetState = { running: boolean; current?: string | null; targets?: string[]; log: { ts: number; msg: string }[]; results: Record<string, string> }

export type MetricsResp = {
  motor: string; minutes: number; columns: string[]
  data: [number, number, number, number][]   // ts, current_a, hz, running
  diag: Snapshot['diag'][string] | null
}
