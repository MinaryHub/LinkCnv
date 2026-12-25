import { useEffect, useState } from 'react'
import type { FleetState, LineModule, LineSnap } from '../api'
import { api } from '../api'
import { Card, Dot, Empty, ErrorBar, PageHeader, StateBadge, useAction } from '../components'
import { Link } from 'react-router-dom'
import { Icon } from '../icons'
import { useT } from '../i18n'
import { useCan } from '../auth'

export default function Line() {
  const can = useCan()
  const t = useT()
  const [line, setLine] = useState<LineSnap | null>(null)
  const [fleet, setFleet] = useState<FleetState | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const { busy, err, run } = useAction(true)

  useEffect(() => {
    const load = () => {
      api.line().then((l) => { setLine(l); setUnavailable(false) }).catch(() => setUnavailable(true))
      api.fleet.status().then(setFleet).catch(() => {})
    }
    load()
    const t = setInterval(load, 2000)
    return () => clearInterval(t)
  }, [])

  if (unavailable) return (
    <div className="mx-auto max-w-3xl">
      <PageHeader icon="line" title={t('라인')} />
      <Card><Empty icon="wifiOff">{t('여러 컨베이어를 한 화면에서 보려면 같은 네트워크(MQTT)에 연결하세요.')}{can('config') && <Link to="/profile#mqtt" className="btn btn-sm btn-primary mt-3">{t('네트워크 설정 열기')}</Link>}</Empty></Card>
    </div>
  )
  if (!line) return null
  const mods = line.modules

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader icon="line" title={t('라인 전체 제어')} sub={`${Object.keys(mods).length}${t('개 모듈')} · ${t('이 모듈:')} ${line.self}`}
        actions={can('run') && <>
          <button className="btn btn-primary" disabled={busy} onClick={() => run(() => api.lineCmd('start'))}><Icon name="play" size={16} />{t('전체 운전')}</button>
          <button className="btn btn-ghost" disabled={busy} onClick={() => run(() => api.lineCmd('stop'))}><Icon name="stop" size={16} />{t('전체 정지')}</button>
          <button className="btn btn-warn" disabled={busy} onClick={() => run(() => api.lineCmd('reset'))}><Icon name="reset" size={16} />{t('전체 리셋')}</button>
        </>} />
      <ErrorBar err={err} />

      {line.chains.map((chain, ci) => (
        <section key={ci} className="card">
          <h2 className="card-t mb-3"><Icon name="line" size={16} />{t('라인')} {ci + 1}</h2>
          <div className="flex items-stretch gap-2 overflow-x-auto pb-2">
            {chain.map((mid, i) => (
              <ModuleCard key={mid} m={mods[mid]} self={mid === line.self} last={i === chain.length - 1} onCmd={can('run') ? (a) => run(() => api.lineCmd(a, [mid])) : undefined} />
            ))}
          </div>
        </section>
      ))}

      <section className="card">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="card-t"><Icon name="update" size={16} />{t('플릿 OTA (순차 롤아웃)')}</h2>
          {fleet?.running && <span className="text-sm text-emerald-300 animate-pulse">{t('진행 중:')} {fleet.current}</span>}
          <button className="btn btn-primary ml-auto !py-2 !text-sm" disabled={busy || fleet?.running || !can('ota')}
            onClick={() => run(async () => { await api.fleet.start(); setFleet(await api.fleet.status()) })}>{t('전체 업데이트 시작')}</button>
        </div>
        {fleet && Object.keys(fleet.results).length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            {Object.entries(fleet.results).map(([mid, r]) => (
              <span key={mid} className={`rounded px-2 py-0.5 ${r === 'updated' ? 'bg-emerald-700' : r === 'failed' || r === 'error' ? 'bg-red-700' : 'bg-zinc-700'}`}>{mid}: {r}</span>
            ))}
          </div>
        )}
        {fleet && fleet.log.length > 0 && (
          <div className="mt-2 max-h-40 overflow-auto rounded-lg bg-zinc-950 p-2 font-mono text-xs text-zinc-400">
            {fleet.log.slice().reverse().map((l, i) => <div key={i}>{new Date(l.ts * 1000).toLocaleTimeString('ko-KR', { hour12: false })} {l.msg}</div>)}
          </div>
        )}
        <p className="mt-3 text-xs text-zinc-500">{t('상류→하류 순서로 한 모듈씩 업데이트하고, 새 버전 헬스체크 성공 후 다음으로 넘어갑니다. 실패한 모듈은 자체 롤백되고 롤아웃이 중단됩니다.')}</p>
      </section>
    </div>
  )
}

function ModuleCard({ m, self, last, onCmd }: { m?: LineModule; self: boolean; last: boolean; onCmd?: (a: string) => void }) {
  if (!m) return null
  const dead = !m.online || m.stale
  return (
    <>
      <div className={`min-w-56 rounded-xl border p-3 ${self ? 'border-emerald-600 bg-emerald-500/5' : 'border-zinc-800 bg-zinc-950/40'} ${dead ? 'opacity-50' : ''}`}>
        <div className="flex items-center justify-between gap-2">
          <a href={m.ip ? `http://${m.ip}:${m.port}/` : undefined} target="_blank" rel="noreferrer" className="truncate font-semibold hover:underline">{m.id}</a>
          {m.state ? <StateBadge state={m.state} /> : <span className="text-xs text-zinc-500">{dead ? 'offline' : '…'}</span>}
        </div>
        <div className="mt-0.5 truncate text-xs text-zinc-500">{m.name} · {m.type}</div>
        <div className="mt-2 flex items-center gap-3 text-xs">
          <span className="flex items-center gap-1"><Dot on={m.ready} /> READY</span>
          <span className="flex items-center gap-1"><Dot on={m.busy} color="amber" /> BUSY</span>
          {m.counts && <span className="ml-auto tabular-nums text-zinc-400">{m.counts.in}→{m.counts.out}</span>}
        </div>
        {m.alarms.length > 0 && <div className="mt-1 truncate text-xs text-red-400">{m.alarms.join(', ')}</div>}
        {onCmd && (
          <div className="mt-2 flex gap-1">
            <button className="btn btn-sm btn-ghost" onClick={() => onCmd('start')}><Icon name="play" size={14} /></button>
            <button className="btn btn-sm btn-ghost" onClick={() => onCmd('stop')}><Icon name="stop" size={14} /></button>
            <button className="btn btn-sm btn-ghost" onClick={() => onCmd('reset')}><Icon name="reset" size={14} /></button>
          </div>
        )}
      </div>
      {!last && <div className="flex items-center text-zinc-600"><Icon name="chevR" size={22} /></div>}
    </>
  )
}
