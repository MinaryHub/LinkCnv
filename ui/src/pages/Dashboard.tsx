import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Snapshot } from '../api'
import { api } from '../api'
import { Card, Dot, ErrorBar, Segmented, Stat, stateLabel, stateTone, useAction } from '../components'
import Conveyor3D from '../Conveyor3D'
import { Perm, useCan } from '../auth'
import { useT } from '../i18n'
import { Icon } from '../icons'
import { HelpLabel, TipBody, useHelp, useTip } from '../tooltip'
import { DIVERT_MODE, TYPE_IO, addTypeIo } from '../typeIo'

export default function Dashboard({ snap }: { snap: Snapshot }) {
  const t = useT()
  const { run } = useAction()
  const can = useCan()
  const estopped = snap.state === 'estop'
  const routedType = snap.module.type === 'diverter' || snap.module.type === 'tilt'
  const dv = routedType && snap.divert?.enabled ? snap.divert : null
  return (
    <div className="mx-auto grid max-w-[1600px] gap-4 xl:grid-cols-12">
      {/* conveyor */}
      <Card className="flex flex-col xl:col-span-8" bodyClass="flex flex-1 flex-col" title={t('컨베이어')} icon="cube"
        actions={<>
          <Link to="/sim" className="btn btn-sm btn-quiet"><Icon name="cube" size={15} />{t('3D 뷰')}</Link>
          {snap.sim && can('sim') && (<>
          <span className="sub hidden sm:inline">{t('시뮬레이션')}</span>
          <button className="btn btn-sm btn-ghost" title={dv ? t('레시피의 분기 모드대로 경로 결정') : undefined} onClick={() => run(() => api.sim({ op: 'inject' }))}><Icon name="plus" size={15} />{t('물품 투입')}</button>
          {dv && <button className="btn btn-sm btn-ghost" title={t('이 물품은 분기 라인으로 보냄')} onClick={() => run(() => api.sim({ op: 'inject', divert: true }))}><Icon name="split" size={15} />{t('분기 투입')}</button>}
          <button className="btn btn-sm btn-ghost" onClick={() => run(() => api.sim({ op: 'fault', code: 21 }))}><Icon name="zap" size={15} />{t('모터 고장')}</button>
          <button className={`btn btn-sm ${estopped ? 'btn-ghost' : 'btn-danger'}`} onClick={() => run(() => api.sim({ op: 'estop', pressed: !estopped }))}>
            {t(estopped ? 'E-Stop 해제' : 'E-Stop 누름')}
          </button>
          </>)}
        </>}>
        <Conveyor3D snap={snap} className="h-[280px] sm:h-[340px] xl:h-auto xl:min-h-[340px] xl:flex-1" />
        <div className={`mt-3 grid grid-cols-2 gap-2 ${dv ? 'sm:grid-cols-5' : 'sm:grid-cols-4'}`}>
          <Stat h="입고" k={t('입고')} v={snap.counts.in} />
          <Stat h="출고" k={t('출고')} v={snap.counts.out} />
          {dv && <Stat h="분기" k={t('분기')} v={snap.counts.divert ?? 0} />}
          <Stat h="이송 중" k={t('이송 중')} v={snap.items_in_transit} tone="accent" />
          <Stat h="잼" k={t('잼')} v={snap.counts.jams} warn={snap.counts.jams > 0} />
        </div>
      </Card>

      {/* control + recipe */}
      <div className="flex flex-col gap-4 xl:col-span-4">
        <ControlCard snap={snap} />
        {routedType && <DivertCard snap={snap} />}
        {snap.module.type === 'lift' && <LiftCard snap={snap} />}
        <RecipeCard snap={snap} />
      </div>

      <IoCard snap={snap} />
      <MotorCard snap={snap} />

      {snap.link && <LinkPanel snap={snap} />}
      {snap.robot?.enabled && <RobotPanel snap={snap} />}
    </div>
  )
}

/* ------------------------------------------------------------------ control */
function ControlCard({ snap }: { snap: Snapshot }) {
  const t = useT()
  const { busy, err, run } = useAction()
  const s = snap.state
  return (
    <Card title={t('운전 제어')} icon="play" actions={<HelpLabel k="loop" className="sub">loop {snap.loop_ms}ms</HelpLabel>}>
      <div className={`mb-3 rounded-xl px-4 py-3 ring-1 ring-inset ${stateTone[s] ?? stateTone.init}`}>
        <div className="text-[11px] font-medium uppercase tracking-wider opacity-70">{t('모듈 상태')}</div>
        <div className="text-3xl font-bold tracking-tight">{t(stateLabel[s] ?? s)}</div>
      </div>
      <ErrorBar err={err} />
      <Perm perm="run" className="mt-2 grid grid-cols-2 gap-2">
        <button className="btn btn-lg btn-primary" disabled={busy || s !== 'idle'} onClick={() => run(() => api.control('start'))}><Icon name="play" size={20} />{t('운전')}</button>
        <button className="btn btn-lg btn-ghost" disabled={busy || s !== 'running'} onClick={() => run(() => api.control('stop'))}><Icon name="stop" size={20} />{t('정지')}</button>
        <button className="btn btn-lg btn-warn" disabled={busy || !['jam', 'fault', 'estop', 'init', 'idle'].includes(s)} title={t('알람 해제 + 컨베이어 위 물품 모두 제거')} onClick={() => run(() => api.control('reset'))}><Icon name="reset" size={20} />{t('리셋')}</button>
        <button className="btn btn-lg btn-ghost" disabled={busy || s !== 'running'} onClick={() => run(() => api.control('release'))}><Icon name="release" size={20} />{t('방출')}</button>
      </Perm>
    </Card>
  )
}

function RecipeCard({ snap }: { snap: Snapshot }) {
  const t = useT()
  const { busy, err, run } = useAction()
  const [names, setNames] = useState<string[]>([snap.recipe])
  useEffect(() => { api.profile().then((p) => setNames(Object.keys(p.recipes ?? {}))).catch(() => {}) }, [snap.recipe])
  const r = snap.recipe_cfg as Record<string, any>
  const hasZones = snap.sensors.some((x) => x.role === 'accel' || x.role === 'decel')
  const row = (k: string, v: string, h = k) => (
    <div className="kv border-b border-zinc-800/60 last:border-0"><HelpLabel k={h}>{t(k)}</HelpLabel><span>{v}</span></div>
  )
  return (
    <Card title={t('레시피')} icon="recipe" className="flex-1">
      <Perm perm="run"><Segmented value={snap.recipe} options={names.map((n) => ({ v: n, label: n }))} onChange={(n) => !busy && n !== snap.recipe && run(() => api.recipe(n))} /></Perm>
      {err && <div className="mt-2"><ErrorBar err={err} /></div>}
      <div className="mt-3">
        {row('속도', `${r.speed_pct}%`)}
        {row('방향', t(r.direction === 'rev' ? '역' : '정'))}
        {row('잼 T/O', `${Number(r.jam_timeout_ms) / 1000}s`)}
        {row('출구 정지(축적)', t(r.stop_at_exit ? '사용' : '안 함'))}
        {r.release_delay_ms > 0 && row('방출 지연(ms)', `${r.release_delay_ms}ms`)}
        {r.idle_stop_ms > 0 && row('무부하 정지(ms)', `${r.idle_stop_ms}ms`)}
        {hasZones && row('가속 속도 %', `${r.accel_speed_pct ?? '—'}%`)}
        {hasZones && row('감속 속도 %', `${r.decel_speed_pct ?? '—'}%`)}
        {snap.divert?.enabled && ['diverter', 'tilt'].includes(snap.module.type) && row('분기 모드', t(DIVERT_MODE[r.divert_mode] ?? r.divert_mode) + (r.divert_mode === 'pattern' ? ` (${r.divert_pattern || '—'})` : ''))}
      </div>
    </Card>
  )
}

/* ------------------------------------------------------------------ routing */
/** Lift conveyor: raise / lower the deck (idle or manual only). */
function LiftCard({ snap }: { snap: Snapshot }) {
  const t = useT()
  const { busy, err, run } = useAction()
  const lift = snap.outputs.find((o) => o.kind === 'lift')
  const canMove = snap.state === 'idle' || snap.state === 'manual'
  const addIo = () => run(async () => {
    if (snap.state === 'running' || snap.state === 'manual') throw new Error(t('정지(대기) 상태에서 추가하세요'))
    const p = await api.profile()
    addTypeIo(p)
    await api.saveProfile(p)
  })
  return (
    <Card title={t('리프트')} icon="arrowUp"
      actions={lift && <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${lift.value ? 'bg-emerald-600 text-white' : 'bg-zinc-700 text-zinc-300'}`}>{t(lift.value ? '상승' : '하강')}</span>}>
      <ErrorBar err={err} />
      {!lift ? (
        <div className="rounded-xl bg-amber-500/10 px-3 py-2.5 text-sm text-amber-300 ring-1 ring-inset ring-amber-500/30">
          <div className="font-semibold">{t('리프트 출력(lift)이 없습니다')}</div>
          <div className="mt-1 text-amber-200/80">{t(TYPE_IO.lift.note)}</div>
          <button className="btn btn-sm btn-warn mt-2" disabled={busy} onClick={addIo}><Icon name="plus" size={15} />{t('리프트 출력 추가')}</button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2">
            <button className={`btn btn-lg ${lift.value ? 'btn-primary' : 'btn-ghost'}`} disabled={busy || !canMove || lift.value} onClick={() => run(() => api.lift(true))}>
              <Icon name="arrowUp" size={20} />{t('상승')}</button>
            <button className={`btn btn-lg ${!lift.value ? 'btn-primary' : 'btn-ghost'}`} disabled={busy || !canMove || !lift.value} onClick={() => run(() => api.lift(false))}>
              <Icon name="arrowDown" size={20} />{t('하강')}</button>
          </div>
          <div className="sub mt-2">{canMove ? `${lift.name} · DO` : t('운전 중에는 리프트를 움직일 수 없습니다. 정지 후 조작하세요.')}</div>
        </>
      )}
    </Card>
  )
}

function DivertCard({ snap }: { snap: Snapshot }) {
  const t = useT()
  const { busy, err, run } = useAction()
  const d = snap.divert
  const arm = snap.outputs.find((o) => o.kind === 'diverter')
  const queue = (snap.carriers ?? []).map((c, i) => ({ c, div: !!snap.routes?.[i] }))
  const missing = [
    !d?.enabled && t('diverter 액추에이터(DO)'),
    !d?.has_sensor && t('divert 역할 센서(DI)'),
  ].filter(Boolean) as string[]
  const pending = d?.pending == null ? 'auto' : d.pending ? 'div' : 'str'
  return (
    <Card title={t('분기 제어')} icon="split"
      actions={arm && <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${arm.value ? 'bg-pink-500 text-black' : 'bg-zinc-700 text-zinc-300'}`}>{t(arm.value ? '분기' : '직진')}</span>}>
      {missing.length > 0 ? (
        <div className="rounded-xl bg-amber-500/10 px-3 py-2.5 text-sm text-amber-300 ring-1 ring-inset ring-amber-500/30">
          <div className="font-semibold">{t('분기 동작에 필요한 I/O가 없습니다')}</div>
          <div className="mt-1 text-amber-200/80">{t('필요')}: {missing.join(', ')}</div>
          <div className="mt-1 text-xs text-amber-200/60">{t('프로파일 → 모듈에서 "필요 I/O 추가"를 누르세요.')}</div>
        </div>
      ) : (
        <>
          <ErrorBar err={err} />
          <div className="kv border-b border-zinc-800/60"><HelpLabel k="분기 모드">{t('분기 모드')}</HelpLabel><span>{t(DIVERT_MODE[d!.mode] ?? d!.mode)}</span></div>
          <div className="kv border-b border-zinc-800/60"><HelpLabel k="분기 위치(mm)">{t('분기 위치')}</HelpLabel><span>{Math.round(d!.pos_mm)} mm</span></div>
          <div className="kv border-b border-zinc-800/60"><span className="text-zinc-400">{t('최근 분기')}</span><span>{d!.last ?? '—'}</span></div>
          <div className="mt-3">
            <HelpLabel k="next.route" className="label mb-1.5 block">{t('다음 투입 물품 경로')}</HelpLabel>
            <Perm perm="run"><Segmented value={pending} size="sm" options={[
              { v: 'auto', label: t('레시피대로') }, { v: 'str', label: t('직진') }, { v: 'div', label: t('분기') },
            ]} onChange={(v) => !busy && run(() => api.route(v === 'auto' ? null : v === 'div'))} /></Perm>
          </div>
          {queue.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {queue.map((q) => (
                <span key={q.c} className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs ${q.div ? 'bg-pink-500/15 text-pink-300' : 'bg-zinc-800/80 text-zinc-300'}`}>{q.div ? '↘ ' : '→ '}{q.c}</span>
              ))}
            </div>
          )}
        </>
      )}
    </Card>
  )
}

/* ------------------------------------------------------------------ I/O + motor */
const ROLE_DOT: Record<string, string> = { estop: 'red', overload: 'red', accel: 'sky', decel: 'violet', divert: 'pink' }

function IoCard({ snap }: { snap: Snapshot }) {
  const t = useT()
  const tip = useTip()
  const help = useHelp()
  const chip = (key: string, name: string, sub: string, on: boolean | null, color: string, desc?: string) => (
    <div key={key} {...tip(<TipBody title={name} desc={desc} rows={[[t('값'), on == null ? '—' : on ? 'ON' : 'OFF']]} />)}
      className={`flex cursor-help items-center gap-2.5 rounded-xl px-3 py-2 ring-1 ring-inset transition ${on ? 'bg-zinc-800/80 ring-white/10' : 'bg-zinc-950/40 ring-white/5'}`}>
      <Dot on={on} color={color} />
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-zinc-100">{name}</div>
        <div className="truncate text-[11px] text-zinc-500">{sub}</div>
      </div>
    </div>
  )
  return (
    <Card className="xl:col-span-8" title={t('입출력')} icon="io">
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <div className="label mb-2">{t('센서 (DI)')}</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {snap.sensors.map((x) => chip(x.name, x.name, x.pos_mm != null ? `${x.role} · ${Math.round(x.pos_mm)}mm` : x.role, x.value, ROLE_DOT[x.role] ?? 'emerald', help(`role.${x.role}`)))}
          </div>
        </div>
        <div>
          <div className="label mb-2">{t('출력 (DO)')}</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {snap.outputs.map((x) => chip(x.name, x.name, x.kind, x.value, 'amber', help(`kind.${x.kind}`)))}
            {snap.outputs.length === 0 && <div className="sub">{t('액추에이터 없음')}</div>}
          </div>
        </div>
      </div>
    </Card>
  )
}

function MotorCard({ snap }: { snap: Snapshot }) {
  const t = useT()
  return (
    <Card className="xl:col-span-4" title={t('모터')} icon="motor"
      actions={<span className="sub">{Object.entries(snap.drivers).map(([k, v]) => (
        <span key={k} className={`ml-2 inline-flex items-center gap-1 ${v ? 'text-emerald-400' : 'text-red-400'}`}><Dot on={v} color={v ? 'emerald' : 'red'} />{k}</span>
      ))}</span>}>
      {snap.motors.length === 0 && <div className="sub">{t('모터 없음')}</div>}
      <div className="space-y-3">
        {snap.motors.map((m) => (
          <div key={m.name}>
            <div className="mb-2 flex items-center justify-between">
              <span className="font-medium">{m.name}</span>
              <span className={`rounded-md px-2 py-0.5 text-xs font-bold ${m.fault ? 'bg-red-600 text-white' : m.running ? 'bg-emerald-600 text-white' : 'bg-zinc-700 text-zinc-300'}`}>
                {m.fault ? `FAULT ${m.fault_code}` : m.running ? (m.direction === 'rev' ? 'REV' : 'FWD') : 'STOP'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <Stat h="지령" k={t('지령')} v={m.speed_pct.toFixed(0)} unit="%" />
              <Stat h="출력" k={t('출력')} v={m.actual_hz.toFixed(1)} unit="Hz" />
              <Stat h="전류" k={t('전류')} v={m.current_a.toFixed(1)} unit="A" />
            </div>
            {m.raw?.ao_signal != null && (
              <div className="mt-1 text-xs text-zinc-400">{t('아날로그 지령')} <span className="tabular-nums text-emerald-300">{Number(m.raw.ao_signal).toFixed(2)}{m.raw.ao_unit}</span>{m.raw.hz_estimated ? <span className="text-zinc-500"> · Hz {t('추정')}</span> : null}</div>
            )}
          </div>
        ))}
      </div>
    </Card>
  )
}

/* ------------------------------------------------------------------ link / robot */
function RobotPanel({ snap }: { snap: Snapshot }) {
  const t = useT()
  const { run } = useAction()
  const can = useCan()
  const r = snap.robot!
  return (
    <Card className="xl:col-span-12" title={t('로봇 연계')} icon="robot"
      actions={<span className="sub">{t('픽')} {r.stats.picks} · {t('플레이스')} {r.stats.places}{r.stats.timeouts > 0 && <span className="text-amber-400"> · {t('타임아웃')} {r.stats.timeouts}</span>}</span>}>
      <div className="flex flex-wrap items-center gap-3">
        {r.task ? (
          <span className="rounded-lg bg-amber-500/15 px-3 py-1.5 text-sm text-amber-300 ring-1 ring-inset ring-amber-500/30">
            {t('픽 요청 중:')} {r.task.carrier ?? t('(무기명)')} @ {t('출구')}
          </span>
        ) : <span className="sub">{t('대기 중')}</span>}
        <span className="flex items-center gap-1.5 text-sm"><Dot on={r.place_ready} /> {t('플레이스 가능')}</span>
        {r.task && can('robot') && <button className="btn btn-sm btn-ghost ml-auto" onClick={() => run(() => api.robotDone())}>{t('픽 완료 처리')}</button>}
      </div>
    </Card>
  )
}

function LinkPanel({ snap }: { snap: Snapshot }) {
  const t = useT()
  const l = snap.link!
  const side = (label: string, id: string | null, mode: string, sig: { k: string; v: boolean; color: string }[], seen: number | null) => (
    <div className="flex-1 rounded-xl bg-zinc-950/50 p-3 ring-1 ring-inset ring-white/5">
      <div className="flex items-center justify-between">
        <span className="label">{label}</span>
        <span className="chip">{mode}</span>
      </div>
      <div className="mt-1 truncate font-semibold">{mode === 'none' ? <span className="text-zinc-500">{t('연결 없음')}</span> : (id ?? 'HW')}</div>
      {mode !== 'none' && (
        <div className="mt-2 flex flex-wrap gap-4 text-sm">
          {sig.map((s) => <span key={s.k} className="flex items-center gap-1.5"><Dot on={s.v} color={s.color} />{s.k}</span>)}
        </div>
      )}
      {seen && <div className="mt-1 text-[10px] text-zinc-500">last msg {Math.round(Date.now() / 1000 - seen)}s ago</div>}
    </div>
  )
  return (
    <Card className="xl:col-span-12" title={t('앞/뒤 컨베이어 연계')} icon="link"
      actions={<>
        <span className={`chip ${l.mqtt ? '!text-emerald-300' : ''}`}><Dot on={l.mqtt} />{t(l.mqtt ? 'MQTT 연결' : 'MQTT 미연결')}</span>
        <span className="sub">{t('인계 수신')} {l.stats.handoffs_in} · {t('인계 송출')} {l.stats.handoffs_out}{l.stats.handoff_timeouts > 0 && <span className="text-amber-400"> · {t('타임아웃')} {l.stats.handoff_timeouts}</span>}</span>
      </>}>
      <div className="flex flex-col items-stretch gap-3 sm:flex-row">
        {side(t('상류 (앞)'), l.upstream.id, l.upstream.mode, [
          { k: t('상류 BUSY'), v: l.upstream.busy, color: 'amber' }, { k: t('내 READY'), v: l.upstream.ready_out, color: 'emerald' }], l.upstream.seen)}
        <div className="flex items-center justify-center gap-2 px-1 text-zinc-500 sm:flex-col">
          <Icon name="chevR" size={20} />
          <span className="rounded-md bg-emerald-600/20 px-2 py-0.5 text-xs font-semibold text-emerald-300">{snap.module.id}</span>
          <Icon name="chevR" size={20} />
        </div>
        {side(t('하류 (뒤)'), l.downstream.id, l.downstream.mode, [
          { k: t('하류 READY'), v: l.downstream.ready, color: 'emerald' }, { k: t('내 BUSY'), v: l.downstream.busy_out, color: 'amber' }], l.downstream.seen)}
      </div>
      {(snap.carriers.length > 0 || l.incoming_carriers.length > 0 || snap.exit_carrier) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-zinc-500">{t('캐리어:')}</span>
          {l.incoming_carriers.map((c) => <span key={'in' + c} className="chip">↓ {c}</span>)}
          {snap.carriers.map((c) => <span key={c} className="chip !bg-amber-500/20 !text-amber-300">{c}</span>)}
          {snap.exit_carrier && <span className="chip !bg-emerald-500/20 !text-emerald-300">{t('출구')} {snap.exit_carrier}</span>}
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
    </Card>
  )
}
