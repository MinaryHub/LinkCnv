import { useEffect, useState } from 'react'
import type { Snapshot } from '../api'
import { api } from '../api'
import { Card, Dot, ErrorBar, PageHeader, Segmented, Stat, Switch, useAction } from '../components'
import { kindName, roleName } from '../guide'
import { useI18n } from '../i18n'
import { holdProps, useJog } from '../useJog'
import { Perm, useCan } from '../auth'
import { Icon } from '../icons'

export default function Manual({ snap }: { snap: Snapshot }) {
  const can = useCan()
  const { lang, t } = useI18n()
  const { busy, err, run } = useAction(true)
  const [speed, setSpeed] = useState(30)
  const [chMap, setChMap] = useState<Record<string, number>>({})
  useEffect(() => { api.profile().then((p) => setChMap(Object.fromEntries((p.sensors ?? []).map((s: any) => [s.name, s.di])))).catch(() => {}) }, [])
  const manual = snap.state === 'manual'
  const [sel, setSel] = useState<string | null>(null)
  const m = snap.motors.find((x) => x.name === sel) ?? snap.motors[0]
  const jog = useJog(m?.name, speed)
  const fixed = snap.speed && !snap.speed.adjustable
  // one press from anywhere: a running conveyor is stopped first
  const enter = () => run(async () => {
    if (snap.state === 'running') await api.control('stop')
    await api.control('manual')
  })
  const blocked = !['idle', 'running'].includes(snap.state)

  return (
    <div className="mx-auto max-w-6xl">
     <Perm perm="manual" className="contents-fieldset">
      <PageHeader icon="manual" title={t('수동 조작')}
        sub={manual ? t('버튼을 누르는 동안만 움직입니다. 손을 떼면 바로 멈춥니다.') : t('모터와 출력을 직접 움직여 볼 수 있습니다.')}
        actions={manual && <button className="btn btn-ghost" disabled={busy} onClick={() => { jog.stop(); run(() => api.control('auto')) }}><Icon name="check" size={17} />{t('수동 모드 끄기')}</button>} />
      {!manual && (
        <div className="card mb-4 flex flex-wrap items-center gap-4 !border-violet-700/60">
          <div className="min-w-0 flex-1 text-[15px] text-zinc-300">
            {blocked ? t('먼저 운전 화면의 안내에 따라 이상을 해결하세요.') : snap.state === 'running' ? t('컨베이어가 운전 중입니다. 수동 모드를 켜면 먼저 정지합니다.') : t('아래 버튼을 쓰려면 수동 모드를 켜세요. 자동 운전은 하지 않습니다.')}
          </div>
          <button className="btn btn-lg bg-violet-600 text-white hover:bg-violet-500" disabled={busy || blocked} onClick={enter}><Icon name="manual" size={20} />{t(snap.state === 'running' ? '정지하고 수동 모드 켜기' : '수동 모드 켜기')}</button>
        </div>
      )}
      <div className="mb-3"><ErrorBar err={err} /></div>

      <div className={`grid gap-4 lg:grid-cols-2 ${manual ? '' : 'opacity-60'}`}>
        <Card title={t('모터 움직이기')} icon="motor"
          actions={snap.motors.length > 1 && <Segmented size="sm" value={m?.name ?? ''} onChange={(v) => { jog.stop(); setSel(v) }} options={snap.motors.map((x) => ({ v: x.name, label: x.name }))} />}>
          <div className="grid grid-cols-2 gap-3">
            {(['rev', 'fwd'] as const).map((d) => (
              <button key={d} disabled={!manual} {...holdProps(jog, d)}
                className={`btn !min-h-32 select-none flex-col !gap-1 text-xl ${jog.dir === d ? 'bg-emerald-600 text-white' : 'btn-ghost'}`}>
                <Icon name={d === 'rev' ? 'chevL' : 'chevR'} size={40} />{t(d === 'rev' ? '뒤로 (입구 쪽)' : '앞으로 (출구 쪽)')}
                <span className="text-xs font-normal opacity-70">{t('누르고 있는 동안 이동')}</span>
              </button>
            ))}
          </div>
          {!fixed && (
            <label className="mt-4 flex items-center gap-3">
              <span className="text-sm text-zinc-400">{t('속도')}</span>
              <input type="range" min={5} max={100} step={5} value={speed} onChange={(e) => setSpeed(+e.target.value)} className="h-10 flex-1 accent-emerald-500" />
              <span className="w-14 rounded-lg bg-zinc-950/60 py-1 text-center font-semibold tabular-nums">{speed}%</span>
            </label>
          )}
          <button className={`btn mt-3 w-full ${jog.dir ? 'btn-danger' : 'btn-ghost'}`} disabled={!manual} onClick={() => (jog.dir ? jog.stop() : jog.start('fwd'))}>
            <Icon name={jog.dir ? 'stop' : 'play'} size={16} />{t(jog.dir ? '멈춤' : '손을 떼도 계속 돌리기 (벨트 조정용)')}
          </button>
          {m && (
            <div className="mt-4 grid grid-cols-3 gap-2">
              <Stat h="지령" k={t('지령')} v={m.running ? `${m.direction.toUpperCase()} ${m.speed_pct.toFixed(0)}` : t('정지')} unit={m.running ? '%' : undefined} />
              <Stat h="출력" k={t('출력')} v={m.actual_hz.toFixed(1)} unit="Hz" />
              <Stat h="전류" k={t('전류')} v={m.current_a.toFixed(1)} unit="A" />
            </div>
          )}
        </Card>

        <div className="flex flex-col gap-4">
          <Card title={t('출력 켜고 끄기')} icon="zap">
            <ul className="divide-y divide-zinc-800/70">
              {snap.outputs.map((o) => (
                <li key={o.name} className="flex items-center justify-between py-1.5">
                  <span className="flex items-center gap-2.5 text-sm"><Dot on={o.value} color="amber" />{kindName(o.kind, lang)}<span className="chip">{o.name}</span></span>
                  <Switch checked={o.value} disabled={!manual || busy} onChange={(v) => run(() => api.setDo(o.name, v))} />
                </li>
              ))}
              {snap.outputs.length === 0 && <li className="sub py-2">{t('액추에이터 없음')}</li>}
            </ul>
          </Card>
          <Card title={t('센서 상태')} icon="io" actions={snap.sim && can('sim') && <span className="sub">{t('시뮬레이션: 강제 입력')}</span>}>
            <ul className="divide-y divide-zinc-800/70">
              {snap.sensors.map((s) => {
                const forced = snap.sim?.forced_di?.[String(chMap[s.name])]
                return (
                  <li key={s.name} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                    <span className="flex min-w-0 items-center gap-2.5"><Dot on={s.value} color={s.role === 'estop' ? 'red' : 'emerald'} /><span className="truncate">{roleName(s.role, lang)}</span><span className="chip">{s.name}</span></span>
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
