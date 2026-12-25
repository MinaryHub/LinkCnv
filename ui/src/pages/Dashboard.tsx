import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { Snapshot } from '../api'
import { api } from '../api'
import { Card, Dot, ErrorBar, Segmented, Stat, useAction } from '../components'
import Conveyor3D from '../Conveyor3D'
import { Perm, useCan } from '../auth'
import { recipeName, roleName, kindName } from '../guide'
import { confirmDialog } from '../dialog'
import { useI18n, useT } from '../i18n'
import { OperatorPanel } from '../OperatorPanel'
import { Icon } from '../icons'
import { HelpLabel, TipBody, useHelp, useTip } from '../tooltip'
import { when } from './Versions'
import { DIVERT_MODE, TYPE_IO, addTypeIo } from '../typeIo'

const DETAIL_KEY = 'linkcnv.details'

export default function Dashboard({ snap }: { snap: Snapshot }) {
  const t = useT()
  const { run } = useAction()
  const can = useCan()
  const [details, setDetails] = useState(() => { try { return localStorage.getItem(DETAIL_KEY) === '1' } catch { return false } })
  const toggle = () => setDetails((v) => { try { localStorage.setItem(DETAIL_KEY, v ? '0' : '1') } catch { /* private mode */ } return !v })
  const estopped = snap.state === 'estop'
  const routedType = snap.module.type === 'diverter' || snap.module.type === 'tilt'
  const dv = routedType && snap.divert?.enabled ? snap.divert : null
  return (
    <div className="mx-auto grid max-w-[1600px] gap-4 lg:grid-cols-12">
      {/* run it */}
      <div className="flex flex-col gap-4 lg:col-span-5">
        <OperatorPanel snap={snap} />
        {routedType && <DivertCard snap={snap} />}
        {snap.module.type === 'lift' && <LiftCard snap={snap} />}
      </div>

      {/* see it */}
      <Card className="flex flex-col lg:col-span-7" bodyClass="flex flex-1 flex-col" title={snap.module.name} icon="cube"
        actions={<Link to="/sim" className="btn btn-sm btn-quiet"><Icon name="expand" size={15} />{t('크게 보기')}</Link>}>
        <Conveyor3D snap={snap} className="h-[240px] sm:h-[320px] lg:h-auto lg:min-h-[300px] lg:flex-1" />
        <Numbers snap={snap} divert={!!dv} />
        {snap.sim && can('sim') && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-zinc-700 px-3 py-2">
            <span className="mr-auto text-sm text-zinc-400"><Icon name="flask" size={15} className="mr-1.5 inline" />{t('연습용 시뮬레이션')}</span>
            <button className="btn btn-sm btn-ghost" onClick={() => run(() => api.sim({ op: 'inject' }))}><Icon name="plus" size={15} />{t('물품 올리기')}</button>
            {dv && <button className="btn btn-sm btn-ghost" title={t('이 물품은 분기 라인으로 보냄')} onClick={() => run(() => api.sim({ op: 'inject', divert: true }))}><Icon name="split" size={15} />{t('분기 투입')}</button>}
            <button className="btn btn-sm btn-ghost" onClick={() => run(() => api.sim({ op: 'fault', code: 21 }))}><Icon name="zap" size={15} />{t('모터 고장')}</button>
            <button className={`btn btn-sm ${estopped ? 'btn-warn' : 'btn-ghost'}`} onClick={() => run(() => api.sim({ op: 'estop', pressed: snap.readiness?.find((r) => r.id === 'estop')?.ok ?? true }))}>
              {t(snap.readiness?.find((r) => r.id === 'estop')?.ok === false ? 'E-Stop 해제' : 'E-Stop 누름')}
            </button>
          </div>
        )}
      </Card>

      {snap.robot?.enabled && <RobotPanel snap={snap} />}
      {snap.link && <LinkPanel snap={snap} />}

      {/* look inside it: sensors, outputs, motor values, recipe numbers */}
      <div className="lg:col-span-12">
        <button className="btn btn-quiet w-full" aria-expanded={details} onClick={toggle}>
          <Icon name={details ? 'arrowUp' : 'arrowDown'} size={16} />{t(details ? '기술 정보 숨기기' : '기술 정보 보기 (센서 · 출력 · 모터 · 레시피)')}
        </button>
      </div>
      {details && <>
        <IoCard snap={snap} />
        <MotorCard snap={snap} />
        <div className="lg:col-span-12"><RecipeCard snap={snap} /></div>
      </>}
    </div>
  )
}

/** Production at a glance. Counters can be zeroed at the start of a shift. */
function Numbers({ snap, divert }: { snap: Snapshot; divert: boolean }) {
  const { lang, t } = useI18n()
  const can = useCan()
  const { run } = useAction()
  const c = snap.counts
  const reset = async () => {
    if (await confirmDialog({ title: t('개수를 0으로 되돌릴까요?'), desc: t('들어온 개수, 나간 개수, 걸림 횟수를 0부터 다시 셉니다.'), action: t('0으로 되돌리기') })) run(() => api.clearCounts())
  }
  const items: [string, string, number, boolean?][] = [['최근 1시간', '', snap.last_hour ?? 0], ['들어옴', '입고', c.in], ['나감', '출고', c.out], ...(divert ? [['분기', '분기', c.divert ?? 0] as [string, string, number]] : []), ['걸림', '잼', c.jams, c.jams > 0]]
  return (
    <div className="mt-4">
      <div className="flex divide-x divide-zinc-800">
        {items.map(([k, h, v, warn]) => (
          <div key={k} className="min-w-0 flex-1 px-3 first:pl-1 sm:px-5">
            <HelpLabel k={h} className="text-sm text-zinc-400">{t(k)}</HelpLabel>
            <div className={`text-3xl font-bold leading-tight tabular-nums ${warn ? 'text-amber-300' : 'text-zinc-50'}`}>{v}</div>
          </div>
        ))}
      </div>
      {can('run') && <button className="mt-1 min-h-9 px-1 text-sm text-zinc-500 underline-offset-4 hover:text-zinc-200 hover:underline" onClick={reset}>{snap.counts_since ? `${when(snap.counts_since, lang)}${t('부터')} · ` : ''}{t('0으로 되돌리기')}</button>}
    </div>
  )
}

/* ------------------------------------------------------------------ recipe values */
function RecipeCard({ snap }: { snap: Snapshot }) {
  const { lang, t } = useI18n()
  const r = snap.recipe_cfg as Record<string, any>
  const hasZones = snap.sensors.some((x) => x.role === 'accel' || x.role === 'decel')
  const row = (k: string, v: string, h = k) => (
    <div className="kv border-b border-zinc-800/60 last:border-0"><HelpLabel k={h}>{t(k)}</HelpLabel><span>{v}</span></div>
  )
  return (
    <Card title={<>{t('레시피')}<span className="chip">{recipeName(snap.recipe, lang)}</span></>} icon="recipe">
      <div className="grid gap-x-8 sm:grid-cols-2">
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
  const { busy, err, run } = useAction(true)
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
  const { busy, err, run } = useAction(true)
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
  const { lang, t } = useI18n()
  const tip = useTip()
  const help = useHelp()
  const chip = (key: string, name: string, sub: string, on: boolean | null, color: string, desc?: string) => (
    <div key={key} {...tip(<TipBody title={name} desc={desc} rows={[[t('값'), on == null ? '—' : on ? 'ON' : 'OFF']]} />)}
      className={`flex cursor-help items-center gap-2.5 rounded-xl px-3 py-2 ring-1 ring-inset transition ${on ? 'bg-zinc-800/80 ring-line' : 'bg-zinc-950/40 ring-line'}`}>
      <Dot on={on} color={color} />
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-zinc-100">{name}</div>
        <div className="truncate text-[11px] text-zinc-500">{sub}</div>
      </div>
    </div>
  )
  return (
    <Card className="lg:col-span-8" title={t('입출력')} icon="io">
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <div className="label mb-2">{t('센서 (DI)')}</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {snap.sensors.map((x) => chip(x.name, roleName(x.role, lang), x.pos_mm != null ? `${x.name} · ${Math.round(x.pos_mm)}mm` : x.name, x.value, ROLE_DOT[x.role] ?? 'emerald', help(`role.${x.role}`)))}
          </div>
        </div>
        <div>
          <div className="label mb-2">{t('출력 (DO)')}</div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {snap.outputs.map((x) => chip(x.name, kindName(x.kind, lang), x.name, x.value, 'amber', help(`kind.${x.kind}`)))}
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
    <Card className="lg:col-span-4" title={t('모터')} icon="motor"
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
    <Card className="lg:col-span-12" title={t('로봇 연계')} icon="robot"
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
    <div className="flex-1 rounded-xl bg-zinc-950/50 p-3 ring-1 ring-inset ring-line">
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
    <Card className="lg:col-span-12" title={t('앞/뒤 컨베이어 연계')} icon="link"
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
