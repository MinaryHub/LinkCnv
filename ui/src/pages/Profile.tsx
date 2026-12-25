import { useEffect, useState } from 'react'
import type { Profile, Snapshot } from '../api'
import { api } from '../api'
import { Link } from 'react-router-dom'
import { notify } from '../toast'
import { ErrorBar, PageHeader, Switch, useAction } from '../components'
import { Icon, type IconName } from '../icons'
import { DIVERT_MODE, TYPE_IO, addTypeIo, divertPos, missingTypeIo } from '../typeIo'
import { useT } from '../i18n'
import { TipBody, useHelp, useTip } from '../tooltip'
import { AuthSection, LintPanel, MotorSection, SensorSection, usePresets } from './setup'

const DRIVER_KINDS = ['sim', 'gpio', 'modbus_rtu', 'modbus_tcp', 'canopen', 'ethercat']
const DIVERT_MODES = ['off', 'all', 'alternate', 'pattern', 'command']
const ACT_KINDS = ['stopper', 'lift', 'diverter', 'lamp', 'generic']
const TYPE_NAME: Record<string, string> = { belt: '벨트', roller: '롤러', chain: '체인', tilt: '틸트', diverter: '분기', lift: '리프트', custom: '기타' }
const TYPES = ['belt', 'roller', 'chain', 'tilt', 'diverter', 'lift', 'custom']

/** Unsaved edits survive navigating to another page (cleared on save / discard). */
let draft: { p: Profile; orig: string } | null = null

export default function ProfilePage({ snap }: { snap: Snapshot }) {
  const t = useT()
  const [p, setP] = useState<Profile | null>(() => draft?.p ?? null)
  const [templates, setTemplates] = useState<{ file: string; name?: string; type?: string }[]>([])
  const [raw, setRaw] = useState(false)
  const [rawText, setRawText] = useState('')
  const [tab, setTab] = useState(() => (location.hash.slice(1) && SECTIONS.some((x) => x.id === location.hash.slice(1)) ? location.hash.slice(1) : 'module'))
  const [note, setNote] = useState('')
  const [orig, setOrig] = useState(() => draft?.orig ?? '')
  const { busy, err, run } = useAction(true)
  const presets = usePresets()

  const load = () => api.profile().then((x) => { draft = null; setP(x); setOrig(JSON.stringify(x)) })
  useEffect(() => { if (!draft) load(); api.templates().then(setTemplates) }, [])
  useEffect(() => { if (p) setRawText(JSON.stringify(p, null, 2)) }, [p, raw])
  const isDirty = !!p && JSON.stringify(p) !== orig
  // keep the draft across page changes, and warn before closing the tab
  useEffect(() => {
    draft = isDirty ? { p: p!, orig } : null
    if (!isDirty) return
    const h = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [p, orig, isDirty])
  if (!p) return null

  const up = (fn: (d: Profile) => void) => { const d = structuredClone(p); fn(d); setP(d) }
  const save = () => run(async () => {
    const data = raw ? JSON.parse(rawText) : p
    if (snap.state === 'running') await api.control('stop')
    if (snap.state === 'manual') await api.control('auto')
    const r = await api.saveProfile(data, 'edit', note)
    draft = null; setP(data); setOrig(JSON.stringify(data)); setNote('')
    if (r.state === 'fault') notify(t('저장했지만 장치에 연결되지 않습니다. 버전 관리에서 이전 설정으로 되돌릴 수 있습니다.'))
    else notify(`${t('저장했습니다')} · ${t('버전')} ${r.version}`, 'ok')
  })
  const locked = snap.state === 'running' || snap.state === 'manual'
  const driverNames = (p.drivers ?? []).map((d: any) => d.name)
  const hasDiverter = p.actuators.some((a: any) => a.kind === 'diverter')
  const dirty = raw ? rawText !== JSON.stringify(JSON.parse(orig || 'null'), null, 2) : JSON.stringify(p) !== orig

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader icon="profile" title={t('상세 설정')} sub={t('모든 항목을 직접 바꿉니다. 처음이라면 쉬운 설정이 편합니다.')}
        actions={<>
          <Link to="/setup" className="btn btn-sm btn-ghost"><Icon name="wand" size={15} />{t('쉬운 설정')}</Link>
          <select className="input !min-h-9 !w-auto !py-1" value="" aria-label={t('템플릿 불러오기…')} onChange={(e) => e.target.value && api.template(e.target.value).then((x) => setP({ ...x, auth: p.auth }))}>
            <option value="">{t('템플릿 불러오기…')}</option>
            {templates.map((x) => <option key={x.file} value={x.file}>{x.name ?? x.file}</option>)}
          </select>
          <button className={`btn btn-sm ${raw ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={raw} onClick={() => setRaw(!raw)}><Icon name="code" size={15} />JSON</button>
        </>} />

      {!raw && <div className="mb-4"><LintPanel p={p} /></div>}

      {raw ? (
        <textarea className="input h-[70vh] font-mono text-xs leading-relaxed" value={rawText} onChange={(e) => setRawText(e.target.value)} />
      ) : (
       <div className="grid items-start gap-4 lg:grid-cols-[230px_1fr]">
        <nav className="flex gap-1 max-lg:-mx-1 max-lg:overflow-x-auto max-lg:pb-1 lg:flex-col" aria-label={t('상세 설정')}>
          {SECTIONS.map((x) => (
            <button key={x.id} aria-current={tab === x.id} onClick={() => { setTab(x.id); history.replaceState(null, '', `#${x.id}`) }}
              className={`flex min-h-11 shrink-0 items-center gap-3 rounded-xl px-3 text-left text-[15px] transition ${tab === x.id ? 'bg-zinc-800 font-semibold text-zinc-50' : 'text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-100'}`}>
              <Icon name={x.icon} size={18} className="shrink-0" />{t(x.short)}{count(p, x.id) != null && <span className="ml-auto text-sm tabular-nums text-zinc-500">{count(p, x.id)}</span>}
            </button>
          ))}
        </nav>
        <div className="min-w-0 space-y-4">
          {tab === 'module' && (
          <Section title="모듈">
            <Grid>
              <F label="ID"><input className="input" value={p.module.id} onChange={(e) => up((d) => (d.module.id = e.target.value))} /></F>
              <F label="이름"><input className="input" value={p.module.name} onChange={(e) => up((d) => (d.module.name = e.target.value))} /></F>
              <F label="타입"><select className="input" value={p.module.type} onChange={(e) => up((d) => (d.module.type = e.target.value))}>{TYPES.map((k) => <option key={k} value={k}>{t(TYPE_NAME[k])}</option>)}</select></F>
              <F label="폭(mm)"><input className="input" type="number" value={p.module.width_mm ?? 500} onChange={(e) => up((d) => (d.module.width_mm = +e.target.value))} /></F>
              <F label="길이(mm)"><input className="input" type="number" value={p.module.length_mm} onChange={(e) => up((d) => (d.module.length_mm = +e.target.value))} /></F>
              <F label="제어주기(ms)"><input className="input" type="number" value={p.control_period_ms} onChange={(e) => up((d) => (d.control_period_ms = +e.target.value))} /></F>
              <F label="워치독(ms)"><input className="input" type="number" value={p.watchdog_ms} onChange={(e) => up((d) => (d.watchdog_ms = +e.target.value))} /></F>
            </Grid>
          </Section>
          )}

          <TypeIo p={p} up={up} />

          {tab === 'drivers' && (
          <Section title="드라이버 (I/O 버스)" onAdd={() => up((d) => d.drivers.push({ name: `drv${d.drivers.length + 1}`, kind: 'gpio', params: {} }))}>
            {p.drivers.map((dr: any, i: number) => (
              <Row key={i} onDel={() => up((d) => d.drivers.splice(i, 1))}>
                <F label="이름"><input className="input" value={dr.name} onChange={(e) => up((d) => (d.drivers[i].name = e.target.value))} /></F>
                <F label="종류" h="driver.kind"><select className="input" value={dr.kind} onChange={(e) => up((d) => (d.drivers[i].kind = e.target.value))}>{DRIVER_KINDS.map((k) => <option key={k}>{k}</option>)}</select></F>
                <F label="파라미터(JSON)" wide><JsonInput value={dr.params} onChange={(v) => up((d) => (d.drivers[i].params = v))} /></F>
              </Row>
            ))}
          </Section>
          )}

          {tab === 'motors' && <MotorSection p={p} up={up} snap={snap} presets={presets} driverNames={driverNames} />}

          {tab === 'sensors' && <SensorSection p={p} up={up} snap={snap} presets={presets} driverNames={driverNames} />}

          {tab === 'actuators' && (
          <Section title="액추에이터 (DO)" onAdd={() => up((d) => d.actuators.push({ name: `act${d.actuators.length + 1}`, driver: driverNames[0], do: 0, kind: 'generic', default_on: false }))}>
            {p.actuators.map((a: any, i: number) => (
              <Row key={i} onDel={() => up((d) => d.actuators.splice(i, 1))}>
                <F label="이름"><input className="input" value={a.name} onChange={(e) => up((d) => (d.actuators[i].name = e.target.value))} /></F>
                <F label="드라이버"><DrvSel v={a.driver} names={driverNames} onChange={(v) => up((d) => (d.actuators[i].driver = v))} /></F>
                <F label="DO 채널"><input className="input" type="number" value={a.do} onChange={(e) => up((d) => (d.actuators[i].do = +e.target.value))} /></F>
                <F label="종류" h="act.kind"><select className="input" value={a.kind} onChange={(e) => up((d) => (d.actuators[i].kind = e.target.value))}>{ACT_KINDS.map((k) => <option key={k}>{k}</option>)}</select></F>
                {a.kind === 'diverter' && (
                  <F label="분기 위치(mm)"><input className="input" type="number" min={0} max={p.module.length_mm} placeholder={String(Math.round(divertPos({ ...p, actuators: [] })))}
                    value={a.pos_mm ?? ''} onChange={(e) => up((d) => (d.actuators[i].pos_mm = e.target.value === '' ? null : +e.target.value))} /></F>
                )}
              </Row>
            ))}
          </Section>
          )}

          {tab === 'handshake' && (
          <Section title="앞/뒤 연계 (핸드셰이크)">
            {(['upstream', 'downstream'] as const).map((sd) => {
              const h = p.handshake[sd]
              const set = (k: string, v: any) => up((d) => (d.handshake[sd][k] = v))
              const num = (k: string) => <input className="input" type="number" value={h[k] ?? ''} onChange={(e) => set(k, e.target.value === '' ? null : +e.target.value)} />
              return (
                <Row key={sd}>
                  <F label={sd === 'upstream' ? '상류(앞) 모드' : '하류(뒤) 모드'}><select className="input" value={h.mode} onChange={(e) => set('mode', e.target.value)}>{['none', 'hw', 'mqtt', 'hw+mqtt'].map((m) => <option key={m}>{m}</option>)}</select></F>
                  <F label="이웃 모듈 ID (mqtt)"><input className="input" value={h.module_id ?? ''} onChange={(e) => set('module_id', e.target.value || null)} disabled={!h.mode.includes('mqtt')} /></F>
                  <F label="드라이버 (hw)"><select className="input" value={h.driver ?? ''} onChange={(e) => set('driver', e.target.value || null)} disabled={!h.mode.includes('hw')}><option value="">-</option>{driverNames.map((n: string) => <option key={n}>{n}</option>)}</select></F>
                  {sd === 'upstream' ? (<>
                    <F label="READY 출력 DO">{num('ready_do')}</F>
                    <F label="BUSY 입력 DI">{num('busy_di')}</F>
                  </>) : (<>
                    <F label="READY 입력 DI">{num('ready_di')}</F>
                    <F label="BUSY 출력 DO">{num('busy_do')}</F>
                  </>)}
                </Row>
              )
            })}
            <Row>
              <F label="상류 BUSY 시 자동 운전"><Switch checked={p.handshake.auto_start} onChange={(v) => up((d) => (d.handshake.auto_start = v))} label={t('사용')} /></F>
              <F label="BUSY 유지(ms)"><input className="input" type="number" value={p.handshake.hold_ms} onChange={(e) => up((d) => (d.handshake.hold_ms = +e.target.value))} /></F>
              <F label="인계 타임아웃(ms)"><input className="input" type="number" value={p.handshake.handoff_timeout_ms} onChange={(e) => up((d) => (d.handshake.handoff_timeout_ms = +e.target.value))} /></F>
              <F label="READY 조건: 입구 비어있음"><Switch checked={p.handshake.ready_requires_entry_clear} onChange={(v) => up((d) => (d.handshake.ready_requires_entry_clear = v))} label={t('필수')} /></F>
            </Row>
          </Section>
          )}

          {tab === 'mqtt' && (
          <Section title="MQTT (상위 연계 · 이웃 탐색)">
            <Row>
              <F label="사용" h="mqtt.enabled"><Switch checked={p.mqtt.enabled} onChange={(v) => up((d) => (d.mqtt.enabled = v))} label={t('활성')} /></F>
              <F label="브로커 호스트"><input className="input" value={p.mqtt.host} onChange={(e) => up((d) => (d.mqtt.host = e.target.value))} /></F>
              <F label="포트" h="mqtt.port"><input className="input" type="number" value={p.mqtt.port} onChange={(e) => up((d) => (d.mqtt.port = +e.target.value))} /></F>
              <F label="토픽 접두어"><input className="input" value={p.mqtt.base_topic} onChange={(e) => up((d) => (d.mqtt.base_topic = e.target.value))} /></F>
              <F label="사용자"><input className="input" value={p.mqtt.username ?? ''} onChange={(e) => up((d) => (d.mqtt.username = e.target.value || null))} /></F>
              <F label="비밀번호"><input className="input" type="password" value={p.mqtt.password ?? ''} onChange={(e) => up((d) => (d.mqtt.password = e.target.value || null))} /></F>
            </Row>
          </Section>
          )}

          {tab === 'auth' && <AuthSection p={p} up={up} />}

          {tab === 'northbound' && (
          <Section title="상위 연계 (PLC · 로봇)">
            <Row>
              <F label="Modbus TCP 서버"><Switch checked={p.northbound.modbus_server.enabled} onChange={(v) => up((d) => (d.northbound.modbus_server.enabled = v))} label={t('활성')} /></F>
              <F label="포트" h="modbus.port"><input className="input" type="number" value={p.northbound.modbus_server.port} onChange={(e) => up((d) => (d.northbound.modbus_server.port = +e.target.value))} /></F>
              <F label="Unit ID"><input className="input" type="number" value={p.northbound.modbus_server.unit} onChange={(e) => up((d) => (d.northbound.modbus_server.unit = +e.target.value))} /></F>
              <F label="로봇 게이트웨이"><Switch checked={p.northbound.robot.enabled} onChange={(v) => up((d) => (d.northbound.robot.enabled = v))} label={t('활성')} /></F>
              <F label="픽 타임아웃(ms)"><input className="input" type="number" value={p.northbound.robot.pick_timeout_ms} onChange={(e) => up((d) => (d.northbound.robot.pick_timeout_ms = +e.target.value))} /></F>
            </Row>
          </Section>
          )}

          {tab === 'recipes' && (
          <Section title="레시피" onAdd={() => up((d) => (d.recipes[`recipe${Object.keys(d.recipes).length + 1}`] = { speed_pct: 50, direction: 'fwd', jam_timeout_ms: 8000, release_delay_ms: 0, stop_at_exit: false, idle_stop_ms: 0, accel_speed_pct: 100, decel_speed_pct: 30, divert_mode: 'off', divert_pattern: '', divert_hold_ms: 300 }))}>
            {Object.entries(p.recipes).map(([name, r]: [string, any]) => (
              <Row key={name} onDel={Object.keys(p.recipes).length > 1 && name !== p.active_recipe ? () => up((d) => delete d.recipes[name]) : undefined}>
                <F label="이름"><input className="input" value={name} onChange={(e) => up((d) => { const v = d.recipes[name]; delete d.recipes[name]; d.recipes[e.target.value] = v; if (d.active_recipe === name) d.active_recipe = e.target.value })} /></F>
                <F label="속도 %"><input className="input" type="number" min={0} max={100} value={r.speed_pct} onChange={(e) => up((d) => (d.recipes[name].speed_pct = +e.target.value))} /></F>
                <F label="방향" h="recipe.dir"><select className="input" value={r.direction} onChange={(e) => up((d) => (d.recipes[name].direction = e.target.value))}><option value="fwd">{t('앞으로')}</option><option value="rev">{t('뒤로')}</option></select></F>
                <F label="잼 타임아웃(ms)"><input className="input" type="number" value={r.jam_timeout_ms} onChange={(e) => up((d) => (d.recipes[name].jam_timeout_ms = +e.target.value))} /></F>
                <F label="방출 지연(ms)"><input className="input" type="number" value={r.release_delay_ms} onChange={(e) => up((d) => (d.recipes[name].release_delay_ms = +e.target.value))} /></F>
                <F label="출구 정지(축적)"><Switch checked={r.stop_at_exit} onChange={(v) => up((d) => (d.recipes[name].stop_at_exit = v))} label={t('사용')} /></F>
                <F label="가속 속도 %"><input className="input" type="number" min={0} max={100} value={r.accel_speed_pct ?? 100} onChange={(e) => up((d) => (d.recipes[name].accel_speed_pct = +e.target.value))} /></F>
                <F label="감속 속도 %"><input className="input" type="number" min={0} max={100} value={r.decel_speed_pct ?? 30} onChange={(e) => up((d) => (d.recipes[name].decel_speed_pct = +e.target.value))} /></F>
                <F label="무부하 정지(ms)"><input className="input" type="number" value={r.idle_stop_ms} onChange={(e) => up((d) => (d.recipes[name].idle_stop_ms = +e.target.value))} /></F>
                {hasDiverter && (<>
                  <F label="분기 모드"><select className="input" value={r.divert_mode ?? 'off'} onChange={(e) => up((d) => (d.recipes[name].divert_mode = e.target.value))}>{DIVERT_MODES.map((m) => <option key={m} value={m}>{t(DIVERT_MODE[m])}</option>)}</select></F>
                  {(r.divert_mode ?? 'off') === 'pattern' && (
                    <F label="분기 ID 패턴"><input className="input" placeholder="B*, RET-*" value={r.divert_pattern ?? ''} onChange={(e) => up((d) => (d.recipes[name].divert_pattern = e.target.value))} /></F>
                  )}
                  <F label="분기 유지(ms)"><input className="input" type="number" min={0} value={r.divert_hold_ms ?? 300} onChange={(e) => up((d) => (d.recipes[name].divert_hold_ms = +e.target.value))} /></F>
                </>)}
                <F label="활성" h="recipe.active"><label className="flex h-9 items-center gap-2 text-sm"><input type="radio" checked={p.active_recipe === name} onChange={() => up((d) => (d.active_recipe = name))} /> {t('기본')}</label></F>
              </Row>
            ))}
          </Section>
          )}
        </div>
       </div>
      )}

      {/* save bar: only there when something changed */}
      {dirty && (
        <div className="pop sticky -bottom-3 z-20 -mx-1 mt-6 rounded-t-2xl border sm:-bottom-4 lg:-bottom-5 border-zinc-700 bg-zinc-900 p-3 shadow-2xl">
          <ErrorBar err={err} />
          <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); save() }}>
            <input className="input min-w-48 flex-1" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('무엇을 바꿨나요? (선택 — 버전 관리에 남습니다)')} aria-label={t('메모')} />
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => run(load)}>{t('변경 취소')}</button>
            <button className="btn btn-primary" disabled={busy}><Icon name="save" size={17} />{t(locked ? '정지하고 저장' : '저장하고 적용')}</button>
          </form>
        </div>
      )}
    </div>
  )
}

const count = (p: Profile, id: string): number | undefined => (['drivers', 'motors', 'sensors', 'actuators'].includes(id) ? p[id]?.length : id === 'recipes' ? Object.keys(p.recipes).length : undefined)

const SECTIONS: { id: string; title: string; short: string; icon: IconName }[] = [
  { id: 'module', title: '모듈', short: '컨베이어', icon: 'cube' },
  { id: 'recipes', title: '레시피', short: '작업 모드 · 속도', icon: 'recipe' },
  { id: 'sensors', title: '센서 (DI)', short: '센서', icon: 'diag' },
  { id: 'motors', title: '모터', short: '모터', icon: 'motor' },
  { id: 'actuators', title: '액추에이터 (DO)', short: '출력', icon: 'zap' },
  { id: 'drivers', title: '드라이버 (I/O 버스)', short: '연결 장치', icon: 'io' },
  { id: 'handshake', title: '앞/뒤 연계 (핸드셰이크)', short: '앞/뒤 컨베이어', icon: 'link' },
  { id: 'mqtt', title: 'MQTT (상위 연계 · 이웃 탐색)', short: '네트워크 (MQTT)', icon: 'globe' },
  { id: 'northbound', title: '상위 연계 (PLC · 로봇)', short: 'PLC · 로봇', icon: 'robot' },
  { id: 'auth', title: '접근 권한 (개발자 / 운영자)', short: '접근 권한', icon: 'user' },
]
function Section({ title, children, onAdd }: { title: string; children: React.ReactNode; onAdd?: () => void }) {
  const t = useT()
  const meta = SECTIONS.find((x) => x.title === title)
  return (
    <section id={meta ? `sec-${meta.id}` : undefined} className="card scroll-mt-28">
      <div className="card-h">
        <h2 className="card-t">{meta && <Icon name={meta.icon} size={16} />}{t(title)}</h2>
        {onAdd && <button className="btn btn-sm btn-ghost ml-auto" onClick={onAdd}><Icon name="plus" size={15} />{t('추가')}</button>}
      </div>
      <div className="space-y-2">{children}</div>
    </section>
  )
}
function Grid({ children }: { children: React.ReactNode }) { return <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-4">{children}</div> }
function Row({ children, onDel }: { children: React.ReactNode; onDel?: () => void }) {
  return (
    <div className="relative grid gap-3 rounded-xl bg-zinc-950/40 p-3 pr-12 ring-1 ring-inset ring-line sm:grid-cols-3 xl:grid-cols-4">
      {children}
      {onDel && <button className="absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-lg text-zinc-500 hover:bg-red-900/50 hover:text-red-300" title="delete" onClick={onDel}><Icon name="trash" size={16} /></button>}
    </div>
  )
}
function F({ label, children, wide, h }: { label: string; children: React.ReactNode; wide?: boolean; h?: string }) {
  const t = useT()
  const tip = useTip()
  const desc = useHelp()(h ?? label)
  return (
    <label className={`block ${wide ? 'sm:col-span-3' : ''}`}>
      <span {...tip(desc && <TipBody title={t(label)} desc={desc} />)}
        className={`label ${desc ? 'cursor-help underline decoration-zinc-600 decoration-dotted underline-offset-4' : ''}`}>{t(label)}</span>
      <div className="mt-1">{children}</div>
    </label>
  )
}
function DrvSel({ v, names, onChange }: { v: string; names: string[]; onChange: (v: string) => void }) {
  return <select className="input" value={v} onChange={(e) => onChange(e.target.value)}>{names.map((n) => <option key={n}>{n}</option>)}</select>
}
function JsonInput({ value, onChange }: { value: any; onChange: (v: any) => void }) {
  const [txt, setTxt] = useState(JSON.stringify(value ?? {}))
  const [bad, setBad] = useState(false)
  useEffect(() => { setTxt(JSON.stringify(value ?? {})) }, [value])
  return <input className={`input font-mono text-xs ${bad ? '!border-red-500' : ''}`} value={txt}
    onChange={(e) => { setTxt(e.target.value); try { onChange(JSON.parse(e.target.value)); setBad(false) } catch { setBad(true) } }} />
}

/* ------------------------------------------------------------------ type-specific I/O */
function TypeIo({ p, up }: { p: Profile; up: (fn: (d: Profile) => void) => void }) {
  const t = useT()
  const need = TYPE_IO[p.module.type]
  if (!need || missingTypeIo(p).length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-200 ring-1 ring-inset ring-amber-500/30">
      <Icon name="alert" size={18} />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{t('타입')} {p.module.type}: {t('필요한 I/O가 빠져 있습니다')}</div>
        <div className="text-amber-200/75">{t(need.note)}</div>
      </div>
      <button className="btn btn-sm btn-warn" onClick={() => up(addTypeIo)}><Icon name="plus" size={15} />{t('필요 I/O 추가')}</button>
    </div>
  )
}
