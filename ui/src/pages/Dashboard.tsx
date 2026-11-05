import { Link } from 'react-router-dom'
import type { Snapshot } from '../api'
import { api } from '../api'
import { Dot, ErrorBar, StateBadge, useAction } from '../components'
import { useT } from '../i18n'
import { Perm, useCan } from '../auth'

export default function Dashboard({ snap }: { snap: Snapshot }) {
  const t = useT()
  const { busy, err, run } = useAction()
  const s = snap.state
  const motor = snap.motors[0]
  const can = useCan()
  return (
    <div className="mx-auto grid max-w-6xl gap-4 lg:grid-cols-3">
      {/* control */}
      <section className="card flex flex-col gap-4 lg:col-span-1">
        <div className="flex items-center justify-between">
          <span className="label">{t('모듈 상태')}</span>
          <span className="text-xs text-zinc-500">loop {snap.loop_ms}ms</span>
        </div>
        <div className="flex justify-center py-2"><StateBadge state={s} big /></div>
        <ErrorBar err={err} />
        <Perm perm="run" className="grid grid-cols-2 gap-3">
          <button className="btn btn-lg btn-primary" disabled={busy || s !== 'idle'} onClick={() => run(() => api.control('start'))}>▶ {t('운전')}</button>
          <button className="btn btn-lg btn-ghost" disabled={busy || s !== 'running'} onClick={() => run(() => api.control('stop'))}>■ {t('정지')}</button>
          <button className="btn btn-lg btn-warn" disabled={busy || !['jam', 'fault', 'estop', 'init'].includes(s)} onClick={() => run(() => api.control('reset'))}>↺ {t('리셋')}</button>
          <button className="btn btn-lg btn-ghost" disabled={busy || s !== 'running'} onClick={() => run(() => api.control('release'))}>⤴ {t('방출')}</button>
        </Perm>
        <div>
          <span className="label">{t('레시피')}</span>
          <div className="mt-1 flex flex-wrap gap-2">
            <Perm perm="run" className="flex flex-wrap gap-2"><RecipePicker snap={snap} onPick={(n) => run(() => api.recipe(n))} /></Perm>
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center text-sm">
            <Stat k={t('속도')} v={`${snap.recipe_cfg.speed_pct}%`} />
            <Stat k={t('방향')} v={t(snap.recipe_cfg.direction === 'rev' ? '역' : '정')} />
            <Stat k={t('잼 T/O')} v={`${Number(snap.recipe_cfg.jam_timeout_ms) / 1000}s`} />
          </div>
        </div>
      </section>

      {/* conveyor view */}
      <section className="card lg:col-span-2">
        <span className="label">{t('컨베이어')}</span>
        <ConveyorView snap={snap} />
        <div className="mt-3 grid grid-cols-4 gap-2 text-center">
          <Stat k={t('입고')} v={snap.counts.in} />
          <Stat k={t('출고')} v={snap.counts.out} />
          <Stat k={t('이송 중')} v={snap.items_in_transit} />
          <Stat k={t('잼')} v={snap.counts.jams} warn={snap.counts.jams > 0} />
        </div>
        {snap.sim && can('sim') && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-zinc-700 p-2 text-sm">
            <span className="text-zinc-400">{t('시뮬레이션:')}</span>
            <button className="btn btn-ghost !py-1.5 !text-sm" onClick={() => run(() => api.sim({ op: 'inject' }))}>{t('+ 물품 투입')}</button>
            <button className="btn btn-ghost !py-1.5 !text-sm" onClick={() => run(() => api.sim({ op: 'fault', code: 21 }))}>{t('모터 고장')}</button>
            <button className="btn btn-danger !py-1.5 !text-sm" onClick={() => run(() => api.sim({ op: 'estop', pressed: true }))}>{t('E-Stop 누름')}</button>
            <button className="btn btn-ghost !py-1.5 !text-sm" onClick={() => run(() => api.sim({ op: 'estop', pressed: false }))}>{t('E-Stop 해제')}</button>
            <Link to="/sim" className="ml-auto text-sm text-emerald-400 hover:underline">{t('3D 시뮬레이션 →')}</Link>
          </div>
        )}
      </section>

      {/* neighbour link */}
      {snap.link && <LinkPanel snap={snap} />}

      {/* robot */}
      {snap.robot?.enabled && (
        <section className="card lg:col-span-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="label">{t('로봇 연계')}</span>
            {snap.robot.task ? (
              <span className="rounded-lg bg-amber-500/20 px-3 py-1 text-sm text-amber-300">
                {t('픽 요청 중:')} {snap.robot.task.carrier ?? t('(무기명)')} @ {t('출구')}
              </span>
            ) : (
              <span className="text-sm text-zinc-500">{t('대기 중')}</span>
            )}
            <span className="flex items-center gap-1.5 text-sm"><Dot on={snap.robot.place_ready} /> {t('플레이스 가능')}</span>
            <span className="ml-auto text-xs text-zinc-500">{t('픽')} {snap.robot.stats.picks} · {t('플레이스')} {snap.robot.stats.places}{snap.robot.stats.timeouts > 0 && <span className="text-amber-400"> · {t('타임아웃')} {snap.robot.stats.timeouts}</span>}</span>
            {snap.robot.task && can('robot') && <button className="btn btn-ghost !py-1.5 !text-sm" onClick={() => run(() => api.robotDone())}>{t('픽 완료 처리')}</button>}
          </div>
        </section>
      )}

      {/* I/O */}
      <section className="card">
        <span className="label">{t('센서 (DI)')}</span>
        <ul className="mt-2 divide-y divide-zinc-800">
          {snap.sensors.map((x) => (
            <li key={x.name} className="flex items-center justify-between py-2 text-sm">
              <span>{x.name} <span className="text-xs text-zinc-500">{x.role}</span></span>
              <Dot on={x.value} color={x.role === 'estop' || x.role === 'overload' ? 'red' : 'emerald'} />
            </li>
          ))}
        </ul>
      </section>
      <section className="card">
        <span className="label">{t('출력 (DO)')}</span>
        <ul className="mt-2 divide-y divide-zinc-800">
          {snap.outputs.map((x) => (
            <li key={x.name} className="flex items-center justify-between py-2 text-sm">
              <span>{x.name} <span className="text-xs text-zinc-500">{x.kind}</span></span>
              <Dot on={x.value} color="amber" />
            </li>
          ))}
        </ul>
      </section>
      <section className="card">
        <span className="label">{t('모터')}</span>
        {snap.motors.map((m) => (
          <div key={m.name} className="mt-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="font-medium">{m.name}</span>
              <span className={`rounded px-2 py-0.5 text-xs ${m.fault ? 'bg-red-700' : m.running ? 'bg-emerald-700' : 'bg-zinc-700'}`}>
                {m.fault ? `FAULT ${m.fault_code}` : m.running ? (m.direction === 'rev' ? 'REV' : 'FWD') : 'STOP'}
              </span>
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center">
              <Stat k={t('지령')} v={`${m.speed_pct.toFixed(0)}%`} />
              <Stat k={t('출력')} v={`${m.actual_hz.toFixed(1)}Hz`} />
              <Stat k={t('전류')} v={`${m.current_a.toFixed(1)}A`} />
            </div>
            {m.raw?.ao_signal != null && (
              <div className="mt-1 text-xs text-zinc-400">{t('아날로그 지령')} <span className="tabular-nums text-emerald-300">{Number(m.raw.ao_signal).toFixed(2)}{m.raw.ao_unit}</span>{m.raw.hz_estimated ? <span className="text-zinc-500"> · Hz {t('추정')}</span> : null}</div>
            )}
          </div>
        ))}
        {motor == null && <div className="mt-2 text-sm text-zinc-500">{t('모터 없음')}</div>}
        <div className="mt-3 text-xs text-zinc-500">
          {t('드라이버:')} {Object.entries(snap.drivers).map(([k, v]) => <span key={k} className={`mr-2 ${v ? 'text-emerald-400' : 'text-red-400'}`}>{k}</span>)}
          · {t('가동')} {Math.floor(snap.uptime_s / 60)}{t('분')}
        </div>
      </section>
    </div>
  )
}

function LinkPanel({ snap }: { snap: Snapshot }) {
  const t = useT()
  const l = snap.link!
  const side = (label: string, id: string | null, mode: string, sig: { k: string; v: boolean; color: string }[], seen: number | null) => (
    <div className="flex-1 rounded-xl bg-zinc-800/60 p-3">
      <div className="flex items-center justify-between">
        <span className="label">{label}</span>
        <span className="text-[10px] text-zinc-500">{mode}</span>
      </div>
      <div className="mt-1 truncate font-semibold">{mode === 'none' ? <span className="text-zinc-500">{t('연결 없음')}</span> : (id ?? 'HW')}</div>
      {mode !== 'none' && (
        <div className="mt-2 flex gap-4 text-sm">
          {sig.map((s) => <span key={s.k} className="flex items-center gap-1.5"><Dot on={s.v} color={s.color} />{s.k}</span>)}
        </div>
      )}
      {seen && <div className="mt-1 text-[10px] text-zinc-500">last msg {Math.round(Date.now() / 1000 - seen)}s ago</div>}
    </div>
  )
  return (
    <section className="card lg:col-span-3">
      <div className="flex items-center gap-3">
        <span className="label">{t('앞/뒤 컨베이어 연계')}</span>
        <span className={`text-xs ${l.mqtt ? 'text-emerald-400' : 'text-zinc-500'}`}>{t(l.mqtt ? 'MQTT 연결' : 'MQTT 미연결')}</span>
        <span className="ml-auto text-xs text-zinc-500">{t('인계 수신')} {l.stats.handoffs_in} · {t('인계 송출')} {l.stats.handoffs_out}{l.stats.handoff_timeouts > 0 && <span className="text-amber-400"> · {t('타임아웃')} {l.stats.handoff_timeouts}</span>}</span>
      </div>
      <div className="mt-3 flex items-stretch gap-3">
        {side(t('상류 (앞)'), l.upstream.id, l.upstream.mode, [
          { k: t('상류 BUSY'), v: l.upstream.busy, color: 'amber' }, { k: t('내 READY'), v: l.upstream.ready_out, color: 'emerald' }], l.upstream.seen)}
        <div className="flex flex-col items-center justify-center px-1 text-zinc-500">
          <span className="text-2xl">→</span>
          <span className="text-xs font-semibold text-zinc-300">{snap.module.id}</span>
          <span className="text-2xl">→</span>
        </div>
        {side(t('하류 (뒤)'), l.downstream.id, l.downstream.mode, [
          { k: t('하류 READY'), v: l.downstream.ready, color: 'emerald' }, { k: t('내 BUSY'), v: l.downstream.busy_out, color: 'amber' }], l.downstream.seen)}
      </div>
      {(snap.carriers.length > 0 || l.incoming_carriers.length > 0 || snap.exit_carrier) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-zinc-500">{t('캐리어:')}</span>
          {l.incoming_carriers.map((c) => <span key={'in' + c} className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-400">↓ {c}</span>)}
          {snap.carriers.map((c) => <span key={c} className="rounded bg-amber-500/20 px-2 py-0.5 text-amber-300">{c}</span>)}
          {snap.exit_carrier && <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-emerald-300">{t('출구')} {snap.exit_carrier}</span>}
        </div>
      )}
      {Object.keys(l.discovered).length > 0 && (
        <div className="mt-3 text-xs text-zinc-500">
          {t('네트워크 모듈:')} {Object.entries(l.discovered).map(([id, d]) => (
            <a key={id} href={d.ip ? `http://${d.ip}:8080/` : undefined} target="_blank" rel="noreferrer"
              className={`mr-2 ${d.online === false ? 'line-through' : 'text-sky-400 hover:underline'}`}>{id}{d.name ? ` (${d.name})` : ''}</a>
          ))}
        </div>
      )}
    </section>
  )
}

function Stat({ k, v, warn }: { k: string; v: string | number; warn?: boolean }) {
  return (
    <div className="rounded-lg bg-zinc-800/60 px-2 py-1.5">
      <div className="text-[10px] uppercase tracking-wider text-zinc-500">{k}</div>
      <div className={`text-lg font-semibold tabular-nums ${warn ? 'text-amber-400' : ''}`}>{v}</div>
    </div>
  )
}

function RecipePicker({ snap, onPick }: { snap: Snapshot; onPick: (n: string) => void }) {
  // recipe names are not in snapshot; read from profile lazily
  return <RecipeList current={snap.recipe} onPick={onPick} />
}

import { useEffect, useState } from 'react'
function RecipeList({ current, onPick }: { current: string; onPick: (n: string) => void }) {
  const [names, setNames] = useState<string[]>([current])
  useEffect(() => { api.profile().then((p) => setNames(Object.keys(p.recipes ?? {}))).catch(() => {}) }, [current])
  return (
    <>
      {names.map((n) => (
        <button key={n} onClick={() => onPick(n)}
          className={`rounded-lg px-3 py-1.5 text-sm ${n === current ? 'bg-emerald-600 text-white' : 'bg-zinc-800 text-zinc-300'}`}>{n}</button>
      ))}
    </>
  )
}

function ConveyorView({ snap }: { snap: Snapshot }) {
  const entry = snap.sensors.find((s) => s.role === 'entry')?.value
  const exit = snap.sensors.find((s) => s.role === 'exit')?.value
  const running = snap.motors.some((m) => m.running)
  const rev = snap.motors[0]?.direction === 'rev'
  const stopper = snap.outputs.find((o) => o.kind === 'stopper')?.value
  const len = snap.sim?.length_mm ?? snap.module.length_mm
  return (
    <div className="relative mt-3 h-28 select-none">
      {/* belt */}
      <div className="absolute left-4 right-4 top-10 h-10 overflow-hidden rounded-md border border-zinc-700 bg-zinc-800">
        <div className={`h-full w-[200%] bg-[repeating-linear-gradient(90deg,#3f3f46_0_24px,#27272a_24px_48px)] ${running ? (rev ? 'animate-[belt_1s_linear_infinite_reverse]' : 'animate-[belt_1s_linear_infinite]') : ''}`} />
      </div>
      <style>{`@keyframes belt { from { transform: translateX(-48px) } to { transform: translateX(0) } }`}</style>
      {/* items */}
      {snap.sim?.items.map((it) => (
        <div key={it.id} className="absolute top-5 flex h-8 min-w-14 -translate-x-1/2 items-center justify-center rounded bg-amber-500 px-1 text-[10px] font-bold text-black shadow"
          style={{ left: `calc(1rem + (100% - 2rem) * ${Math.max(0, Math.min(1, it.pos_mm / len)).toFixed(3)})` }}>{it.id}</div>
      ))}
      {/* sensors */}
      <Sensor x="left-2" on={entry} label="IN" />
      <Sensor x="right-2" on={exit} label="OUT" />
      {stopper && <div className="absolute right-3 top-6 h-16 w-1.5 rounded bg-red-500" title="stopper" />}
      <div className="absolute bottom-0 left-4 text-xs text-zinc-500">{snap.module.type} · {len}mm</div>
    </div>
  )
}
function Sensor({ x, on, label }: { x: string; on: boolean | null | undefined; label: string }) {
  return (
    <div className={`absolute ${x} top-0 flex flex-col items-center gap-1 text-[10px] text-zinc-400`}>
      <Dot on={on} /> {label}
    </div>
  )
}
