/* Easy setup: four plain questions -> complete configuration -> wiring list -> live check.
   The backend (config/wizard.py) fills in channels, safe defaults and timing. */
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { Presets, Snapshot, WizardResult } from '../api'
import { api } from '../api'
import { Card, ErrorBar, PageHeader, Switch, useAction } from '../components'
import { roleName } from '../guide'
import { useI18n } from '../i18n'
import { Icon } from '../icons'
import { printPage } from '../native'
import { holdProps, useJog } from '../useJog'

type A = {
  name: string; type: string; length_mm: number; width_mm: number; speed_m_min: number; accumulate: boolean
  io: 'sim' | 'gpio' | 'modbus_tcp'; io_host: string; drive: string; vendor: string; serial_port: string
  gear_ratio: number | null; pulley_dia_mm: number | null; stopper: boolean; lamp: boolean; overload_contact: boolean
}
const STEPS = ['컨베이어', '크기와 속도', '연결', '내용 확인', '시운전 점검']
const TYPES: [string, string, string][] = [
  ['belt', '벨트', '벨트 위에 물품을 올려 옮깁니다'], ['roller', '롤러', '구동 롤러로 상자·파레트를 옮깁니다'],
  ['chain', '체인', '무거운 파레트를 체인으로 옮깁니다'], ['diverter', '분기', '물품을 옆 라인으로 나눕니다'],
  ['tilt', '틸트', '트레이를 기울여 배출합니다'], ['lift', '리프트', '컨베이어를 올리고 내립니다'],
]
const DRIVES: [string, string, string][] = [
  ['inverter', '인버터 · 통신', 'RS485(Modbus)로 운전과 속도를 보냅니다'], ['analog', '인버터 · 0~10V', '운전은 접점, 속도는 전압으로 보냅니다'],
  ['gpio_relay', '릴레이 ON/OFF', '정속 모터를 켜고 끕니다'], ['mdr', '24V 모터롤러', '롤러 안에 모터가 있습니다'],
  ['bldc', 'BLDC 드라이버', '통신으로 회전수를 보냅니다'], ['servo', '서보 (CANopen)', '정밀 이송용'],
]
const NOTES: Record<string, [string, string]> = {
  vendor_map: ['드라이브 통신 주소는 일반적인 예시입니다. 사용하는 모델의 매뉴얼과 비교하세요.', 'warn'],
  too_fast: ['원하는 속도가 이 모터의 최대 속도보다 빠릅니다. 최대 속도로 맞췄습니다. 감속비나 풀리 지름을 확인하세요.', 'warn'],
  too_slow: ['원하는 속도가 너무 느려 최저 5%로 맞췄습니다.', 'warn'],
  fixed_speed: ['이 구동 방식은 속도를 바꿀 수 없습니다. 항상 모터의 정격 속도로 움직입니다.', 'info'],
  handshake_reset: ['앞/뒤 컨베이어와의 I/O 연결은 채널이 바뀌어 해제했습니다. 상세 설정에서 다시 지정하세요.', 'warn'],
}

export default function Wizard({ snap }: { snap: Snapshot }) {
  const { t } = useI18n()
  const { busy, err, run } = useAction(true)
  const nav = useNavigate()
  const [step, setStep] = useState(0)
  const [res, setRes] = useState<WizardResult | null>(null)
  const [a, setA] = useState<A>(() => ({
    name: snap.module.name, type: snap.module.type === 'custom' ? 'belt' : snap.module.type, length_mm: snap.module.length_mm, width_mm: snap.module.width_mm, speed_m_min: 20, accumulate: false,
    io: snap.sim ? 'sim' : 'gpio', io_host: '192.168.0.10', drive: 'inverter', vendor: 'ls_is7', serial_port: '/dev/ttyUSB0',
    gear_ratio: null, pulley_dia_mm: null, stopper: false, lamp: true, overload_contact: false,
  }))
  const [here, setHere] = useState<Presets | null>(null)
  useEffect(() => { api.presets().then((p) => { setHere(p); if (p.serial_ports[0]) setA((x) => ({ ...x, serial_port: p.serial_ports[0] })) }).catch(() => {}) }, [])
  const set = <K extends keyof A>(k: K, v: A[K]) => setA((x) => ({ ...x, [k]: v }))
  const go = (n: number) => { if (n === 3) run(async () => { setRes(await api.wizard(a)); setStep(3) }); else setStep(n) }
  const busyRun = snap.state === 'running' || snap.state === 'manual'
  const apply = () => run(async () => { await api.saveProfile(res!.profile, 'wizard'); if (res!.ok) setStep(4); else nav('/profile') })
  const valid = a.length_mm >= 300 && a.length_mm <= 20000 && a.width_mm >= 100 && a.width_mm <= 3000 && a.speed_m_min > 0 && a.speed_m_min <= 200

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader icon="wand" title={t('쉬운 설정')} sub={t('몇 가지만 고르면 나머지는 자동으로 채워집니다.')}
        actions={<Link to="/profile" className="btn btn-sm btn-quiet">{t('상세 설정')}</Link>} />
      <ol className="mb-4 grid grid-cols-5 gap-1.5">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === step ? 'step' : undefined} className={`border-t-4 pt-1.5 text-center text-xs sm:text-sm ${i === step ? 'border-zinc-100 font-semibold text-zinc-50' : i < step ? 'border-zinc-500 text-zinc-400' : 'border-zinc-800 text-zinc-500'}`}>{t(s)}</li>
        ))}
      </ol>
      <div className="mb-3"><ErrorBar err={err} /></div>

      {step === 0 && (
        <Card title={t('어떤 컨베이어인가요?')}>
          <Tiles value={a.type} onChange={(v) => set('type', v)} options={TYPES} />
          <Field label="이름"><input className="input" value={a.name} onChange={(e) => set('name', e.target.value)} /></Field>
        </Card>
      )}

      {step === 1 && (
        <Card title={t('크기와 속도')}>
          <Num label="길이" unit="mm" v={a.length_mm} min={300} max={5000} hardMax={20000} step={50} on={(v) => set('length_mm', v)} />
          <Num label="폭" unit="mm" v={a.width_mm} min={100} max={1500} hardMax={3000} step={50} on={(v) => set('width_mm', v)} />
          <Num label="보통 속도" unit="m/min" v={a.speed_m_min} min={2} max={60} hardMax={200} step={1} on={(v) => set('speed_m_min', v)}
            hint={`${t('끝까지 가는 데 약')} ${(a.length_mm / (a.speed_m_min * 1000 / 60)).toFixed(1)}${t('초')}`} />
          <div className="mt-4 border-t border-zinc-800 pt-2">
            <Switch checked={a.accumulate} onChange={(v) => set('accumulate', v)} label={t('물품이 출구에 오면 멈추고 기다리기 (작업자나 로봇이 집어 갈 때)')} />
          </div>
        </Card>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <Card title={t('센서와 출력은 어디에 연결하나요?')}>
            <Tiles value={a.io} onChange={(v) => set('io', v as A['io'])} options={[
              ['sim', '연습 (장비 없음)', '화면 안에서만 움직입니다'], ['gpio', '라즈베리파이 GPIO', 'DI/DO HAT 에 직접 연결'], ['modbus_tcp', '리모트 I/O', '네트워크 I/O 모듈 (Modbus TCP)']]} />
            {a.io === 'gpio' && here?.gpio === false && <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-200">{t('이 컴퓨터에는 GPIO 핀이 없습니다. 이 설정은 라즈베리파이에서만 움직입니다.')}</p>}
            {a.io === 'modbus_tcp' && <Field label="I/O 모듈 IP 주소"><input className="input" value={a.io_host} onChange={(e) => set('io_host', e.target.value)} /></Field>}
          </Card>
          {a.io !== 'sim' && (
            <Card title={t('모터는 어떻게 움직이나요?')}>
              <Tiles value={a.drive} onChange={(v) => set('drive', v)} options={DRIVES} />
              {a.drive === 'inverter' && (
                <Field label="인버터 제조사">
                  <select className="input" value={a.vendor} onChange={(e) => set('vendor', e.target.value)}>
                    <option value="ls_is7">LS (iS7)</option><option value="delta">Delta (VFD / C2000)</option><option value="manual">{t('기타 — 상세 설정에서 직접 입력')}</option>
                  </select>
                </Field>
              )}
              {['inverter', 'bldc'].includes(a.drive) && <Field label="통신 포트"><input className="input" value={a.serial_port} list="ports" onChange={(e) => set('serial_port', e.target.value)} /><datalist id="ports">{here?.serial_ports.map((x) => <option key={x} value={x} />)}</datalist></Field>}
              <div className="grid gap-x-4 sm:grid-cols-2">
                <Field label="감속비 (모르면 비워 두세요)"><input className="input" type="number" min={1} placeholder={t('자동')} value={a.gear_ratio ?? ''} onChange={(e) => set('gear_ratio', +e.target.value || null)} /></Field>
                <Field label="구동 풀리/롤러 지름 mm (모르면 비워 두세요)"><input className="input" type="number" min={1} placeholder={t('자동')} value={a.pulley_dia_mm ?? ''} onChange={(e) => set('pulley_dia_mm', +e.target.value || null)} /></Field>
              </div>
            </Card>
          )}
          <Card title={t('함께 달린 장치')}>
            <div className="flex flex-col">
              <Switch checked={a.lamp} onChange={(v) => set('lamp', v)} label={t('운전 표시등')} />
              <Switch checked={a.stopper} onChange={(v) => set('stopper', v)} label={t('출구 스토퍼')} />
              <Switch checked={a.overload_contact} onChange={(v) => set('overload_contact', v)} label={t('과부하 계전기 접점 (B접점)')} />
            </div>
            <div className="sub mt-2">{t('입구·출구 센서와 비상정지는 항상 포함됩니다.')}</div>
          </Card>
        </div>
      )}

      {step === 3 && res && (
        <div className="space-y-4">
          <Card title={t('이렇게 설정됩니다')} icon="check">
            <div className="grid gap-2 sm:grid-cols-3">
              <Fact k={t('컨베이어')} v={`${t(TYPES.find((x) => x[0] === a.type)?.[1] ?? a.type)} · ${a.length_mm}×${a.width_mm}mm`} />
              <Fact k={t('보통 속도')} v={`${res.speed.m_min} m/min`} sub={`${t('최대')} ${res.speed.max_m_min} m/min`} />
              <Fact k={t('걸림 감지')} v={`${res.profile.recipes.default.jam_timeout_ms / 1000}${t('초')}`} sub={t('이송 시간에 맞춰 자동 계산')} />
            </div>
            {[...res.notes.map((n) => ({ msg: t(NOTES[n]?.[0] ?? n), warn: NOTES[n]?.[1] === 'warn' })),
              ...res.issues.filter((i) => i.level !== 'info').map((i) => ({ msg: i.msg, warn: true }))].map((n) => (
              <div key={n.msg} className={`mt-2 flex gap-2 rounded-lg px-3 py-2 text-sm ${n.warn ? 'bg-amber-500/10 text-amber-200' : 'bg-sky-500/10 text-sky-200'}`}><Icon name="alert" size={16} className="mt-0.5 shrink-0" />{n.msg}</div>
            ))}
          </Card>
          {a.io !== 'sim' && (
            <Card title={t('배선표')} icon="io" actions={<button className="btn btn-sm btn-ghost" onClick={printPage}>{t('인쇄')}</button>}>
              <table className="w-full text-sm">
                <thead><tr className="text-left text-xs text-zinc-500"><th className="py-1 font-medium">{t('장치')}</th><th className="font-medium">{t('연결할 곳')}</th><th className="font-medium">{t('이름')}</th></tr></thead>
                <tbody className="divide-y divide-zinc-800">
                  {res.wiring.map((w, i) => <tr key={i}><td className="py-2 pr-3">{w.what.split(' · ').map(t).join(' · ')}</td><td className="pr-3 font-mono font-semibold text-emerald-300">{w.where}</td><td className="text-zinc-400">{w.name}</td></tr>)}
                </tbody>
              </table>
            </Card>
          )}
          <div className="card flex flex-wrap items-center gap-3 !border-amber-700/50">
            <div className="min-w-0 flex-1 text-sm text-zinc-300">{busyRun ? t('운전 중에는 적용할 수 없습니다. 먼저 정지하세요.') : t('적용하면 지금 설정을 바꿉니다. 지금 설정은 버전 관리에 남아 있어 언제든 돌아올 수 있습니다.')}</div>
          </div>
        </div>
      )}

      {step === 4 && <Commissioning snap={snap} />}

      <div className="mt-4 flex gap-3">
        {step > 0 && step < 4 && <button className="btn btn-lg btn-ghost" disabled={busy} onClick={() => setStep(step - 1)}>{t('이전')}</button>}
        {step < 3 && <button className="btn btn-lg btn-primary ml-auto min-w-40" disabled={busy || !valid} onClick={() => go(step + 1)}>{t('다음')}</button>}
        {step === 3 && <button className="btn btn-lg btn-primary ml-auto min-w-40" disabled={busy || busyRun || !res} onClick={apply}>{t(res?.ok ? '적용하기' : '적용하고 상세 설정에서 마저 입력')}</button>}
        {step === 4 && <Link to="/" className="btn btn-lg btn-primary ml-auto min-w-40">{t('운전 화면으로')}</Link>}
      </div>
    </div>
  )
}

/** Watches live inputs: every sensor must be seen both ON and OFF once, then the direction is tried. */
function Commissioning({ snap }: { snap: Snapshot }) {
  const { lang, t } = useI18n()
  const { busy, run } = useAction()
  const seen = useRef<Record<string, { on: boolean; off: boolean }>>({})
  const [, tick] = useState(0)
  useEffect(() => {
    let changed = false
    for (const s of snap.sensors) {
      if (s.value == null) continue
      const x = (seen.current[s.name] ??= { on: false, off: false })
      if (s.value && !x.on) { x.on = true; changed = true }
      if (!s.value && !x.off) { x.off = true; changed = true }
    }
    if (changed) tick((n) => n + 1)
  }, [snap])
  const jog = useJog(snap.motors[0]?.name, 20)
  const manual = snap.state === 'manual'
  const ask: Record<string, string> = { estop: '비상정지 버튼을 눌렀다가 해제하세요', overload: '과부하 계전기의 시험 버튼을 눌러 보세요' }
  const done = snap.sensors.filter((s) => seen.current[s.name]?.on && seen.current[s.name]?.off).length
  return (
    <div className="space-y-4">
      <Card title={t('센서를 하나씩 확인하세요')} icon="io" actions={<span className="sub">{done} / {snap.sensors.length}</span>}>
        <ul className="divide-y divide-zinc-800/70">
          {snap.sensors.map((s) => {
            const x = seen.current[s.name]
            const ok = x?.on && x?.off
            return (
              <li key={s.name} className="flex items-center gap-3 py-2.5">
                <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${ok ? 'bg-emerald-600 text-white' : 'bg-zinc-800 text-zinc-500'}`}><Icon name={ok ? 'check' : 'io'} size={16} /></span>
                <div className="min-w-0 flex-1"><div className="font-medium">{roleName(s.role, lang)}</div><div className="text-sm text-zinc-400">{ok ? t('정상 동작 확인') : t(ask[s.role] ?? '센서 앞을 손으로 가렸다가 떼세요')}</div></div>
                <span className={`rounded-lg px-2.5 py-1 text-sm font-semibold ${s.value ? 'bg-amber-500 text-black' : 'bg-zinc-800 text-zinc-400'}`}>{s.value == null ? '—' : s.value ? t('감지') : t('꺼짐')}</span>
              </li>
            )
          })}
        </ul>
        {snap.sim && <div className="sub mt-2">{t('연습 모드에서는 이 점검을 건너뛰어도 됩니다.')}</div>}
      </Card>
      <Card title={t('움직이는 방향을 확인하세요')} icon="motor">
        {manual ? (
          <div className="flex flex-wrap items-center gap-3">
            <button className={`btn btn-lg flex-1 select-none ${jog.dir ? 'bg-emerald-600 text-white' : 'btn-ghost'}`} {...holdProps(jog, 'fwd')}><Icon name="chevR" size={22} />{t('누르는 동안 천천히 앞으로')}</button>
            <button className="btn btn-lg btn-ghost" disabled={busy} onClick={() => { jog.stop(); run(() => api.control('auto')) }}>{t('확인 끝')}</button>
          </div>
        ) : (
          <button className="btn btn-lg bg-violet-600 text-white hover:bg-violet-500" disabled={busy || snap.state !== 'idle'} onClick={() => run(() => api.control('manual'))}>{t('수동 모드 켜기')}</button>
        )}
        <div className="mt-3 text-sm text-zinc-400">{t('물품이 입구에서 출구 쪽으로 가야 합니다. 반대로 가면 전원을 끄고 모터 배선 두 가닥을 바꾸거나, 상세 설정에서 방향을 바꾸세요.')}</div>
      </Card>
    </div>
  )
}

function Tiles({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: [string, string, string][] }) {
  const { t } = useI18n()
  return (
    <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
      {options.map(([id, label, desc]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
          className={`min-h-20 rounded-xl p-3.5 text-left ring-1 ring-inset transition ${value === id ? 'bg-zinc-800 ring-2 ring-zinc-100' : 'bg-zinc-950/40 ring-line hover:bg-zinc-800/70'}`}>
          <div className="text-[17px] font-semibold text-zinc-50">{t(label)}</div>
          <div className="mt-0.5 text-sm text-zinc-400">{t(desc)}</div>
        </button>
      ))}
    </div>
  )
}
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  const { t } = useI18n()
  return <label className="mt-4 block"><span className="label">{t(label)}</span><div className="mt-1">{children}</div></label>
}
function Num({ label, unit, v, min, max, hardMax, step, on, hint }: { label: string; unit: string; v: number; min: number; max: number; hardMax: number; step: number; on: (v: number) => void; hint?: string }) {
  const { t } = useI18n()
  return (
    <label className="mt-3 block first:mt-0">
      <div className="flex items-baseline justify-between"><span className="text-[15px] font-medium">{t(label)}</span>{hint && <span className="sub">{hint}</span>}</div>
      <div className="mt-1 flex items-center gap-3">
        <input type="range" className="h-10 min-w-0 flex-1" min={min} max={max} step={step} value={Math.min(max, v)} onChange={(e) => on(+e.target.value)} />
        <input type="number" className="input !w-24 text-right" min={min} max={hardMax} value={v} onChange={(e) => on(+e.target.value)} /><span className="w-12 text-sm text-zinc-400">{unit}</span>
      </div>
    </label>
  )
}
function Fact({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return <div className="rounded-xl bg-zinc-950/50 px-3.5 py-2.5"><div className="text-xs text-zinc-500">{k}</div><div className="text-lg font-semibold">{v}</div>{sub && <div className="sub">{sub}</div>}</div>
}
