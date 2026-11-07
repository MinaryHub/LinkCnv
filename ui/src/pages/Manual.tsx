import { useEffect, useState } from 'react'
import type { Snapshot } from '../api'
import { api } from '../api'
import { Card, Dot, ErrorBar, PageHeader, Stat, Switch, useAction } from '../components'
import { useT } from '../i18n'
import { Perm, useCan } from '../auth'
import { Icon } from '../icons'

export default function Manual({ snap }: { snap: Snapshot }) {
  const can = useCan()
  const t = useT()
  const { busy, err, run } = useAction()
  const [speed, setSpeed] = useState(30)
  const [chMap, setChMap] = useState<Record<string, number>>({})
  useEffect(() => { api.profile().then((p) => setChMap(Object.fromEntries((p.sensors ?? []).map((s: any) => [s.name, s.di])))).catch(() => {}) }, [])
  const manual = snap.state === 'manual'
  const m = snap.motors[0]
  const motor = m?.name

  const jogStart = (direction: 'fwd' | 'rev') => run(() => api.jog({ motor, direction, speed_pct: speed, run: true }))
  const jogStop = () => run(() => api.jog({ motor, direction: 'fwd', speed_pct: 0, run: false }))
  const hold = (dir: 'fwd' | 'rev') => ({
    onPointerDown: () => jogStart(dir), onPointerUp: jogStop, onPointerLeave: () => manual && jogStop(),
  })

  return (
    <div className="mx-auto max-w-6xl">
     <Perm perm="manual" className="contents-fieldset">
      <PageHeader icon="manual" title={t('수동 조작')}
        sub={manual ? t('수동 모드 — 조그와 출력을 직접 조작합니다.') : t('수동 조작은 대기(idle) 상태에서 "수동 진입" 후 가능합니다.')}
        actions={manual
          ? <button className="btn btn-primary" disabled={busy} onClick={() => run(() => api.control('auto'))}><Icon name="reset" size={17} />{t('자동 복귀')}</button>
          : <button className="btn btn-ghost" disabled={busy || snap.state !== 'idle'} onClick={() => run(() => api.control('manual'))}><Icon name="manual" size={17} />{t('수동 진입')}</button>} />
      <div className="mb-3"><ErrorBar err={err} /></div>

      <div className={`grid gap-4 lg:grid-cols-2 ${manual ? '' : 'opacity-60'}`}>
        <Card title={<>{t('모터 조그')}{motor && <span className="chip">{motor}</span>}</>} icon="motor">
          <div className="flex items-center gap-3">
            <span className="text-sm text-zinc-400">{t('속도')}</span>
            <input type="range" min={5} max={100} step={5} value={speed} onChange={(e) => setSpeed(+e.target.value)} className="h-2 flex-1 accent-emerald-500" />
            <span className="w-14 rounded-lg bg-zinc-950/60 py-1 text-center font-semibold tabular-nums">{speed}%</span>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <button className="btn btn-lg btn-ghost !min-h-24 flex-col !gap-1" disabled={!manual || busy} {...hold('rev')}>
              <Icon name="chevL" size={28} />{t('역방향')}<span className="text-[11px] font-normal text-zinc-500">{t('누르는 동안')}</span>
            </button>
            <button className="btn btn-lg btn-ghost !min-h-24 flex-col !gap-1" disabled={!manual || busy} {...hold('fwd')}>
              <Icon name="chevR" size={28} />{t('정방향')}<span className="text-[11px] font-normal text-zinc-500">{t('누르는 동안')}</span>
            </button>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <button className="btn btn-primary" disabled={!manual || busy} onClick={() => jogStart('fwd')}><Icon name="play" size={16} />{t('연속 정방향')}</button>
            <button className="btn btn-danger" disabled={!manual || busy} onClick={jogStop}><Icon name="stop" size={16} />{t('모터 정지')}</button>
          </div>
          {m && (
            <div className="mt-4 grid grid-cols-3 gap-2">
              <Stat h="지령" k={t('지령')} v={m.running ? `${m.direction.toUpperCase()} ${m.speed_pct.toFixed(0)}` : t('정지')} unit={m.running ? '%' : undefined} />
              <Stat h="출력" k={t('출력')} v={m.actual_hz.toFixed(1)} unit="Hz" />
              <Stat h="전류" k={t('전류')} v={m.current_a.toFixed(1)} unit="A" />
            </div>
          )}
        </Card>

        <div className="flex flex-col gap-4">
          <Card title={t('액추에이터 (DO)')} icon="zap">
            <ul className="divide-y divide-zinc-800/70">
              {snap.outputs.map((o) => (
                <li key={o.name} className="flex items-center justify-between py-1.5">
                  <span className="flex items-center gap-2.5 text-sm"><Dot on={o.value} color="amber" />{o.name}<span className="chip">{o.kind}</span></span>
                  <Switch checked={o.value} disabled={!manual || busy} onChange={(v) => run(() => api.setDo(o.name, v))} />
                </li>
              ))}
              {snap.outputs.length === 0 && <li className="sub py-2">{t('액추에이터 없음')}</li>}
            </ul>
          </Card>
          <Card title={t('센서 (DI)')} icon="io" actions={snap.sim && can('sim') && <span className="sub">{t('시뮬레이션: 강제 입력')}</span>}>
            <ul className="divide-y divide-zinc-800/70">
              {snap.sensors.map((s) => {
                const forced = snap.sim?.forced_di?.[String(chMap[s.name])]
                return (
                  <li key={s.name} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                    <span className="flex min-w-0 items-center gap-2.5"><Dot on={s.value} color={s.role === 'estop' ? 'red' : 'emerald'} /><span className="truncate">{s.name}</span><span className="chip">{s.role}</span></span>
                    {snap.sim && can('sim') && chMap[s.name] != null && (
                      <div className="flex shrink-0 gap-1">
                        <button className={`btn btn-sm ${forced === true ? 'btn-warn' : 'btn-ghost'}`} onClick={() => run(() => api.sim({ op: 'force_di', ch: chMap[s.name], value: true }))}>{t('강제 ON')}</button>
                        <button className="btn btn-sm btn-quiet" disabled={forced == null} onClick={() => run(() => api.sim({ op: 'force_di', ch: chMap[s.name] }))}>{t('해제')}</button>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </Card>
        </div>
      </div>
     </Perm>
    </div>
  )
}
