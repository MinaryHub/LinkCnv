import { useEffect, useState } from 'react'
import type { Profile, Snapshot } from '../api'
import { api } from '../api'
import { ErrorBar, Switch, useAction } from '../components'
import { Icon, type IconName } from '../icons'
import { DIVERT_MODE } from './Dashboard'
import { useT } from '../i18n'
import { TipBody, useHelp, useTip } from '../tooltip'

const DRIVER_KINDS = ['sim', 'gpio', 'modbus_rtu', 'modbus_tcp']
const ROLES = ['entry', 'exit', 'mid', 'accel', 'decel', 'divert', 'estop', 'overload', 'home', 'generic']
const POINT_ROLES = ['entry', 'exit', 'mid', 'accel', 'decel', 'divert']
const DIVERT_MODES = ['off', 'all', 'alternate', 'pattern', 'command']
const ACT_KINDS = ['stopper', 'lift', 'diverter', 'lamp', 'generic']
const TYPES = ['belt', 'roller', 'chain', 'tilt', 'diverter', 'lift', 'custom']

export default function ProfilePage({ snap }: { snap: Snapshot }) {
  const t = useT()
  const [p, setP] = useState<Profile | null>(null)
  const [templates, setTemplates] = useState<{ file: string; name?: string; type?: string }[]>([])
  const [raw, setRaw] = useState(false)
  const [rawText, setRawText] = useState('')
  const [saved, setSaved] = useState(false)
  const [orig, setOrig] = useState('')
  const { busy, err, run } = useAction()

  useEffect(() => { api.profile().then((x) => { setP(x); setOrig(JSON.stringify(x)) }); api.templates().then(setTemplates) }, [])
  useEffect(() => { if (p) setRawText(JSON.stringify(p, null, 2)) }, [p, raw])
  if (!p) return null

  const up = (fn: (d: Profile) => void) => { const d = structuredClone(p); fn(d); setP(d) }
  const save = () => run(async () => {
    const data = raw ? JSON.parse(rawText) : p
    await api.saveProfile(data); setP(data); setOrig(JSON.stringify(data)); setSaved(true); setTimeout(() => setSaved(false), 2000)
  })
  const locked = snap.state === 'running' || snap.state === 'manual'
  const driverNames = (p.drivers ?? []).map((d: any) => d.name)
  const hasDiverter = p.actuators.some((a: any) => a.kind === 'diverter')
  const dirty = raw ? rawText !== JSON.stringify(JSON.parse(orig || 'null'), null, 2) : JSON.stringify(p) !== orig

  return (
    <div className="mx-auto max-w-6xl">
      <div className="sticky -top-3 z-20 -mx-3 mb-4 border-b border-zinc-800/80 bg-zinc-950/90 px-3 py-3 backdrop-blur sm:-top-4 sm:-mx-4 sm:px-4 lg:-top-5 lg:-mx-5 lg:px-5">
       <div className="flex flex-wrap items-center gap-3">
        <div className="grid h-10 w-10 place-items-center rounded-xl bg-zinc-800/80 text-zinc-300"><Icon name="profile" size={20} /></div>
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-lg font-bold tracking-tight">{t('프로파일 편집')}
            {dirty && <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-xs font-semibold text-amber-300">{t('변경됨')}</span>}</h1>
          <div className="text-sm text-zinc-400">{t('컨베이어 구조·I/O·레시피를 설정합니다. 저장하면 컨트롤러가 재시작됩니다.')}</div>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <select className="input !w-auto" defaultValue="" onChange={(e) => e.target.value && api.template(e.target.value).then((t) => { setP(t); e.target.value = '' })}>
            <option value="">{t('템플릿 불러오기…')}</option>
            {templates.map((t) => <option key={t.file} value={t.file}>{t.name ?? t.file} ({t.type})</option>)}
          </select>
          <button className={`btn btn-ghost ${raw ? '!bg-zinc-700' : ''}`} onClick={() => setRaw(!raw)}><Icon name="code" size={16} />{raw ? t('폼 보기') : 'JSON'}</button>
          <button className="btn btn-primary" disabled={busy || locked || (!dirty && !saved)} onClick={save}><Icon name={saved ? 'check' : 'save'} size={16} />{t(saved ? '저장됨 ✓' : '저장 & 적용')}</button>
        </div>
       </div>
        {locked && <div className="mt-2 flex items-center gap-2 text-sm text-amber-400"><Icon name="alert" size={15} />{t('운전/수동 중에는 저장할 수 없습니다. 먼저 정지하세요.')}</div>}
        {err && <div className="mt-2"><ErrorBar err={err} /></div>}
      </div>

      {raw ? (
        <textarea className="input h-[70vh] font-mono text-xs leading-relaxed" value={rawText} onChange={(e) => setRawText(e.target.value)} />
      ) : (
       <div className="grid gap-4 lg:grid-cols-[190px_1fr]">
        <nav className="hidden lg:block">
          <div className="sticky top-24 flex flex-col gap-0.5">
            {SECTIONS.map((x) => (
              <a key={x.id} href={`#sec-${x.id}`} onClick={(e) => { e.preventDefault(); document.getElementById(`sec-${x.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}
                className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100">
                <Icon name={x.icon} size={16} />{t(x.title)}
              </a>
            ))}
          </div>
        </nav>
        <div className="min-w-0 space-y-4">
          <Section title="모듈">
            <Grid>
              <F label="ID"><input className="input" value={p.module.id} onChange={(e) => up((d) => (d.module.id = e.target.value))} /></F>
              <F label="이름"><input className="input" value={p.module.name} onChange={(e) => up((d) => (d.module.name = e.target.value))} /></F>
              <F label="타입"><select className="input" value={p.module.type} onChange={(e) => up((d) => (d.module.type = e.target.value))}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></F>
              <F label="폭(mm)"><input className="input" type="number" value={p.module.width_mm ?? 500} onChange={(e) => up((d) => (d.module.width_mm = +e.target.value))} /></F>
              <F label="길이(mm)"><input className="input" type="number" value={p.module.length_mm} onChange={(e) => up((d) => (d.module.length_mm = +e.target.value))} /></F>
              <F label="제어주기(ms)"><input className="input" type="number" value={p.control_period_ms} onChange={(e) => up((d) => (d.control_period_ms = +e.target.value))} /></F>
              <F label="워치독(ms)"><input className="input" type="number" value={p.watchdog_ms} onChange={(e) => up((d) => (d.watchdog_ms = +e.target.value))} /></F>
            </Grid>
          </Section>

          <TypeIo p={p} up={up} />

          <Section title="드라이버 (I/O 버스)" onAdd={() => up((d) => d.drivers.push({ name: `drv${d.drivers.length + 1}`, kind: 'gpio', params: {} }))}>
            {p.drivers.map((dr: any, i: number) => (
              <Row key={i} onDel={() => up((d) => d.drivers.splice(i, 1))}>
                <F label="이름"><input className="input" value={dr.name} onChange={(e) => up((d) => (d.drivers[i].name = e.target.value))} /></F>
                <F label="종류" h="driver.kind"><select className="input" value={dr.kind} onChange={(e) => up((d) => (d.drivers[i].kind = e.target.value))}>{DRIVER_KINDS.map((k) => <option key={k}>{k}</option>)}</select></F>
                <F label="파라미터(JSON)" wide><JsonInput value={dr.params} onChange={(v) => up((d) => (d.drivers[i].params = v))} /></F>
              </Row>
            ))}
          </Section>

          <Section title="모터" onAdd={() => up((d) => d.motors.push({ name: `motor${d.motors.length + 1}`, driver: driverNames[0], addr: 1, max_rpm: 1750, max_hz: 60, accel_ms: 500, decel_ms: 500, reversible: true, regs: {}, cmd_words: { fwd: 1, rev: 2, stop: 5, reset: 7 }, freq_scale: 100 }))}>
            {p.motors.map((m: any, i: number) => (
              <Row key={i} onDel={() => up((d) => d.motors.splice(i, 1))}>
                <F label="이름"><input className="input" value={m.name} onChange={(e) => up((d) => (d.motors[i].name = e.target.value))} /></F>
                <F label="드라이버"><DrvSel v={m.driver} names={driverNames} onChange={(v) => up((d) => (d.motors[i].driver = v))} /></F>
                <F label="주소/ID"><input className="input" type="number" value={m.addr} onChange={(e) => up((d) => (d.motors[i].addr = +e.target.value))} /></F>
                <F label="최대 Hz"><input className="input" type="number" value={m.max_hz} onChange={(e) => up((d) => (d.motors[i].max_hz = +e.target.value))} /></F>
                <F label="Run DO(gpio)"><input className="input" type="number" value={m.run_do ?? ''} onChange={(e) => up((d) => (d.motors[i].run_do = e.target.value === '' ? null : +e.target.value))} /></F>
                <F label="Dir DO(gpio)"><input className="input" type="number" value={m.dir_do ?? ''} onChange={(e) => up((d) => (d.motors[i].dir_do = e.target.value === '' ? null : +e.target.value))} /></F>
                <F label="레지스터 맵(JSON, modbus)" wide><JsonInput value={m.regs} onChange={(v) => up((d) => (d.motors[i].regs = v))} /></F>
                <F label="명령 워드(JSON)" wide><JsonInput value={m.cmd_words} onChange={(v) => up((d) => (d.motors[i].cmd_words = v))} /></F>
              </Row>
            ))}
          </Section>

          <Section title="센서 (DI)" onAdd={() => up((d) => d.sensors.push({ name: `sensor${d.sensors.length + 1}`, driver: driverNames[0], di: 0, role: 'generic', nc: false, debounce_ms: 20 }))}>
            {p.sensors.map((s: any, i: number) => (
              <Row key={i} onDel={() => up((d) => d.sensors.splice(i, 1))}>
                <F label="이름"><input className="input" value={s.name} onChange={(e) => up((d) => (d.sensors[i].name = e.target.value))} /></F>
                <F label="드라이버"><DrvSel v={s.driver} names={driverNames} onChange={(v) => up((d) => (d.sensors[i].driver = v))} /></F>
                <F label="DI 채널"><input className="input" type="number" value={s.di} onChange={(e) => up((d) => (d.sensors[i].di = +e.target.value))} /></F>
                <F label="역할"><select className="input" value={s.role} onChange={(e) => up((d) => (d.sensors[i].role = e.target.value))}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></F>
                <F label="NC 접점"><Switch checked={s.nc} onChange={(v) => up((d) => (d.sensors[i].nc = v))} label={t('활성=LOW')} /></F>
                <F label="디바운스(ms)"><input className="input" type="number" value={s.debounce_ms} onChange={(e) => up((d) => (d.sensors[i].debounce_ms = +e.target.value))} /></F>
                {POINT_ROLES.includes(s.role) && (
                  <F label="위치(mm)"><input className="input" type="number" min={0} max={p.module.length_mm}
                    placeholder={String(s.role === 'entry' ? 0 : s.role === 'exit' ? p.module.length_mm : s.role === 'divert' ? Math.round(divertPos(p)) : p.module.length_mm / 2)}
                    value={s.pos_mm ?? ''} onChange={(e) => up((d) => (d.sensors[i].pos_mm = e.target.value === '' ? null : +e.target.value))} /></F>
                )}
              </Row>
            ))}
          </Section>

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

          <Section title="상위 연계 (PLC · 로봇)">
            <Row>
              <F label="Modbus TCP 서버"><Switch checked={p.northbound.modbus_server.enabled} onChange={(v) => up((d) => (d.northbound.modbus_server.enabled = v))} label={t('활성')} /></F>
              <F label="포트" h="modbus.port"><input className="input" type="number" value={p.northbound.modbus_server.port} onChange={(e) => up((d) => (d.northbound.modbus_server.port = +e.target.value))} /></F>
              <F label="Unit ID"><input className="input" type="number" value={p.northbound.modbus_server.unit} onChange={(e) => up((d) => (d.northbound.modbus_server.unit = +e.target.value))} /></F>
              <F label="로봇 게이트웨이"><Switch checked={p.northbound.robot.enabled} onChange={(v) => up((d) => (d.northbound.robot.enabled = v))} label={t('활성')} /></F>
              <F label="픽 타임아웃(ms)"><input className="input" type="number" value={p.northbound.robot.pick_timeout_ms} onChange={(e) => up((d) => (d.northbound.robot.pick_timeout_ms = +e.target.value))} /></F>
            </Row>
          </Section>

          <Section title="레시피" onAdd={() => up((d) => (d.recipes[`recipe${Object.keys(d.recipes).length + 1}`] = { speed_pct: 50, direction: 'fwd', jam_timeout_ms: 8000, release_delay_ms: 0, stop_at_exit: false, idle_stop_ms: 0, accel_speed_pct: 100, decel_speed_pct: 30, divert_mode: 'off', divert_pattern: '', divert_hold_ms: 300 }))}>
            {Object.entries(p.recipes).map(([name, r]: [string, any]) => (
              <Row key={name} onDel={Object.keys(p.recipes).length > 1 && name !== p.active_recipe ? () => up((d) => delete d.recipes[name]) : undefined}>
                <F label="이름"><input className="input" value={name} onChange={(e) => up((d) => { const v = d.recipes[name]; delete d.recipes[name]; d.recipes[e.target.value] = v; if (d.active_recipe === name) d.active_recipe = e.target.value })} /></F>
                <F label="속도 %"><input className="input" type="number" min={0} max={100} value={r.speed_pct} onChange={(e) => up((d) => (d.recipes[name].speed_pct = +e.target.value))} /></F>
                <F label="방향" h="recipe.dir"><select className="input" value={r.direction} onChange={(e) => up((d) => (d.recipes[name].direction = e.target.value))}><option>fwd</option><option>rev</option></select></F>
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
        </div>
       </div>
      )}
    </div>
  )
}

const SECTIONS: { id: string; title: string; icon: IconName }[] = [
  { id: 'module', title: '모듈', icon: 'cube' },
  { id: 'drivers', title: '드라이버 (I/O 버스)', icon: 'io' },
  { id: 'motors', title: '모터', icon: 'motor' },
  { id: 'sensors', title: '센서 (DI)', icon: 'diag' },
  { id: 'actuators', title: '액추에이터 (DO)', icon: 'zap' },
  { id: 'handshake', title: '앞/뒤 연계 (핸드셰이크)', icon: 'link' },
  { id: 'mqtt', title: 'MQTT (상위 연계 · 이웃 탐색)', icon: 'globe' },
  { id: 'northbound', title: '상위 연계 (PLC · 로봇)', icon: 'robot' },
  { id: 'recipes', title: '레시피', icon: 'recipe' },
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
function Grid({ children }: { children: React.ReactNode }) { return <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">{children}</div> }
function Row({ children, onDel }: { children: React.ReactNode; onDel?: () => void }) {
  return (
    <div className="relative grid gap-3 rounded-xl bg-zinc-950/40 p-3 pr-12 ring-1 ring-inset ring-white/5 sm:grid-cols-3 xl:grid-cols-6">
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
/** Default divert position (mirrors Profile.divert_pos_mm in the backend). */
function divertPos(p: Profile): number {
  const L = Number(p.module.length_mm)
  const a = p.actuators.find((x: any) => x.kind === 'diverter' && x.pos_mm != null)
  if (a) return Math.min(Number(a.pos_mm), L)
  if (p.module.type === 'tilt') { const n = Math.max(4, Math.min(20, Math.round(L / 350))); return L - L / n / 2 }
  return L * 0.66
}

/** What each conveyor type needs on top of a plain belt, so its control features work. */
const TYPE_IO: Record<string, { act?: { kind: string; name: string }; sensor?: { role: string; name: string }; note: string }> = {
  diverter: { act: { kind: 'diverter', name: 'diverter' }, sensor: { role: 'divert', name: 'div_pe' },
    note: '분기 암 출력(diverter)과 분기 위치 센서(divert)가 있어야 물품별로 직진/분기를 제어합니다.' },
  tilt: { act: { kind: 'diverter', name: 'tilt' }, sensor: { role: 'divert', name: 'div_pe' },
    note: '트레이 틸트 출력(diverter)과 틸트 위치 센서(divert)가 있어야 물품별로 배출을 제어합니다.' },
  lift: { act: { kind: 'lift', name: 'lift' }, note: '리프트 상승/하강 출력(lift)이 필요합니다. 수동조작에서 동작시킬 수 있습니다.' },
}

function TypeIo({ p, up }: { p: Profile; up: (fn: (d: Profile) => void) => void }) {
  const t = useT()
  const need = TYPE_IO[p.module.type]
  if (!need) return null
  const hasAct = !need.act || p.actuators.some((a: any) => a.kind === need.act!.kind)
  const hasSensor = !need.sensor || p.sensors.some((s: any) => s.role === need.sensor!.role)
  if (hasAct && hasSensor) return null
  const add = () => up((d) => {
    const drv = d.drivers[0]?.name ?? 'sim'
    const free = (used: number[]) => { let c = 0; while (used.includes(c)) c++; return c }
    const uniq = (base: string, names: string[]) => { let n = base, k = 2; while (names.includes(n)) n = `${base}${k++}`; return n }
    if (!hasAct) d.actuators.push({ name: uniq(need.act!.name, d.actuators.map((a: any) => a.name)), driver: drv,
      do: free(d.actuators.filter((a: any) => a.driver === drv).map((a: any) => a.do)), kind: need.act!.kind, default_on: false })
    if (!hasSensor) d.sensors.push({ name: uniq(need.sensor!.name, d.sensors.map((s: any) => s.name)), driver: drv,
      di: free(d.sensors.filter((s: any) => s.driver === drv).map((s: any) => s.di)), role: need.sensor!.role, nc: false, debounce_ms: 20, pos_mm: null })
  })
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-500/10 px-4 py-3 text-sm text-amber-200 ring-1 ring-inset ring-amber-500/30">
      <Icon name="alert" size={18} />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">{t('타입')} {p.module.type}: {t('필요한 I/O가 빠져 있습니다')}</div>
        <div className="text-amber-200/75">{t(need.note)}</div>
      </div>
      <button className="btn btn-sm btn-warn" onClick={add}><Icon name="plus" size={15} />{t('필요 I/O 추가')}</button>
    </div>
  )
}
