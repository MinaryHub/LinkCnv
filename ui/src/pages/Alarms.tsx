import { useEffect, useState } from 'react'
import type { Snapshot } from '../api'
import { api } from '../api'
import { fmtTs, useAction } from '../components'
import { useT } from '../i18n'
import { useCan } from '../auth'
import type { WsEvent } from '../useStatus'

const sev: Record<string, string> = { info: 'bg-sky-700', warning: 'bg-amber-600 text-black', error: 'bg-red-700', critical: 'bg-red-800 animate-pulse' }

export default function Alarms({ snap, live }: { snap: Snapshot; live: WsEvent[] }) {
  const can = useCan()
  const t = useT()
  const { run } = useAction()
  const [events, setEvents] = useState<{ id: number; ts: number; kind: string; data: any }[]>([])
  const [kind, setKind] = useState('')
  useEffect(() => {
    const load = () => api.events(300).then(setEvents).catch(() => {})
    load(); const t = setInterval(load, 3000); return () => clearInterval(t)
  }, [live.length])
  const shown = kind ? events.filter((e) => e.kind === kind) : events
  const kinds = Array.from(new Set(events.map((e) => e.kind)))
  return (
    <div className="mx-auto grid max-w-5xl gap-4 lg:grid-cols-5">
      <section className="card lg:col-span-2">
        <div className="flex items-center justify-between"><span className="label">{t('활성 알람')}</span>
          {snap.alarms.length > 0 && can('run') && <button className="btn btn-warn !px-3 !py-1 !text-sm" onClick={() => run(() => api.control('reset'))}>{t('전체 리셋')}</button>}
        </div>
        {snap.alarms.length === 0 ? <div className="py-8 text-center text-zinc-500">{t('알람 없음')}</div> : (
          <ul className="mt-2 space-y-2">
            {snap.alarms.map((a) => (
              <li key={a.code} className="rounded-xl border border-zinc-800 p-3">
                <div className="flex items-center gap-2">
                  <span className={`rounded px-2 py-0.5 text-xs font-bold text-white ${sev[a.severity]}`}>{a.severity}</span>
                  <span className="font-mono text-sm">{a.code}</span>
                  {!a.acked && can('run') && <button className="ml-auto text-xs text-zinc-400 hover:text-white" onClick={() => run(() => api.ack(a.code))}>{t('확인')}</button>}
                </div>
                <div className="mt-1 text-sm">{a.message}</div>
                <div className="text-xs text-zinc-500">{fmtTs(a.ts)}</div>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card lg:col-span-3">
        <div className="flex items-center gap-2"><span className="label">{t('이벤트 로그')}</span>
          <select className="input ml-auto !w-auto !py-1 text-xs" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">{t('전체')}</option>{kinds.map((k) => <option key={k}>{k}</option>)}
          </select>
        </div>
        <div className="mt-2 max-h-[70vh] overflow-auto">
          <table className="w-full text-xs">
            <tbody className="divide-y divide-zinc-800">
              {shown.map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-zinc-500">{fmtTs(e.ts)}</td>
                  <td className="pr-2"><span className="rounded bg-zinc-800 px-1.5 py-0.5">{e.kind}</span></td>
                  <td className="font-mono text-zinc-300 break-all">{summarize(e.kind, e.data)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
function summarize(kind: string, d: any) {
  if (kind === 'state') return d.state
  if (kind === 'alarm' || kind === 'alarm_clear') return `${d.code}: ${d.message}`
  if (kind === 'command') return `${d.action} → ${d.result?.state ?? ''}`
  return JSON.stringify(d)
}
