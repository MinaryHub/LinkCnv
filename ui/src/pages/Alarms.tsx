import { useEffect, useState } from 'react'
import type { Snapshot } from '../api'
import { api } from '../api'
import { Card, Empty, fmtTs, PageHeader, Segmented, useAction } from '../components'
import { Icon } from '../icons'
import { useT } from '../i18n'
import { useCan } from '../auth'
import type { WsEvent } from '../useStatus'

const sev: Record<string, string> = { info: 'bg-sky-700', warning: 'bg-amber-600 text-black', error: 'bg-red-700', critical: 'bg-red-800 animate-pulse' }
const sevBorder: Record<string, string> = { info: 'border-l-sky-500', warning: 'border-l-amber-500', error: 'border-l-red-500', critical: 'border-l-red-500' }
const kindTone: Record<string, string> = { alarm: 'bg-red-500/15 text-red-300', alarm_clear: 'bg-emerald-500/15 text-emerald-300', state: 'bg-sky-500/15 text-sky-300', command: 'bg-violet-500/15 text-violet-300' }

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
    <div className="mx-auto max-w-6xl">
     <PageHeader icon="bell" title={t('알람/이벤트')} sub={`${t('활성 알람')} ${snap.alarms.length}`} />
     <div className="grid items-start gap-4 lg:grid-cols-5">
      <Card className="lg:col-span-2" title={t('활성 알람')} icon="alert"
        actions={snap.alarms.length > 0 && can('run') && <button className="btn btn-sm btn-warn" onClick={() => run(() => api.control('reset'))}><Icon name="reset" size={15} />{t('전체 리셋')}</button>}>
        {snap.alarms.length === 0 ? <Empty>{t('알람 없음')}</Empty> : (
          <ul className="space-y-2">
            {snap.alarms.map((a) => (
              <li key={a.code} className={`rounded-xl border border-l-4 border-zinc-800 bg-zinc-950/40 p-3 ${sevBorder[a.severity] ?? ''}`}>
                <div className="flex items-center gap-2">
                  <span className={`rounded px-2 py-0.5 text-xs font-bold text-white ${sev[a.severity]}`}>{a.severity}</span>
                  <span className="font-mono text-sm">{a.code}</span>
                  {!a.acked && can('run') && <button className="btn btn-sm btn-quiet ml-auto" onClick={() => run(() => api.ack(a.code))}><Icon name="check" size={14} />{t('확인')}</button>}
                </div>
                <div className="mt-1 text-sm">{a.message}</div>
                <div className="text-xs text-zinc-500">{fmtTs(a.ts)}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="lg:col-span-3" title={t('이벤트 로그')} icon="recipe"
        actions={<Segmented size="sm" value={kind} onChange={setKind} options={[{ v: '', label: t('전체') }, ...kinds.map((k) => ({ v: k, label: k }))]} />}>
        <div className="max-h-[70vh] overflow-auto">
          <table className="w-full text-xs">
            <tbody className="divide-y divide-zinc-800">
              {shown.map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-zinc-500">{fmtTs(e.ts)}</td>
                  <td className="pr-2"><span className={`rounded px-1.5 py-0.5 ${kindTone[e.kind] ?? 'bg-zinc-800'}`}>{e.kind}</span></td>
                  <td className="font-mono text-zinc-300 break-all">{summarize(e.kind, e.data)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
     </div>
    </div>
  )
}
function summarize(kind: string, d: any) {
  if (kind === 'state') return d.state
  if (kind === 'alarm' || kind === 'alarm_clear') return `${d.code}: ${d.message}`
  if (kind === 'command') return `${d.action} → ${d.result?.state ?? ''}`
  return JSON.stringify(d)
}
