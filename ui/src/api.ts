export type Snapshot = {
  module: { id: string; name: string; type: string; length_mm: number }
  state: 'init' | 'idle' | 'running' | 'jam' | 'fault' | 'manual' | 'estop'
  recipe: string
  recipe_cfg: Record<string, unknown>
  sensors: { name: string; role: string; value: boolean | null }[]
  outputs: { name: string; kind: string; value: boolean }[]
  motors: { name: string; running: boolean; direction: string; speed_pct: number; actual_hz: number; current_a: number; fault: boolean; fault_code: number }[]
  alarms: Alarm[]
  counts: { in: number; out: number; jams: number }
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
  carriers: string[]
  exit_carrier: string | null
  sim: { items: { id: string; pos_mm: number }[]; length_mm: number; released: number; forced_di: Record<string, boolean> } | null
  ts: number
}
export type Alarm = { code: string; message: string; severity: string; ts: number; active: boolean; acked: boolean }
export type Profile = Record<string, any>

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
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
  jog: (b: { motor?: string; direction: string; speed_pct: number; run: boolean }) => req('POST', '/api/control/jog', b),
  recipe: (name: string) => req('POST', '/api/control/recipe', { name }),
  setDo: (name: string, value: boolean) => req('POST', `/api/io/do/${name}`, { value }),
  ack: (code: string) => req('POST', `/api/alarms/${code}/ack`),
  events: (limit = 200) => req<{ id: number; ts: number; kind: string; data: any }[]>('GET', `/api/events?limit=${limit}`),
  profile: () => req<Profile>('GET', '/api/config/profile'),
  saveProfile: (p: Profile) => req('PUT', '/api/config/profile', p),
  validate: (p: Profile) => req('POST', '/api/config/profile/validate', p),
  templates: () => req<{ file: string; id?: string; name?: string; type?: string; error?: string }[]>('GET', '/api/config/profiles'),
  template: (file: string) => req<Profile>('GET', `/api/config/profiles/${file}`),
  sim: (b: Record<string, unknown>) => req('POST', '/api/sim', b),
  ota: {
    status: () => req<any>('GET', '/api/ota/status'),
    check: () => req<any>('POST', '/api/ota/check'),
    apply: () => req<any>('POST', '/api/ota/apply'),
    rollback: () => req<any>('POST', '/api/ota/rollback'),
  },
}
