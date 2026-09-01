import { useEffect, useState } from 'react'
import type { Profile, Snapshot } from '../api'
import { api } from '../api'
import { ErrorBar, useAction } from '../components'
import { useT } from '../i18n'

const DRIVER_KINDS = ['sim', 'gpio', 'modbus_rtu', 'modbus_tcp']
const ROLES = ['entry', 'exit', 'mid', 'estop', 'overload', 'home', 'generic']
const ACT_KINDS = ['stopper', 'lift', 'diverter', 'lamp', 'generic']
const TYPES = ['belt', 'roller', 'chain', 'tilt', 'diverter', 'lift', 'custom']

export default function ProfilePage({ snap }: { snap: Snapshot }) {
  const t = useT()
  const [p, setP] = useState<Profile | null>(null)
  const [templates, setTemplates] = useState<{ file: string; name?: string; type?: string }[]>([])
  const [raw, setRaw] = useState(false)
  const [rawText, setRawText] = useState('')
  const [saved, setSaved] = useState(false)
  const { busy, err, run } = useAction()

  useEffect(() => { api.profile().then(setP); api.templates().then(setTemplates) }, [])
  useEffect(() => { if (p) setRawText(JSON.stringify(p, null, 2)) }, [p, raw])
  if (!p) return null

  const up = (fn: (d: Profile) => void) => { const d = structuredClone(p); fn(d); setP(d) }
  const save = () => run(async () => {
    const data = raw ? JSON.parse(rawText) : p
    await api.saveProfile(data); setP(data); setSaved(true); setTimeout(() => setSaved(false), 2000)
  })
  const locked = snap.state === 'running' || snap.state === 'manual'
  const driverNames = (p.drivers ?? []).map((d: any) => d.name)

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="card flex flex-wrap items-center gap-3">
        <div>
          <div className="label">{t('프로파일 편집')}</div>
          <div className="text-sm text-zinc-400">{t('컨베이어 구조·I/O·레시피를 설정합니다. 저장하면 컨트롤러가 재시작됩니다.')}</div>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <select className="input !w-auto" defaultValue="" onChange={(e) => e.target.value && api.template(e.target.value).then((t) => { setP(t); e.target.value = '' })}>
            <option value="">{t('템플릿 불러오기…')}</option>
            {templates.map((t) => <option key={t.file} value={t.file}>{t.name ?? t.file} ({t.type})</option>)}
          </select>
          <button className={`btn btn-ghost ${raw ? '!bg-zinc-700' : ''}`} onClick={() => setRaw(!raw)}>{raw ? t('폼 보기') : 'JSON'}</button>
          <button className="btn btn-primary" disabled={busy || locked} onClick={save}>{t(saved ? '저장됨 ✓' : '저장 & 적용')}</button>
        </div>
        {locked && <div className="w-full text-sm text-amber-400">{t('운전/수동 중에는 저장할 수 없습니다. 먼저 정지하세요.')}</div>}
        <div className="w-full"><ErrorBar err={err} /></div>
      </div>

      {raw ? (
        <textarea className="input h-[60vh] font-mono text-xs" value={rawText} onChange={(e) => setRawText(e.target.value)} />
      ) : (
        <>
          <Section title="모듈">
            <Grid>
              <F label="ID"><input className="input" value={p.module.id} onChange={(e) => up((d) => (d.module.id = e.target.value))} /></F>
              <F label="이름"><input className="input" value={p.module.name} onChange={(e) => up((d) => (d.module.name = e.target.value))} /></F>
              <F label="타입"><select className="input" value={p.module.type} onChange={(e) => up((d) => (d.module.type = e.target.value))}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></F>
              <F label="길이(mm)"><input className="input" type="number" value={p.module.length_mm} onChange={(e) => up((d) => (d.module.length_mm = +e.target.value))} /></F>
              <F label="제어주기(ms)"><input className="input" type="number" value={p.control_period_ms} onChange={(e) => up((d) => (d.control_period_ms = +e.target.value))} /></F>
              <F label="워치독(ms)"><input className="input" type="number" value={p.watchdog_ms} onChange={(e) => up((d) => (d.watchdog_ms = +e.target.value))} /></F>
            </Grid>
          </Section>

          <Section title="드라이버 (I/O 버스)" onAdd={() => up((d) => d.drivers.push({ name: `drv${d.drivers.length + 1}`, kind: 'gpio', params: {} }))}>
            {p.drivers.map((dr: any, i: number) => (
              <Row key={i} onDel={() => up((d) => d.drivers.splice(i, 1))}>
                <F label="이름"><input className="input" value={dr.name} onChange={(e) => up((d) => (d.drivers[i].name = e.target.value))} /></F>
                <F label="종류"><select className="input" value={dr.kind} onChange={(e) => up((d) => (d.drivers[i].kind = e.target.value))}>{DRIVER_KINDS.map((k) => <option key={k}>{k}</option>)}</select></F>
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
                <F label="NC 접점"><label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={s.nc} onChange={(e) => up((d) => (d.sensors[i].nc = e.target.checked))} /> {t('활성=LOW')}</label></F>
                <F label="디바운스(ms)"><input className="input" type="number" value={s.debounce_ms} onChange={(e) => up((d) => (d.sensors[i].debounce_ms = +e.target.value))} /></F>
              </Row>
            ))}
          </Section>

          <Section title="액추에이터 (DO)" onAdd={() => up((d) => d.actuators.push({ name: `act${d.actuators.length + 1}`, driver: driverNames[0], do: 0, kind: 'generic', default_on: false }))}>
            {p.actuators.map((a: any, i: number) => (
              <Row key={i} onDel={() => up((d) => d.actuators.splice(i, 1))}>
                <F label="이름"><input className="input" value={a.name} onChange={(e) => up((d) => (d.actuators[i].name = e.target.value))} /></F>
                <F label="드라이버"><DrvSel v={a.driver} names={driverNames} onChange={(v) => up((d) => (d.actuators[i].driver = v))} /></F>
                <F label="DO 채널"><input className="input" type="number" value={a.do} onChange={(e) => up((d) => (d.actuators[i].do = +e.target.value))} /></F>
                <F label="종류"><select className="input" value={a.kind} onChange={(e) => up((d) => (d.actuators[i].kind = e.target.value))}>{ACT_KINDS.map((k) => <option key={k}>{k}</option>)}</select></F>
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
              <F label="상류 BUSY 시 자동 운전"><label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={p.handshake.auto_start} onChange={(e) => up((d) => (d.handshake.auto_start = e.target.checked))} /> {t('사용')}</label></F>
              <F label="BUSY 유지(ms)"><input className="input" type="number" value={p.handshake.hold_ms} onChange={(e) => up((d) => (d.handshake.hold_ms = +e.target.value))} /></F>
              <F label="인계 타임아웃(ms)"><input className="input" type="number" value={p.handshake.handoff_timeout_ms} onChange={(e) => up((d) => (d.handshake.handoff_timeout_ms = +e.target.value))} /></F>
              <F label="READY 조건: 입구 비어있음"><label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={p.handshake.ready_requires_entry_clear} onChange={(e) => up((d) => (d.handshake.ready_requires_entry_clear = e.target.checked))} /> {t('필수')}</label></F>
            </Row>
          </Section>

          <Section title="MQTT (상위 연계 · 이웃 탐색)">
            <Row>
              <F label="사용"><label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={p.mqtt.enabled} onChange={(e) => up((d) => (d.mqtt.enabled = e.target.checked))} /> {t('활성')}</label></F>
              <F label="브로커 호스트"><input className="input" value={p.mqtt.host} onChange={(e) => up((d) => (d.mqtt.host = e.target.value))} /></F>
              <F label="포트"><input className="input" type="number" value={p.mqtt.port} onChange={(e) => up((d) => (d.mqtt.port = +e.target.value))} /></F>
              <F label="토픽 접두어"><input className="input" value={p.mqtt.base_topic} onChange={(e) => up((d) => (d.mqtt.base_topic = e.target.value))} /></F>
              <F label="사용자"><input className="input" value={p.mqtt.username ?? ''} onChange={(e) => up((d) => (d.mqtt.username = e.target.value || null))} /></F>
              <F label="비밀번호"><input className="input" type="password" value={p.mqtt.password ?? ''} onChange={(e) => up((d) => (d.mqtt.password = e.target.value || null))} /></F>
            </Row>
          </Section>

          <Section title="상위 연계 (PLC · 로봇)">
            <Row>
              <F label="Modbus TCP 서버"><label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={p.northbound.modbus_server.enabled} onChange={(e) => up((d) => (d.northbound.modbus_server.enabled = e.target.checked))} /> {t('활성')}</label></F>
              <F label="포트"><input className="input" type="number" value={p.northbound.modbus_server.port} onChange={(e) => up((d) => (d.northbound.modbus_server.port = +e.target.value))} /></F>
              <F label="Unit ID"><input className="input" type="number" value={p.northbound.modbus_server.unit} onChange={(e) => up((d) => (d.northbound.modbus_server.unit = +e.target.value))} /></F>
              <F label="로봇 게이트웨이"><label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={p.northbound.robot.enabled} onChange={(e) => up((d) => (d.northbound.robot.enabled = e.target.checked))} /> {t('활성')}</label></F>
              <F label="픽 타임아웃(ms)"><input className="input" type="number" value={p.northbound.robot.pick_timeout_ms} onChange={(e) => up((d) => (d.northbound.robot.pick_timeout_ms = +e.target.value))} /></F>
            </Row>
          </Section>

          <Section title="레시피" onAdd={() => up((d) => (d.recipes[`recipe${Object.keys(d.recipes).length + 1}`] = { speed_pct: 50, direction: 'fwd', jam_timeout_ms: 8000, release_delay_ms: 0, stop_at_exit: false, idle_stop_ms: 0 }))}>
            {Object.entries(p.recipes).map(([name, r]: [string, any]) => (
              <Row key={name} onDel={Object.keys(p.recipes).length > 1 && name !== p.active_recipe ? () => up((d) => delete d.recipes[name]) : undefined}>
                <F label="이름"><input className="input" value={name} onChange={(e) => up((d) => { const v = d.recipes[name]; delete d.recipes[name]; d.recipes[e.target.value] = v; if (d.active_recipe === name) d.active_recipe = e.target.value })} /></F>
                <F label="속도 %"><input className="input" type="number" min={0} max={100} value={r.speed_pct} onChange={(e) => up((d) => (d.recipes[name].speed_pct = +e.target.value))} /></F>
                <F label="방향"><select className="input" value={r.direction} onChange={(e) => up((d) => (d.recipes[name].direction = e.target.value))}><option>fwd</option><option>rev</option></select></F>
                <F label="잼 타임아웃(ms)"><input className="input" type="number" value={r.jam_timeout_ms} onChange={(e) => up((d) => (d.recipes[name].jam_timeout_ms = +e.target.value))} /></F>
                <F label="방출 지연(ms)"><input className="input" type="number" value={r.release_delay_ms} onChange={(e) => up((d) => (d.recipes[name].release_delay_ms = +e.target.value))} /></F>
                <F label="출구 정지(축적)"><label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={r.stop_at_exit} onChange={(e) => up((d) => (d.recipes[name].stop_at_exit = e.target.checked))} /> {t('사용')}</label></F>
                <F label="무부하 정지(ms)"><input className="input" type="number" value={r.idle_stop_ms} onChange={(e) => up((d) => (d.recipes[name].idle_stop_ms = +e.target.value))} /></F>
                <F label="활성"><label className="flex h-9 items-center gap-2 text-sm"><input type="radio" checked={p.active_recipe === name} onChange={() => up((d) => (d.active_recipe = name))} /> {t('기본')}</label></F>
              </Row>
            ))}
          </Section>
        </>
      )}
    </div>
  )
}

function Section({ title, children, onAdd }: { title: string; children: React.ReactNode; onAdd?: () => void }) {
  const t = useT()
  return (
    <section className="card">
      <div className="flex items-center justify-between">
        <span className="label">{t(title)}</span>
        {onAdd && <button className="btn btn-ghost !px-3 !py-1 !text-sm" onClick={onAdd}>{t('+ 추가')}</button>}
      </div>
      <div className="mt-2 space-y-2">{children}</div>
    </section>
  )
}
function Grid({ children }: { children: React.ReactNode }) { return <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">{children}</div> }
function Row({ children, onDel }: { children: React.ReactNode; onDel?: () => void }) {
  return (
    <div className="relative grid gap-3 rounded-xl bg-zinc-800/50 p-3 pr-12 sm:grid-cols-3 lg:grid-cols-6">
      {children}
      {onDel && <button className="absolute right-2 top-2 rounded-lg px-2 py-1 text-zinc-500 hover:bg-red-900/50 hover:text-red-300" onClick={onDel}>✕</button>}
    </div>
  )
}
function F({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  const t = useT()
  return <label className={`block ${wide ? 'sm:col-span-3' : ''}`}><span className="label">{t(label)}</span><div className="mt-1">{children}</div></label>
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
