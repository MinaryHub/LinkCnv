/* Guided setup for sensors and motors (profile editor).
   Driven by GET /api/config/presets so roles/motor types live in one place (backend). */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AnalogDeviceMeta, LintIssue, MotorTypeMeta, Presets, Profile, SensorRoleMeta, Snapshot } from '../api'
import { api } from '../api'
import { Dot } from '../components'
import { useI18n } from '../i18n'
import { Check, DrvSel, F, HexInput, JsonInput, Num, Row, Section } from './formkit'

type Up = (fn: (d: Profile) => void) => void

export function usePresets() {
  const [p, setP] = useState<Presets | null>(null)
  useEffect(() => { api.presets().then(setP).catch(() => {}) }, [])
  return p
}

const DRIVER_DEFAULT_PARAMS: Record<string, Record<string, unknown>> = {
  sim: {},
  gpio: { pull_up: true, active_high: true },
  modbus_rtu: { port: '/dev/ttyUSB0', baudrate: 9600, parity: 'N', timeout: 0.3 },
  modbus_tcp: { host: '192.168.0.10', port: 502 },
  canopen: { channel: 'can0', bustype: 'socketcan', bitrate: 500000 },
  ethercat: { ifname: 'eth0' },
}
// commonly free BCM pins on a Pi HAT, suggested in this order for GPIO inputs
const GPIO_DI_ORDER = [17, 27, 22, 23, 24, 25, 16, 26, 19, 13, 4, 18]

function usedDi(p: Profile, driver: string): Set<number> {
  const u = new Set<number>()
  for (const s of p.sensors ?? []) if (s.driver === driver) u.add(s.di)
  for (const sd of ['upstream', 'downstream']) {
    const h = p.handshake?.[sd]
    if (h?.driver === driver) for (const k of ['ready_di', 'busy_di']) if (h[k] != null) u.add(h[k])
  }
  return u
}
export function nextFreeDi(p: Profile, driver: string): number {
  const kind = (p.drivers ?? []).find((d: any) => d.name === driver)?.kind
  const used = usedDi(p, driver)
  if (kind === 'gpio') { const c = GPIO_DI_ORDER.find((x) => !used.has(x)); if (c != null) return c }
  let i = 0; while (used.has(i)) i++
  return i
}
export function uniqueName(base: string, taken: string[]): string {
  if (!taken.includes(base)) return base
  let i = 2; while (taken.includes(`${base}${i}`)) i++
  return `${base}${i}`
}
/** Default divert position (mirrors Profile.divert_pos_mm in the backend). */
export function divertPosOf(p: Profile): number {
  const L = Number(p.module.length_mm) || 1000
  const a = (p.actuators ?? []).find((x: any) => x.kind === 'diverter' && x.pos_mm != null)
  if (a) return Math.min(Number(a.pos_mm), L)
  if (p.module.type === 'tilt') { const n = Math.max(4, Math.min(20, Math.round(L / 350))); return L - L / n / 2 }
  return L * 0.66
}
export function rolePosition(meta: SensorRoleMeta | undefined, length: number, p?: Profile): number | null {
  if (!meta?.position) return null
  if (meta.position === 'divert') return Math.round(p ? divertPosOf(p) : length * 0.66)
  return meta.position === 'start' ? 0 : meta.position === 'end' ? length : Math.round(length / 2)
}

// ------------------------------------------------------------------ sensors
export function SensorSection({ p, up, snap, presets, driverNames }: { p: Profile; up: Up; snap: Snapshot; presets: Presets | null; driverNames: string[] }) {
  const { t, lang } = useI18n()
  const [setDrv, setSetDrv] = useState<string>(driverNames[0] ?? '')
  useEffect(() => { if (!driverNames.includes(setDrv)) setSetDrv(driverNames[0] ?? '') }, [driverNames, setDrv])
  const roles = presets?.sensor_roles ?? []
  const roleMeta = (id: string) => roles.find((r) => r.id === id)
  const rl = (r: SensorRoleMeta) => (lang === 'en' ? r.label_en : r.label)
  const live = (name: string) => snap.sensors.find((s) => s.name === name)?.value

  const addRole = (role: string, name?: string, driver?: string) => up((d) => {
    const m = roleMeta(role)
    const drv = driver ?? setDrv ?? driverNames[0]
    d.sensors.push({
      name: uniqueName(name ?? `${role}_pe`, d.sensors.map((s: any) => s.name)),
      driver: drv, di: nextFreeDi(d, drv), role,
      nc: m?.nc ?? false, debounce_ms: m?.debounce_ms ?? 20, kind: m?.kind ?? null, pos_mm: null,
    })
  })
  const applySet = () => {
    const set = presets?.sensor_sets[p.module.type] ?? presets?.sensor_sets.custom ?? []
    const missing = set.filter((x) => !(p.sensors ?? []).some((s: any) => s.role === x.role))
    if (!missing.length) return
    up((d) => {
      for (const x of missing) {
        const m = roleMeta(x.role)
        d.sensors.push({
          name: uniqueName(x.name, d.sensors.map((s: any) => s.name)), driver: setDrv, di: nextFreeDi(d, setDrv), role: x.role,
          nc: m?.nc ?? false, debounce_ms: m?.debounce_ms ?? 20, kind: m?.kind ?? null, pos_mm: null,
        })
      }
    })
  }

  const extra = (
    <>
      <select className="input !w-auto !py-1 text-sm" value={setDrv} onChange={(e) => setSetDrv(e.target.value)} title={t('새 센서의 드라이버')}>
        {driverNames.map((n) => <option key={n}>{n}</option>)}
      </select>
      <button type="button" className="btn btn-ghost !px-3 !py-1 !text-sm" onClick={applySet} title={t('모듈 타입에 맞는 기본 센서 중 없는 것만 추가합니다')}>
        ✨ {t('추천 센서 세트')} ({p.module.type})
      </button>
    </>
  )

  return (
    <Section title="센서 (DI)" extra={extra}>
      {/* quick add by role */}
      <div className="flex flex-wrap gap-2">
        {roles.map((r) => (
          <button key={r.id} type="button" title={r.desc} onClick={() => addRole(r.id)}
            className={`rounded-lg px-3 py-1.5 text-sm ${r.id === 'estop' ? 'bg-red-950/70 text-red-200 hover:bg-red-900' : 'bg-zinc-800 text-zinc-200 hover:bg-zinc-700'}`}>
            + {rl(r)}
          </button>
        ))}
      </div>

      {/* mounting positions along the conveyor */}
      <SensorStrip p={p} up={up} live={live} />

      {(p.sensors ?? []).map((_: any, i: number) => (
        <SensorEditor key={i} p={p} up={up} i={i} snap={snap} presets={presets} driverNames={driverNames} />
      ))}
      {!(p.sensors ?? []).length && <div className="text-sm text-zinc-500">{t('센서가 없습니다. 위의 역할 버튼이나 "추천 센서 세트"로 추가하세요.')}</div>}
    </Section>
  )
}

/** One sensor's fields (used by the profile list and the 3D inspector). */
export function SensorEditor({ p, up, i, snap, presets, driverNames, onDel }: {
  p: Profile; up: Up; i: number; snap: Snapshot; presets: Presets | null; driverNames: string[]; onDel?: () => void
}) {
  const { t, lang } = useI18n()
  const roles = presets?.sensor_roles ?? []
  const roleMeta = (id: string) => roles.find((r) => r.id === id)
  const rl = (r: SensorRoleMeta) => (lang === 'en' ? r.label_en : r.label)
  const length = Number(p.module.length_mm) || 1000
  const live = (name: string) => snap.sensors.find((x) => x.name === name)?.value
  const setRole = (i: number, role: string) => up((d) => {
    const m = roleMeta(role); const x = d.sensors[i]
    x.role = role
    if (m) { x.nc = m.nc; x.debounce_ms = m.debounce_ms; x.kind = m.kind; x.pos_mm = null }
  })
  const s = p.sensors[i]
  if (!s) return null
  const m = roleMeta(s.role)
  const positional = !!m?.position || s.pos_mm != null
  const def = rolePosition(m, length, p)
  const v = live(s.name)
  return (
          <Row key={i} onDel={onDel ?? (() => up((d) => d.sensors.splice(i, 1)))} tone={s.role === 'estop' ? 'bg-red-950/30' : undefined}>
            <F label="역할">
              <select className="input" value={s.role} onChange={(e) => setRole(i, e.target.value)}>
                {roles.length ? roles.map((r) => <option key={r.id} value={r.id}>{rl(r)}</option>) : <option>{s.role}</option>}
              </select>
            </F>
            <F label="이름"><input className="input" value={s.name} onChange={(e) => up((d) => (d.sensors[i].name = e.target.value))} /></F>
            <F label="드라이버"><DrvSel v={s.driver} names={driverNames} onChange={(v) => up((d) => (d.sensors[i].driver = v))} /></F>
            <F label="DI 채널"><Num v={s.di} onChange={(v) => up((d) => (d.sensors[i].di = v ?? 0))} /></F>
            <F label="센서 종류">
              <select className="input" value={s.kind ?? ''} onChange={(e) => up((d) => (d.sensors[i].kind = e.target.value || null))}>
                <option value="">-</option>
                {(presets?.sensor_kinds ?? []).map((k) => <option key={k.id} value={k.id}>{lang === 'en' ? k.label_en : k.label}</option>)}
              </select>
            </F>
            <F label="현재 값">
              <div className="flex h-9 items-center gap-2 text-sm">
                <Dot on={v} color={s.role === 'estop' || s.role === 'overload' ? 'red' : 'emerald'} />
                <span className="text-zinc-400">{v == null ? t('(저장 후 표시)') : v ? 'ON' : 'OFF'}</span>
              </div>
            </F>
            <F label="NC 접점 (B접점)" hint={s.role === 'estop' && !s.nc ? '⚠ E-Stop은 NC 필수' : undefined}>
              <Check v={s.nc} onChange={(v) => up((d) => (d.sensors[i].nc = v))} label="활성=LOW" />
            </F>
            <F label="디바운스(ms)"><Num v={s.debounce_ms} onChange={(v) => up((d) => (d.sensors[i].debounce_ms = v ?? 0))} /></F>
            {positional && (
              <F label="설치 위치(mm)" wide hint={s.pos_mm == null ? `${t('기본값')} ${def ?? '-'}mm` : undefined}>
                <div className="flex items-center gap-2">
                  <input type="range" className="flex-1 accent-emerald-500" min={0} max={length} step={10}
                    value={s.pos_mm ?? def ?? 0} onChange={(e) => up((d) => (d.sensors[i].pos_mm = +e.target.value))} />
                  <input className="input !w-24" type="number" value={s.pos_mm ?? ''} placeholder={String(def ?? '')}
                    onChange={(e) => up((d) => (d.sensors[i].pos_mm = e.target.value === '' ? null : +e.target.value))} />
                </div>
              </F>
            )}
            {m && <div className="text-xs text-zinc-500 sm:col-span-3 lg:col-span-6">ⓘ {m.desc}</div>}
          </Row>
  )
}

/** Top-down strip: where each positional sensor sits along the conveyor (click to move the selected one). */
function SensorStrip({ p, up, live }: { p: Profile; up: Up; live: (n: string) => boolean | null | undefined }) {
  const { t } = useI18n()
  const length = Number(p.module.length_mm) || 1000
  const [sel, setSel] = useState<number | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const pts = (p.sensors ?? []).map((s: any, i: number) => {
    const point = ['entry', 'exit', 'mid', 'accel', 'decel', 'divert'].includes(s.role)
    const pos = !point && !(s.role === 'generic' && s.pos_mm != null) ? null
      : s.pos_mm ?? (s.role === 'entry' ? 0 : s.role === 'exit' ? length : s.role === 'divert' ? divertPosOf(p) : length / 2)
    return { i, s, pos }
  }).filter((x: any) => x.pos != null)
  if (!pts.length) return null
  const onClick = (e: React.MouseEvent) => {
    if (sel == null || !ref.current) return
    const r = ref.current.getBoundingClientRect()
    const mm = Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * length / 10) * 10
    up((d) => (d.sensors[sel].pos_mm = mm))
  }
  return (
    <div className="rounded-xl bg-zinc-800/40 p-3">
      <div className="mb-2 flex items-center justify-between text-xs text-zinc-500">
        <span>{t('입구')} 0mm</span>
        <span>{sel != null ? `${t('클릭하여 위치 지정:')} ${p.sensors[sel]?.name}` : t('센서를 선택한 뒤 벨트를 클릭하면 위치가 바뀝니다')}</span>
        <span>{length}mm {t('출구')}</span>
      </div>
      <div ref={ref} onClick={onClick} className={`relative mx-3 h-12 rounded-md border border-zinc-700 bg-[repeating-linear-gradient(90deg,#3f3f46_0_24px,#27272a_24px_48px)] ${sel != null ? 'cursor-crosshair' : ''}`}>
        {pts.map(({ i, s, pos }: any) => {
          const v = live(s.name)
          return (
            <button key={i} type="button" onClick={(e) => { e.stopPropagation(); setSel(sel === i ? null : i) }}
              className={`absolute top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center ${sel === i ? 'z-10 scale-110' : ''}`}
              style={{ left: `${(Math.max(0, Math.min(length, pos)) / length) * 100}%` }} title={`${s.name} @ ${pos}mm`}>
              <span className={`h-12 w-1 rounded ${v ? 'bg-red-500 shadow-[0_0_8px] shadow-red-500' : sel === i ? 'bg-emerald-300' : 'bg-emerald-600/70'}`} />
              <span className={`absolute -bottom-5 whitespace-nowrap rounded px-1 text-[10px] ${sel === i ? 'bg-emerald-600 text-white' : 'text-zinc-400'}`}>{s.name}</span>
            </button>
          )
        })}
      </div>
      <div className="h-4" />
    </div>
  )
}

// ------------------------------------------------------------------ motors
/** pick (or create) a driver suitable for the motor type */
export function ensureDriver(d: Profile, mt: MotorTypeMeta): string {
  const ok = (d.drivers ?? []).find((x: any) => mt.drivers.includes(x.kind))
  if (ok) return ok.name
  const kind = mt.drivers[0]
  const name = uniqueName(kind === 'modbus_rtu' ? 'rs485' : kind, d.drivers.map((x: any) => x.name))
  d.drivers.push({ name, kind, params: { ...DRIVER_DEFAULT_PARAMS[kind] } })
  return name
}
export function applyMotorType(m: any, mt: MotorTypeMeta) {
  const keep = { name: m.name, driver: m.driver }
  for (const k of ['run_do', 'dir_do', 'pwm_ch']) delete m[k]
  m.analog = null; m.feedback = []   // only the 'analog' type keeps these (from its defaults)
  Object.assign(m, structuredClone(mt.defaults), { regs: structuredClone(mt.defaults.regs ?? {}) }, keep, { type: mt.id })
  if (mt.vendors[0]) Object.assign(m, structuredClone(mt.vendors[0].values))
}
export function addMotorOfType(d: Profile, mt: MotorTypeMeta): number {
  const drv = ensureDriver(d, mt)
  const m: any = { name: uniqueName(d.motors.length ? `motor${d.motors.length + 1}` : 'main', d.motors.map((x: any) => x.name)), driver: drv }
  applyMotorType(m, mt)
  d.motors.push(m)
  return d.motors.length - 1
}
/** new sensor of a role with the role's defaults and the next free DI channel */
export function addSensorOfRole(d: Profile, role: SensorRoleMeta | undefined, roleId: string, driver: string, posMm: number | null = null): number {
  d.sensors.push({
    name: uniqueName(`${roleId}_pe`.replace('estop_pe', 'estop').replace('overload_pe', 'ovl'), d.sensors.map((s: any) => s.name)),
    driver, di: nextFreeDi(d, driver), role: roleId,
    nc: role?.nc ?? false, debounce_ms: role?.debounce_ms ?? 20, kind: role?.kind ?? null, pos_mm: posMm,
  })
  return d.sensors.length - 1
}
const FIELD_LABEL: Record<string, string> = {
  addr: '주소/노드 ID', max_hz: '최대 주파수 Hz', max_rpm: '최대 회전수 rpm', freq_scale: '주파수 단위(×/Hz)',
  accel_ms: '가속(ms)', decel_ms: '감속(ms)', run_do: '운전 DO', dir_do: '방향 DO', pwm_ch: 'PWM 채널(속도)',
}
const FIELD_HINT: Record<string, string> = {
  freq_scale: '100 = 0.01Hz 단위', addr: 'RS485 국번 / CAN 노드 / EtherCAT 슬레이브 순번',
  pwm_ch: 'PWM→0~10V 변환 보드', dir_do: '비가역이면 비워둠',
}
const REG_LABEL: Record<string, string> = {
  cmd: '운전 명령', freq: '주파수 지령', out_freq: '출력 주파수', current: '출력 전류', status: '상태',
  fault_code: '에러 코드', fault_mask: '고장 비트마스크', current_scale: '전류 스케일(÷)', reset: '리셋 레지스터',
  mode: '운전 모드(3=속도)', velocity_scale: '속도 스케일(/rpm)', rated_current_a: '정격 전류(A)',
}
const REG_IS_VALUE = new Set(['fault_mask', 'current_scale', 'mode', 'velocity_scale', 'rated_current_a'])

export function MotorSection({ p, up, snap, presets, driverNames, only }: { p: Profile; up: Up; snap: Snapshot; presets: Presets | null; driverNames: string[]; only?: string }) {
  const { t, lang } = useI18n()
  const [picking, setPicking] = useState(false)
  const types = presets?.motor_types ?? []
  const tl = (m: MotorTypeMeta) => (lang === 'en' ? m.label_en : m.label)
  const driverKind = (name: string) => (p.drivers ?? []).find((d: any) => d.name === name)?.kind

  const applyType = applyMotorType
  const addMotor = (mt: MotorTypeMeta) => {
    up((d) => { addMotorOfType(d, mt) })
    setPicking(false)
  }

  return (
    <Section title="모터" onAdd={only ? undefined : () => setPicking(!picking)}>
      {picking && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {types.map((mt) => (
            <button key={mt.id} type="button" onClick={() => addMotor(mt)}
              className="rounded-xl border border-zinc-700 bg-zinc-800/60 p-3 text-left hover:border-emerald-500">
              <div className="font-semibold">{tl(mt)}</div>
              <div className="mt-1 text-xs text-zinc-400">{mt.desc}</div>
              <div className="mt-2 text-[10px] uppercase tracking-wider text-zinc-500">{mt.drivers.join(' · ')}</div>
            </button>
          ))}
          {!types.length && <div className="text-sm text-zinc-500">{t('프리셋을 불러오는 중…')}</div>}
        </div>
      )}
      {(p.motors ?? []).map((m: any, i: number) => {
        if (only && m.name !== only) return null
        const dk = driverKind(m.driver)
        const mt = types.find((x) => x.id === m.type)
        // no type set (older profiles): show the fields of the type that matches the driver
        const shown = mt ?? types.find((x) => x.id === inferType(dk, m))
        const fields = shown?.fields ?? ['addr', 'max_hz', 'max_rpm', 'run_do', 'dir_do', 'regs', 'cmd_words']
        const set = (k: string, v: any) => up((d) => { if (v == null) delete d.motors[i][k]; else d.motors[i][k] = v })
        const mismatch = mt && dk && !mt.drivers.includes(dk)
        const speed = m.pulley_dia_mm ? (m.max_rpm / (m.gear_ratio || 1)) * Math.PI * m.pulley_dia_mm / 60 : null
        return (
          <MotorCard key={i} onDel={() => up((d) => d.motors.splice(i, 1))}>
            <F label="모터 종류">
              <select className="input" value={m.type ?? ''} onChange={(e) => {
                const nt = types.find((x) => x.id === e.target.value)
                up((d) => { if (nt) { applyType(d.motors[i], nt); if (!nt.drivers.includes(driverKind(d.motors[i].driver))) d.motors[i].driver = ensureDriver(d, nt) } else d.motors[i].type = null })
              }}>
                <option value="">{t('(직접 설정)')}</option>
                {types.map((x) => <option key={x.id} value={x.id}>{tl(x)}</option>)}
              </select>
            </F>
            <F label="이름"><input className="input" value={m.name} onChange={(e) => set('name', e.target.value)} /></F>
            <F label="드라이버" hint={mismatch ? `⚠ ${t('권장')}: ${mt!.drivers.join('/')}` : dk}>
              <DrvSel v={m.driver} names={driverNames} onChange={(v) => set('driver', v)} />
            </F>
            {mt && mt.vendors.length > 0 && (
              <F label="제조사 프리셋" wide hint="예시 맵입니다 — 반드시 드라이브 매뉴얼로 확인하세요">
                <select className="input" defaultValue="" onChange={(e) => {
                  const v = mt.vendors.find((x) => x.id === e.target.value)
                  if (v) up((d) => Object.assign(d.motors[i], structuredClone(v.values)))
                  e.target.value = ''
                }}>
                  <option value="">{t('프리셋 적용…')}</option>
                  {mt.vendors.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                </select>
              </F>
            )}
            {mt && <div className="text-xs text-zinc-500 sm:col-span-3 lg:col-span-6">ⓘ {mt.desc}</div>}

            {/* type specific scalar fields */}
            {fields.filter((f) => FIELD_LABEL[f]).map((f) => (
              <F key={f} label={FIELD_LABEL[f]} hint={FIELD_HINT[f]}>
                <Num v={m[f]} onChange={(v) => set(f, v)} />
              </F>
            ))}
            <F label="가역(정/역)"><Check v={m.reversible ?? true} onChange={(v) => set('reversible', v)} label="역회전 허용" /></F>

            {/* mechanics -> belt speed */}
            <F label="감속비 (모터:풀리)"><Num v={m.gear_ratio ?? 1} step={0.1} onChange={(v) => set('gear_ratio', v || 1)} /></F>
            <F label="구동 풀리/롤러 지름(mm)"><Num v={m.pulley_dia_mm} onChange={(v) => set('pulley_dia_mm', v)} /></F>
            <F label="정격 출력(kW)"><Num v={m.rated_kw} step={0.01} onChange={(v) => set('rated_kw', v)} /></F>
            <F label="최대 이송 속도" wide>
              <div className="flex h-9 items-center text-sm">
                {speed ? <span className="font-semibold text-emerald-300">{(speed * 60 / 1000).toFixed(1)} m/min <span className="text-zinc-400">({speed.toFixed(0)} mm/s)</span></span>
                  : <span className="text-zinc-500">{t('풀리 지름을 입력하면 계산됩니다')}</span>}
              </div>
            </F>

            {fields.includes('analog') && (
              <AnalogOutEditor m={m} presets={presets} driverNames={driverNames} driverKind={driverKind}
                live={snap.motors.find((x) => x.name === m.name)?.raw}
                set={(fn) => up((d) => { d.motors[i].analog ??= { device: 'pwm', channel: 18, signal: '0-10V', device_max: 10, raw_max: 4095, min_speed_pct: 0, invert: false }; fn(d.motors[i].analog) })}
                clear={() => up((d) => { d.motors[i].analog = null })} />
            )}
            {fields.includes('feedback') && (
              <FeedbackEditor m={m} presets={presets} driverNames={driverNames} driverKind={driverKind}
                live={snap.motors.find((x) => x.name === m.name)}
                upd={(fn) => up((d) => { d.motors[i].feedback ??= []; fn(d.motors[i].feedback) })} />
            )}

            {/* register map */}
            {fields.includes('regs') && (
              <div className="rounded-lg bg-zinc-900/60 p-2 sm:col-span-3 lg:col-span-6">
                <div className="label mb-1">{t(shown?.id === 'servo' ? '드라이브 파라미터' : '레지스터 맵')}</div>
                <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
                  {(shown?.reg_keys.length ? shown.reg_keys : Object.keys(m.regs ?? {})).map((k) => (
                    <F key={k} label={REG_LABEL[k] ?? k}>
                      {REG_IS_VALUE.has(k)
                        ? <Num v={m.regs?.[k]} step={0.1} onChange={(v) => up((d) => { d.motors[i].regs ??= {}; if (v == null) delete d.motors[i].regs[k]; else d.motors[i].regs[k] = v })} />
                        : <HexInput addr v={m.regs?.[k]} placeholder="0x0000" onChange={(v) => up((d) => { d.motors[i].regs ??= {}; if (v == null) delete d.motors[i].regs[k]; else d.motors[i].regs[k] = v })} />}
                    </F>
                  ))}
                </div>
              </div>
            )}
            {fields.includes('cmd_words') && (
              <div className="rounded-lg bg-zinc-900/60 p-2 sm:col-span-3 lg:col-span-6">
                <div className="label mb-1">{t('명령 워드 (운전 명령 레지스터에 쓰는 값)')}</div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(['fwd', 'rev', 'stop', 'reset'] as const).map((k) => (
                    <F key={k} label={{ fwd: '정회전', rev: '역회전', stop: '정지', reset: '리셋' }[k]}>
                      <HexInput v={m.cmd_words?.[k]} onChange={(v) => up((d) => { d.motors[i].cmd_words ??= {}; if (v == null) delete d.motors[i].cmd_words[k]; else d.motors[i].cmd_words[k] = v })} />
                    </F>
                  ))}
                </div>
              </div>
            )}
            <details className="text-xs text-zinc-500 sm:col-span-3 lg:col-span-6">
              <summary className="cursor-pointer">{t('고급 (JSON)')}</summary>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <F label="regs"><JsonInput value={m.regs} onChange={(v) => set('regs', v)} /></F>
                <F label="cmd_words"><JsonInput value={m.cmd_words} onChange={(v) => set('cmd_words', v)} /></F>
              </div>
            </details>
          </MotorCard>
        )
      })}
      {!(p.motors ?? []).length && !picking && <div className="text-sm text-zinc-500">{t('모터가 없습니다. "+ 추가"로 종류를 골라 추가하세요.')}</div>}
    </Section>
  )
}
// ------------------------------------------------------------------ analog
const SIG: Record<string, [number, number, string]> = {
  '0-10V': [0, 10, 'V'], '2-10V': [2, 10, 'V'], '0-5V': [0, 5, 'V'], '1-5V': [1, 5, 'V'], '4-20mA': [4, 20, 'mA'], '0-20mA': [0, 20, 'mA'],
}
const sigAt = (a: any, pct: number) => {
  const [lo, hi] = SIG[a.signal] ?? [0, 10]
  let f = (pct > 0 ? Math.max(a.min_speed_pct ?? 0, Math.min(100, pct)) : 0) / 100
  if (a.invert) f = 1 - f
  return lo + (hi - lo) * f
}
type DevProps = { m: any; presets: Presets | null; driverNames: string[]; driverKind: (n: string) => string | undefined }

function DeviceFields({ a, set, devices, ownerDriver, driverNames, driverKind, i2cDefault, signals, input }: {
  a: any; set: (fn: (a: any) => void) => void; devices: AnalogDeviceMeta[]; ownerDriver: string
  driverNames: string[]; driverKind: (n: string) => string | undefined; i2cDefault: number; signals: string[]; input?: boolean
}) {
  const { t } = useI18n()
  const dev = devices.find((d) => d.id === a.device)
  const drvName = a.driver ?? ownerDriver
  const dk = driverKind(drvName)
  const bad = dev && dk && !dev.drivers.includes(dk)
  const unit = (SIG[a.signal] ?? [0, 0, 'V'])[2]
  return (
    <>
      <F label="장치" wide hint={dev?.hint}>
        <select className={`input ${bad ? '!border-red-500' : ''}`} value={a.device} onChange={(e) => {
          const nd = devices.find((d) => d.id === e.target.value)
          set((x) => {
            x.device = e.target.value
            if (nd) {
              Object.assign(x, nd.defaults)
              // put the device on a driver that can host it
              if (!nd.drivers.includes(driverKind(x.driver ?? ownerDriver) ?? '')) {
                const host = driverNames.find((n) => nd.drivers.includes(driverKind(n) ?? ''))
                x.driver = host && host !== ownerDriver ? host : null
              }
            }
          })
        }}>
          {devices.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
        </select>
      </F>
      <F label="장치 드라이버" hint={bad ? `⚠ ${dev!.drivers.join('/')} ${t('드라이버 필요')}` : dk}>
        <select className="input" value={a.driver ?? ''} onChange={(e) => set((x) => { x.driver = e.target.value || null })}>
          <option value="">{t('(모터 드라이버)')} {ownerDriver}</option>
          {driverNames.filter((n) => n !== ownerDriver).map((n) => <option key={n}>{n}</option>)}
        </select>
      </F>
      <F label={a.device === 'pwm' ? 'GPIO 핀(BCM)' : a.device?.startsWith('modbus') ? '레지스터 주소' : '채널'}>
        {a.device?.startsWith('modbus')
          ? <HexInput addr v={a.channel} onChange={(v) => set((x) => { x.channel = v ?? 0 })} />
          : <Num v={a.channel} onChange={(v) => set((x) => { x.channel = v ?? 0 })} />}
      </F>
      <F label="신호 범위">
        <select className="input" value={a.signal} onChange={(e) => set((x) => {
          x.signal = e.target.value
          const [, hi, u] = SIG[e.target.value]
          if (hi > x.device_max || (u === 'mA') !== ((SIG[a.signal] ?? [0, 0, 'V'])[2] === 'mA')) x.device_max = hi
        })}>
          {signals.map((s) => <option key={s}>{s}</option>)}
        </select>
      </F>
      <F label={`${t(input ? '풀스케일 입력' : '장치 최대 출력')}(${unit})`} hint={input ? 'ADC 풀스케일로 읽히는 신호값 (분압 전)' : '풀스케일(100%)일 때 장치가 내는 값'}>
        <Num v={a.device_max} step={0.1} onChange={(v) => set((x) => { x.device_max = v ?? 10 })} />
      </F>
      {a.device?.startsWith('modbus') && (
        <>
          <F label="풀스케일 카운트" hint="모듈 매뉴얼: 4095 / 10000 / 27648 등"><Num v={a.raw_max} onChange={(v) => set((x) => { x.raw_max = v ?? 4095 })} /></F>
          <F label="Unit ID" hint="비우면 드라이버 io_unit"><Num v={a.unit} onChange={(v) => set((x) => { x.unit = v })} /></F>
        </>
      )}
      {['mcp4725', 'gp8403', 'ads1115'].includes(a.device) && (
        <>
          <F label="I²C 버스"><Num v={a.i2c_bus ?? 1} onChange={(v) => set((x) => { x.i2c_bus = v ?? 1 })} /></F>
          <F label="I²C 주소"><HexInput v={a.i2c_addr ?? i2cDefault} onChange={(v) => set((x) => { x.i2c_addr = v ?? i2cDefault })} /></F>
        </>
      )}
      {a.device === 'mcp3008' && <F label="SPI CE"><Num v={a.unit ?? 0} onChange={(v) => set((x) => { x.unit = v })} /></F>}
    </>
  )
}

function AnalogOutEditor({ m, presets, driverNames, driverKind, live, set, clear }: DevProps & {
  live?: Record<string, any>; set: (fn: (a: any) => void) => void; clear: () => void
}) {
  const { t } = useI18n()
  const a = m.analog
  if (!a) {
    return (
      <div className="sm:col-span-3 lg:col-span-6">
        <button type="button" className="btn btn-ghost !py-1.5 !text-sm" onClick={() => set(() => {})}>+ {t('아날로그 속도 지령 추가')}</button>
      </div>
    )
  }
  const unit = (SIG[a.signal] ?? [0, 0, 'V'])[2]
  const fmt = (v: number) => `${v.toFixed(unit === 'mA' ? 1 : 2)}${unit}`
  return (
    <div className="rounded-lg bg-zinc-900/60 p-2 sm:col-span-3 lg:col-span-6">
      <div className="mb-1 flex flex-wrap items-center gap-3">
        <span className="label">{t('아날로그 속도 지령 (인버터 AI 단자)')}</span>
        {live?.ao_signal != null && (
          <span className="rounded bg-emerald-900/50 px-2 py-0.5 text-xs text-emerald-300">{t('현재 출력')} {Number(live.ao_signal).toFixed(2)}{live.ao_unit} · {(Number(live.ao_fraction) * 100).toFixed(1)}%FS</span>
        )}
        <button type="button" className="ml-auto text-xs text-zinc-500 hover:text-red-300" onClick={clear}>{t('제거')}</button>
      </div>
      <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <DeviceFields a={a} set={set} devices={presets?.analog.out_devices ?? []} ownerDriver={m.driver}
          driverNames={driverNames} driverKind={driverKind} i2cDefault={0x60} signals={presets?.analog.signals ?? Object.keys(SIG)} />
        <F label="최소 속도(%)" hint="운전 중 하한 (인버터 최저 주파수)"><Num v={a.min_speed_pct} min={0} max={100} onChange={(v) => set((x) => { x.min_speed_pct = v ?? 0 })} /></F>
        <F label="반전"><Check v={a.invert} onChange={(v) => set((x) => { x.invert = v })} label="100% = 신호 최소" /></F>
        <div className="flex items-end text-xs text-zinc-400 sm:col-span-3 lg:col-span-4">
          {t('정지')} → {fmt(sigAt(a, 0))} · 50% → {fmt(sigAt(a, 50))} · 100% → {fmt(sigAt(a, 100))}
          {a.device_max ? <> · 100% = {(sigAt(a, 100) / a.device_max * 100).toFixed(0)}%FS</> : null}
        </div>
      </div>
    </div>
  )
}

function FeedbackEditor({ m, presets, driverNames, driverKind, live, upd }: DevProps & {
  live?: Snapshot['motors'][number]; upd: (fn: (fb: any[]) => void) => void
}) {
  const { t } = useI18n()
  const fbs: any[] = m.feedback ?? []
  const Q: Record<string, string> = { hz: '출력 주파수(Hz)', current_a: '출력 전류(A)', rpm: '회전수(rpm)' }
  const add = () => upd((fb) => {
    const q = fbs.some((f) => f.quantity === 'hz') ? 'current_a' : 'hz'
    const dev = (presets?.analog.in_devices ?? []).find((d) => d.drivers.includes(driverKind(m.driver) ?? '')) ?? presets?.analog.in_devices[0]
    fb.push({ quantity: q, device: dev?.id ?? 'modbus_ai', ...(dev?.defaults ?? {}), signal: '0-10V', value_min: 0, value_max: q === 'hz' ? m.max_hz ?? 60 : 10 })
  })
  const liveVal = (q: string) => (q === 'hz' ? live?.actual_hz : q === 'current_a' ? live?.current_a : live?.raw?.rpm)
  return (
    <div className="rounded-lg bg-zinc-900/60 p-2 sm:col-span-3 lg:col-span-6">
      <div className="mb-1 flex items-center gap-3">
        <span className="label">{t('아날로그 피드백 (인버터 AO → 모니터링)')}</span>
        <button type="button" className="ml-auto rounded px-2 py-0.5 text-xs text-zinc-300 hover:bg-zinc-800" onClick={add}>+ {t('추가')}</button>
      </div>
      {!fbs.length && <div className="text-xs text-zinc-500">{t('없음 — 출력 주파수는 지령값으로 추정 표시됩니다.')}</div>}
      {fbs.map((f, k) => {
        const set = (fn: (a: any) => void) => upd((fb) => fn(fb[k]))
        const v = liveVal(f.quantity)
        return (
          <div key={k} className="relative mb-2 grid gap-2 rounded-md border border-zinc-800 p-2 pr-8 sm:grid-cols-3 lg:grid-cols-6">
            <button type="button" className="absolute right-1 top-1 rounded px-1.5 text-zinc-500 hover:text-red-300" onClick={() => upd((fb) => fb.splice(k, 1))}>✕</button>
            <F label="측정 항목" hint={v != null ? `${t('현재')} ${Number(v).toFixed(1)}` : undefined}>
              <select className="input" value={f.quantity} onChange={(e) => set((x) => { x.quantity = e.target.value })}>
                {Object.entries(Q).map(([id, l]) => <option key={id} value={id}>{t(l)}</option>)}
              </select>
            </F>
            <DeviceFields a={f} set={set} devices={presets?.analog.in_devices ?? []} ownerDriver={m.driver}
              driverNames={driverNames} driverKind={driverKind} i2cDefault={0x48} signals={presets?.analog.signals ?? Object.keys(SIG)} input />
            <F label="신호 최소일 때 값"><Num v={f.value_min} step={0.1} onChange={(v) => set((x) => { x.value_min = v ?? 0 })} /></F>
            <F label="신호 최대일 때 값"><Num v={f.value_max} step={0.1} onChange={(v) => set((x) => { x.value_max = v ?? 0 })} /></F>
          </div>
        )
      })}
    </div>
  )
}

function inferType(driverKind: string | undefined, m: any): string | undefined {
  if (m.analog) return 'analog'
  switch (driverKind) {
    case 'sim': return 'sim'
    case 'gpio': return m.pwm_ch != null ? 'gpio_pwm' : 'gpio_relay'
    case 'modbus_rtu': case 'modbus_tcp': return 'inverter'
    case 'canopen': case 'ethercat': return 'servo'
  }
  return undefined
}
function MotorCard({ children, onDel }: { children: React.ReactNode; onDel: () => void }) {
  return <Row onDel={onDel}>{children}</Row>
}

// ------------------------------------------------------------------ lint
export function LintPanel({ p }: { p: Profile }) {
  const { t } = useI18n()
  const [issues, setIssues] = useState<LintIssue[] | null>(null)
  const key = useMemo(() => JSON.stringify(p), [p])
  useEffect(() => {
    const h = setTimeout(() => { api.lint(JSON.parse(key)).then((r) => setIssues(r.issues)).catch(() => setIssues(null)) }, 400)
    return () => clearTimeout(h)
  }, [key])
  if (!issues) return null
  const errs = issues.filter((i) => i.level === 'error').length
  const warns = issues.filter((i) => i.level === 'warning').length
  const color = { error: 'text-red-300', warning: 'text-amber-300', info: 'text-sky-300' }
  const icon = { error: '✖', warning: '⚠', info: 'ⓘ' }
  return (
    <section className={`card ${errs ? '!border-red-800' : warns ? '!border-amber-800/60' : '!border-emerald-800/60'}`}>
      <div className="flex items-center gap-3">
        <span className="label">{t('설정 점검')}</span>
        <span className="text-sm">{errs === 0 && warns === 0 ? <span className="text-emerald-400">✓ {t('문제 없음')}</span>
          : <>{errs > 0 && <span className="text-red-400">{t('오류')} {errs}</span>} {warns > 0 && <span className="text-amber-400">{t('경고')} {warns}</span>}</>}</span>
      </div>
      {issues.length > 0 && (
        <ul className="mt-2 space-y-1 text-sm">
          {issues.map((i, k) => <li key={k} className={color[i.level]}>{icon[i.level]} {i.msg}</li>)}
        </ul>
      )}
    </section>
  )
}

// ------------------------------------------------------------------ access control
const PERM_ROWS: [string, string, string][] = [
  ['보기 (상태·3D·알람·진단)', 'view', 'viewer'],
  ['운전·정지·리셋·방출·레시피·알람 확인·라인 운전', 'run', 'operator'],
  ['수동 조작 (조그·강제 출력)', 'manual', 'operator'],
  ['로봇 픽/플레이스 (REST)', 'robot', 'operator'],
  ['설정 편집·저장 (프로파일, 3D 편집, PIN)', 'config', 'developer'],
  ['시뮬레이션 (가상 물품·고장 주입)', 'sim', 'developer'],
  ['소프트웨어 업데이트 (OTA·플릿)', 'ota', 'developer'],
]
export function AuthSection({ p, up }: { p: Profile; up: Up }) {
  const { t } = useI18n()
  const a = p.auth ?? {}
  const pin = (k: 'operator_pin' | 'developer_pin') => (
    <input className="input font-mono tracking-widest" inputMode="numeric" maxLength={8} value={a[k] ?? ''}
      onChange={(e) => up((d) => { d.auth[k] = e.target.value.replace(/\D/g, '') })} />
  )
  return (
    <Section title="접근 권한 (개발자 / 운영자)">
      <Row>
        <F label="PIN 인증"><Check v={a.enabled} onChange={(v) => up((d) => { d.auth.enabled = v })} label="사용" /></F>
        <F label="운영자 PIN" hint="운전·정지·리셋·수동 조작">{pin('operator_pin')}</F>
        <F label="개발자 PIN" hint="설정·시뮬레이션·업데이트">{pin('developer_pin')}</F>
        <F label="로그인 유지(분)"><Num v={a.token_ttl_min} onChange={(v) => up((d) => { d.auth.token_ttl_min = v ?? 720 })} /></F>
        {a.enabled && <div className="text-xs text-amber-300 sm:col-span-3 lg:col-span-6">⚠ {t('PIN 인증 사용 — 저장 후에는 개발자 PIN으로 로그인해야 설정을 바꿀 수 있습니다.')}</div>}
        {!a.enabled && <div className="text-xs text-zinc-500 sm:col-span-3 lg:col-span-6">ⓘ {t('인증이 꺼져 있으면 누구나 개발자 권한을 가집니다 (벤치/시운전용).')}</div>}
      </Row>
      <div className="overflow-x-auto rounded-xl bg-zinc-800/40 p-2 text-sm">
        <table className="w-full">
          <thead><tr className="text-left text-xs text-zinc-500"><th className="py-1">{t('기능')}</th><th>{t('뷰어')}</th><th>{t('운영자')}</th><th>{t('개발자')}</th></tr></thead>
          <tbody>
            {PERM_ROWS.map(([label, , min]) => {
              const r = { viewer: 0, operator: 1, developer: 2 }[min]!
              return (
                <tr key={label} className="border-t border-zinc-800">
                  <td className="py-1 pr-2">{t(label)}</td>
                  {[0, 1, 2].map((k) => <td key={k} className={k >= r ? 'text-emerald-400' : 'text-zinc-600'}>{k >= r ? '●' : '—'}</td>)}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </Section>
  )
}
