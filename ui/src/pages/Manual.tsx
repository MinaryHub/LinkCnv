import { useState } from 'react'
import type { Snapshot } from '../api'
import { api } from '../api'
import { Dot, ErrorBar, useAction } from '../components'
import { useT } from '../i18n'
import { Perm, useCan } from '../auth'

export default function Manual({ snap }: { snap: Snapshot }) {
  const can = useCan()
  const t = useT()
  const { busy, err, run } = useAction()
  const [speed, setSpeed] = useState(30)
  const manual = snap.state === 'manual'
  const motor = snap.motors[0]?.name

  const jogStart = (direction: 'fwd' | 'rev') => run(() => api.jog({ motor, direction, speed_pct: speed, run: true }))
  const jogStop = () => run(() => api.jog({ motor, direction: 'fwd', speed_pct: 0, run: false }))

  return (
    <div className="mx-auto grid max-w-4xl gap-4 md:grid-cols-2">
      <Perm perm="manual" className="contents-fieldset">
      <section className="card md:col-span-2 flex items-center gap-4">
        <div>
          <div className="label">{t('모드')}</div>
          <div className="text-xl font-bold">{t(manual ? '수동 조작' : '자동')}</div>
        </div>
        <div className="ml-auto flex gap-2">
          <button className="btn btn-ghost" disabled={busy || snap.state !== 'idle'} onClick={() => run(() => api.control('manual'))}>{t('수동 진입')}</button>
          <button className="btn btn-primary" disabled={busy || !manual} onClick={() => run(() => api.control('auto'))}>{t('자동 복귀')}</button>
        </div>
      </section>
      <div className="md:col-span-2"><ErrorBar err={err} /></div>
      {!manual && <div className="md:col-span-2 text-sm text-zinc-500">{t('수동 조작은 대기(idle) 상태에서 "수동 진입" 후 가능합니다.')}</div>}

      <section className="card">
        <div className="label">{t('모터 조그')} {motor && <span className="text-zinc-300">({motor})</span>}</div>
        <div className="mt-3 flex items-center gap-3">
          <span className="text-sm text-zinc-400">{t('속도')}</span>
          <input type="range" min={5} max={100} step={5} value={speed} onChange={(e) => setSpeed(+e.target.value)} className="flex-1 accent-emerald-500" />
          <span className="w-12 text-right font-semibold tabular-nums">{speed}%</span>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <button className="btn btn-lg btn-ghost" disabled={!manual || busy}
            onPointerDown={() => jogStart('rev')} onPointerUp={jogStop} onPointerLeave={() => manual && jogStop()}>{t('◀ 역방향')}</button>
          <button className="btn btn-lg btn-ghost" disabled={!manual || busy}
            onPointerDown={() => jogStart('fwd')} onPointerUp={jogStop} onPointerLeave={() => manual && jogStop()}>{t('정방향 ▶')}</button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <button className="btn btn-primary" disabled={!manual || busy} onClick={() => jogStart('fwd')}>{t('연속 정방향')}</button>
          <button className="btn btn-danger" disabled={!manual || busy} onClick={jogStop}>{t('모터 정지')}</button>
        </div>
        {snap.motors[0] && (
          <div className="mt-3 text-sm text-zinc-400">
            {t('상태:')} {snap.motors[0].running ? `${snap.motors[0].direction.toUpperCase()} ${snap.motors[0].speed_pct}%` : t('정지')} · {snap.motors[0].actual_hz.toFixed(1)}Hz · {snap.motors[0].current_a.toFixed(1)}A
          </div>
        )}
      </section>

      <section className="card">
        <div className="label">{t('액추에이터 (DO)')}</div>
        <ul className="mt-2 divide-y divide-zinc-800">
          {snap.outputs.map((o) => (
            <li key={o.name} className="flex items-center justify-between py-2">
              <span className="flex items-center gap-2 text-sm"><Dot on={o.value} color="amber" /> {o.name} <span className="text-xs text-zinc-500">{o.kind}</span></span>
              <div className="flex gap-1">
                <button className={`btn !py-1.5 !text-sm ${o.value ? 'btn-warn' : 'btn-ghost'}`} disabled={!manual || busy} onClick={() => run(() => api.setDo(o.name, true))}>ON</button>
                <button className={`btn !py-1.5 !text-sm ${!o.value ? 'btn-ghost !bg-zinc-700' : 'btn-ghost'}`} disabled={!manual || busy} onClick={() => run(() => api.setDo(o.name, false))}>OFF</button>
              </div>
            </li>
          ))}
          {snap.outputs.length === 0 && <li className="py-2 text-sm text-zinc-500">{t('액추에이터 없음')}</li>}
        </ul>
        <div className="label mt-4">{t('센서 (DI)')}</div>
        <ul className="mt-2 divide-y divide-zinc-800">
          {snap.sensors.map((s) => (
            <li key={s.name} className="flex items-center justify-between py-2 text-sm">
              <span>{s.name} <span className="text-xs text-zinc-500">{s.role}</span></span>
              <div className="flex items-center gap-2">
                {snap.sim && can('sim') && (
                  <>
                    <button className="btn btn-ghost !px-2 !py-1 !text-xs" onClick={() => run(() => api.sim({ op: 'force_di', ch: chOf(snap, s.name), value: true }))}>{t('강제 ON')}</button>
                    <button className="btn btn-ghost !px-2 !py-1 !text-xs" onClick={() => run(() => api.sim({ op: 'force_di', ch: chOf(snap, s.name) }))}>{t('해제')}</button>
                  </>
                )}
                <Dot on={s.value} color={s.role === 'estop' ? 'red' : 'emerald'} />
              </div>
            </li>
          ))}
        </ul>
      </section>
      </Perm>
    </div>
  )
}

// channel lookup cache from profile (sim only)
let chMap: Record<string, number> = {}
api.profile().then((p) => { for (const s of p.sensors ?? []) chMap[s.name] = s.di }).catch(() => {})
function chOf(_snap: Snapshot, name: string) { return chMap[name] }
