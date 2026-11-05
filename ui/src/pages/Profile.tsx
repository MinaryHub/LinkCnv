import { useEffect, useState } from 'react'
import type { Profile, Snapshot } from '../api'
import { api } from '../api'
import { ErrorBar, useAction } from '../components'
import { useT } from '../i18n'
import { DrvSel, F, Grid, JsonInput, Row, Section } from './formkit'
import { AuthSection, LintPanel, MotorSection, SensorSection, usePresets } from './setup'

const DRIVER_KINDS = ['sim', 'gpio', 'modbus_rtu', 'modbus_tcp', 'canopen', 'ethercat']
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
  const presets = usePresets()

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

      {!raw && <LintPanel p={p} />}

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
              <F label="폭(mm)"><input className="input" type="number" value={p.module.width_mm} onChange={(e) => up((d) => (d.module.width_mm = +e.target.value))} /></F>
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

          <MotorSection p={p} up={up} snap={snap} presets={presets} driverNames={driverNames} />

          <SensorSection p={p} up={up} snap={snap} presets={presets} driverNames={driverNames} />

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

          <AuthSection p={p} up={up} />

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
