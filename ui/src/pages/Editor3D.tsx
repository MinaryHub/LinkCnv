/* Configuration directly in the 3D viewport (developer role).
   The page keeps a draft profile; the scene renders the draft's layout with live I/O values,
   components are selected by clicking them, sensors / conveyor size are changed by dragging,
   and the inspector here edits the selected component with the same editors as the profile page. */
import type { Presets, Profile, Snapshot } from '../api'
import { ErrorBar } from '../components'
import { useI18n } from '../i18n'
import type { Pick } from '../three/ConveyorScene'
import { Check, DrvSel, F, Num } from './formkit'
import { addMotorOfType, addSensorOfRole, divertPosOf, LintPanel, MotorSection, SensorEditor, uniqueName } from './setup'

export type Sel = { kind: 'module' | 'sensor' | 'motor' | 'actuator'; index: number } | null
type Up = (fn: (d: Profile) => void) => void

const TYPES = ['belt', 'roller', 'chain', 'tilt', 'diverter', 'lift', 'custom']
const ACT_KINDS = ['stopper', 'lift', 'diverter', 'lamp', 'generic']
const PLACE_ROLES = ['entry', 'mid', 'accel', 'decel', 'divert', 'exit', 'generic']   // click the belt
const DIRECT_ROLES = ['estop', 'overload', 'home']              // no position: added at once

const POINT_ROLES = ['entry', 'exit', 'mid', 'accel', 'decel', 'divert']
/** mirrors Profile.sensor_pos_mm in the backend */
export function sensorPos(d: Profile, s: any): number | null {
  const L = Number(d.module.length_mm) || 1000
  if (!POINT_ROLES.includes(s.role) && !(s.role === 'generic' && s.pos_mm != null)) return null
  if (s.pos_mm != null) return Math.min(Number(s.pos_mm), L)
  return s.role === 'entry' ? 0 : s.role === 'exit' ? L : s.role === 'divert' ? divertPosOf(d) : L / 2
}

/** Live snapshot with the draft's layout (module, sensors, outputs, motors) for the scene. */
export function draftSnap(live: Snapshot, d: Profile): Snapshot {
  const L = Number(d.module.length_mm) || 1000
  const motor0 = { running: false, direction: 'fwd', speed_pct: 0, actual_hz: 0, current_a: 0, fault: false, fault_code: 0, raw: {}, surface_mm_s: null }
  return {
    ...live,
    module: { ...live.module, ...d.module },
    sensors: (d.sensors ?? []).map((s: any) => ({
      name: s.name, role: s.role, kind: s.kind ?? null, di: s.di, driver: s.driver, pos_mm: sensorPos(d, s),
      value: live.sensors.find((x) => x.name === s.name)?.value ?? null,
    })),
    outputs: (d.actuators ?? []).map((a: any) => ({ name: a.name, kind: a.kind, value: live.outputs.find((x) => x.name === a.name)?.value ?? false })),
    motors: (d.motors ?? []).map((m: any) => ({ ...motor0, ...(live.motors.find((x) => x.name === m.name) ?? {}), name: m.name, type: m.type ?? null })),
    sim: live.sim ? { ...live.sim, length_mm: L } : null,
  }
}

export function selToPick(sel: Sel, d: Profile | null): Pick | null {
  if (!sel || !d) return null
  if (sel.kind === 'module') return { kind: 'module', id: 'module' }
  const arr = sel.kind === 'sensor' ? d.sensors : sel.kind === 'motor' ? d.motors : d.actuators
  const x = arr?.[sel.index]
  return x ? { kind: sel.kind, id: x.name } : null
}
export function pickToSel(p: Pick | null, d: Profile | null): Sel {
  if (!p || !d) return null
  if (p.kind === 'module' || p.kind === 'handle') return { kind: 'module', index: 0 }
  const arr = p.kind === 'sensor' ? d.sensors : p.kind === 'motor' ? d.motors : d.actuators
  const i = (arr ?? []).findIndex((x: any) => x.name === p.id)
  return i >= 0 ? { kind: p.kind, index: i } : null
}

/** Apply a drag from the scene to the draft. */
export function applyDrag(d: Profile, p: Pick, mm: number) {
  if (p.kind === 'sensor') {
    const s = d.sensors.find((x: any) => x.name === p.id)
    if (s) s.pos_mm = mm
  } else if (p.id === 'length') {
    d.module.length_mm = mm
    for (const s of d.sensors) if (s.pos_mm != null && s.pos_mm > mm) s.pos_mm = mm
  } else if (p.id === 'width') {
    d.module.width_mm = mm
  }
}

export function defaultSensorDriver(d: Profile): string {
  const used = (d.sensors ?? []).map((s: any) => s.driver)
  return used[0] ?? (d.drivers ?? []).find((x: any) => x.kind !== 'modbus_rtu')?.name ?? d.drivers?.[0]?.name
}

export function EditPanel({ draft, up, dirty, locked, busy, err, onSave, onRevert, sel, setSel, armed, setArmed, snap, presets }: {
  draft: Profile; up: Up; dirty: boolean; locked: boolean; busy: boolean; err: string | null
  onSave: () => void; onRevert: () => void
  sel: Sel; setSel: (s: Sel) => void; armed: string | null; setArmed: (r: string | null) => void
  snap: Snapshot; presets: Presets | null
}) {
  const { t, lang } = useI18n()
  const roles = presets?.sensor_roles ?? []
  const rl = (id: string) => { const r = roles.find((x) => x.id === id); return r ? (lang === 'en' ? r.label_en : r.label) : id }
  const driverNames = (draft.drivers ?? []).map((d: any) => d.name)
  const addDirect = (role: string) => {
    up((d) => { addSensorOfRole(d, roles.find((r) => r.id === role), role, defaultSensorDriver(d)) })
    setSel({ kind: 'sensor', index: (draft.sensors ?? []).length })
  }
  const addActuator = (kind: string) => {
    up((d) => {
      const used = new Set((d.actuators ?? []).filter((a: any) => a.driver === defaultSensorDriver(d)).map((a: any) => a.do))
      let ch = 5; while (used.has(ch)) ch++
      d.actuators.push({ name: uniqueName(kind === 'lamp' ? 'lamp_run' : kind, d.actuators.map((a: any) => a.name)), driver: defaultSensorDriver(d), do: ch, kind, default_on: false })
    })
    setSel({ kind: 'actuator', index: (draft.actuators ?? []).length })
  }
  const hasKind = (k: string) => (draft.actuators ?? []).some((a: any) => a.kind === k)

  const chip = (label: string, active: boolean, onClick: () => void, tone = '') => (
    <button type="button" onClick={onClick}
      className={`rounded-lg px-2.5 py-1 text-xs ${active ? 'bg-violet-600 text-white' : `bg-zinc-800 text-zinc-300 hover:bg-zinc-700 ${tone}`}`}>{label}</button>
  )

  return (
    <div className="flex flex-col gap-4">
      <section className="card space-y-3 !border-violet-800/60">
        <div className="flex items-center gap-2">
          <span className="label">{t('3D 설정 편집')}</span>
          {dirty && <span className="rounded bg-amber-500/20 px-1.5 text-[11px] text-amber-300">{t('변경됨')}</span>}
          <div className="ml-auto flex gap-2">
            <button className="btn btn-ghost !px-3 !py-1.5 !text-sm" disabled={!dirty || busy} onClick={onRevert}>{t('되돌리기')}</button>
            <button className="btn btn-primary !px-3 !py-1.5 !text-sm" disabled={!dirty || busy || locked} onClick={onSave}>{t('저장 & 적용')}</button>
          </div>
        </div>
        {locked && <div className="text-xs text-amber-400">{t('운전/수동 중에는 저장할 수 없습니다. 먼저 정지하세요.')}</div>}
        <ErrorBar err={err} />

        <div>
          <div className="mb-1 text-[11px] text-zinc-500">{t('센서 추가 — 위치형은 버튼 후 벨트를 클릭')}</div>
          <div className="flex flex-wrap gap-1.5">
            {PLACE_ROLES.map((r) => chip(`📍 ${rl(r)}`, armed === r, () => setArmed(armed === r ? null : r)))}
            {DIRECT_ROLES.map((r) => chip(`+ ${rl(r)}`, false, () => addDirect(r), r === 'estop' ? '!bg-red-950/70 !text-red-200' : ''))}
          </div>
          {armed && <div className="mt-1 text-xs text-violet-300">▶ {t('벨트 위 설치 위치를 클릭하세요')} ({rl(armed)}) · Esc {t('취소')}</div>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {!hasKind('stopper') && chip(`+ ${t('스토퍼')}`, false, () => addActuator('stopper'))}
          {!hasKind('lamp') && chip(`+ ${t('경광등')}`, false, () => addActuator('lamp'))}
          {chip(`+ ${t('출력 장치')}`, false, () => addActuator('generic'))}
          <select className="input !w-auto !py-1 text-xs" value="" onChange={(e) => {
            const mt = presets?.motor_types.find((m) => m.id === e.target.value)
            if (!mt) return
            up((d) => { addMotorOfType(d, mt) })
            setSel({ kind: 'motor', index: (draft.motors ?? []).length })
          }}>
            <option value="">+ {t('모터')}…</option>
            {(presets?.motor_types ?? []).map((m) => <option key={m.id} value={m.id}>{lang === 'en' ? m.label_en : m.label}</option>)}
          </select>
        </div>

        {/* every component, also the ones without a 3D location */}
        <div className="flex flex-wrap gap-1.5 border-t border-zinc-800 pt-2">
          {chip(`▭ ${t('모듈')}`, sel?.kind === 'module', () => setSel({ kind: 'module', index: 0 }))}
          {(draft.motors ?? []).map((m: any, i: number) => chip(`⚙ ${m.name}`, sel?.kind === 'motor' && sel.index === i, () => setSel({ kind: 'motor', index: i })))}
          {(draft.sensors ?? []).map((s: any, i: number) => chip(`◉ ${s.name}`, sel?.kind === 'sensor' && sel.index === i, () => setSel({ kind: 'sensor', index: i }), s.role === 'estop' ? '!text-red-300' : ''))}
          {(draft.actuators ?? []).map((a: any, i: number) => chip(`⏏ ${a.name}`, sel?.kind === 'actuator' && sel.index === i, () => setSel({ kind: 'actuator', index: i })))}
        </div>
      </section>

      <section className="card compact">
        {!sel && <div className="text-sm text-zinc-500">{t('3D 화면에서 구성요소를 클릭하거나 위 목록에서 선택하세요. 센서와 ▶ 핸들은 드래그로 옮깁니다.')}</div>}
        {sel?.kind === 'module' && <ModuleEditor d={draft} up={up} />}
        {sel?.kind === 'sensor' && draft.sensors[sel.index] && (
          <SensorEditor p={draft} up={up} i={sel.index} snap={snap} presets={presets} driverNames={driverNames}
            onDel={() => { up((d) => d.sensors.splice(sel.index, 1)); setSel(null) }} />
        )}
        {sel?.kind === 'motor' && draft.motors[sel.index] && (
          <div className="[&_.card]:!border-0 [&_.card]:!p-0">
            <MotorSection p={draft} up={(fn) => up(fn)} snap={snap} presets={presets} driverNames={driverNames} only={draft.motors[sel.index].name} />
          </div>
        )}
        {sel?.kind === 'actuator' && draft.actuators[sel.index] && (
          <ActuatorEditor d={draft} up={up} i={sel.index} driverNames={driverNames} live={snap.outputs.find((o) => o.name === draft.actuators[sel.index].name)?.value}
            onDel={() => { up((d) => d.actuators.splice(sel.index, 1)); setSel(null) }} />
        )}
      </section>

      <div className="compact"><LintPanel p={draft} /></div>
    </div>
  )
}

function ModuleEditor({ d, up }: { d: Profile; up: Up }) {
  const { t } = useI18n()
  const m = d.module
  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="label col-span-2">{t('모듈')}</div>
      <F label="ID"><input className="input" value={m.id} onChange={(e) => up((x) => { x.module.id = e.target.value })} /></F>
      <F label="이름"><input className="input" value={m.name} onChange={(e) => up((x) => { x.module.name = e.target.value })} /></F>
      <F label="타입"><select className="input" value={m.type} onChange={(e) => up((x) => { x.module.type = e.target.value })}>{TYPES.map((k) => <option key={k}>{k}</option>)}</select></F>
      <F label="길이(mm)" hint="▶ 끝단 핸들 드래그"><Num v={m.length_mm} step={10} onChange={(v) => up((x) => { x.module.length_mm = v ?? 1000 })} /></F>
      <F label="폭(mm)" hint="▶ 측면 핸들 드래그"><Num v={m.width_mm} step={10} onChange={(v) => up((x) => { x.module.width_mm = v ?? 500 })} /></F>
      <F label="제어주기(ms)"><Num v={d.control_period_ms} onChange={(v) => up((x) => { x.control_period_ms = v ?? 20 })} /></F>
    </div>
  )
}

function ActuatorEditor({ d, up, i, driverNames, live, onDel }: { d: Profile; up: Up; i: number; driverNames: string[]; live?: boolean; onDel: () => void }) {
  const { t } = useI18n()
  const a = d.actuators[i]
  return (
    <div className="relative grid grid-cols-2 gap-3">
      <div className="label col-span-2">{t('출력 (DO)')} {live != null && <span className={live ? 'text-amber-300' : 'text-zinc-500'}>· {live ? 'ON' : 'OFF'}</span>}</div>
      <button type="button" className="absolute right-0 top-0 rounded px-2 text-zinc-500 hover:text-red-300" onClick={onDel}>✕</button>
      <F label="이름"><input className="input" value={a.name} onChange={(e) => up((x) => { x.actuators[i].name = e.target.value })} /></F>
      <F label="종류"><select className="input" value={a.kind} onChange={(e) => up((x) => { x.actuators[i].kind = e.target.value })}>{ACT_KINDS.map((k) => <option key={k}>{k}</option>)}</select></F>
      <F label="드라이버"><DrvSel v={a.driver} names={driverNames} onChange={(v) => up((x) => { x.actuators[i].driver = v })} /></F>
      <F label="DO 채널"><Num v={a.do} onChange={(v) => up((x) => { x.actuators[i].do = v ?? 0 })} /></F>
      <F label="기본 ON"><Check v={a.default_on} onChange={(v) => up((x) => { x.actuators[i].default_on = v })} label="시작 시 ON" /></F>
    </div>
  )
}
