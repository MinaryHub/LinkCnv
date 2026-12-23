import { useEffect, useState } from 'react'
import type { Snapshot } from '../api'
import { api } from '../api'
import { Card, Empty, fmtTs, PageHeader, Segmented, useAction } from '../components'
import { Icon } from '../icons'
import { alarmHelp, eventText, kindLabel } from '../guide'
import { useI18n } from '../i18n'
import { useCan } from '../auth'
import type { WsEvent } from '../useStatus'

const sev: Record<string, string> = { info: 'bg-sky-700', warning: 'bg-amber-600 text-black', error: 'bg-red-700', critical: 'bg-red-800 animate-pulse' }
const sevLabel: Record<string, string> = { info: '정보', warning: '주의', error: '이상', critical: '긴급' }
const sevBorder: Record<string, string> = { info: 'border-l-sky-500', warning: 'border-l-amber-500', error: 'border-l-red-500', critical: 'border-l-red-500' }
const kindTone: Record<string, string> = { alarm: 'bg-red-500/15 text-red-300', alarm_clear: 'bg-emerald-500/15 text-emerald-300', state: 'bg-sky-500/15 text-sky-300', command: 'bg-violet-500/15 text-violet-300' }

export default function Alarms({ snap, live }: { snap: Snapshot; live: WsEvent[] }) {
  const can = useCan()
  const { lang, t } = useI18n()
  const { run } = useAction()
  const [events, setEvents] = useState<{ id: number; ts: number; kind: string; data: any }[]>([])
  const [kind, setKind] = useState('')
  useEffect(() => {
    const load = () => api.events(300).then(setEvents).catch(() => {})
    load(); const t = setInterval(load, 3000); return () => clearInterval(t)
  }, [live.length])
  const technical = can('config')
  const shown = kind ? events.filter((e) => e.kind === kind) : events
  const kinds = Array.from(new Set(events.map((e) => e.kind)))
  return (
    <div className="mx-auto max-w-6xl">
     <PageHeader icon="bell" title={t('알람/이벤트')} sub={`${t('활성 알람')} ${snap.alarms.length}`} />
     <div className="grid items-start gap-4 lg:grid-cols-5">
      <Card className="lg:col-span-2" title={t('활성 알람')} icon="alert"
        actions={snap.alarms.length > 0 && can('run') && <button className="btn btn-sm btn-warn" onClick={() => run(() => api.control('reset'))}><Icon name="reset" size={15} />{t('조치 완료 · 다시 준비')}</button>}>
        {snap.alarms.length === 0 ? <Empty>{t('알람 없음')}</Empty> : (
          <ul className="space-y-2">
            {snap.alarms.map((a) => (
              <li key={a.code} className={`rounded-xl border border-l-4 border-zinc-800 bg-zinc-950/40 p-3 ${sevBorder[a.severity] ?? ''}`}>
                <div className="flex items-center gap-2">
                  <span className={`shrink-0 rounded px-2 py-0.5 text-xs font-bold text-white ${sev[a.severity]}`}>{t(sevLabel[a.severity] ?? a.severity)}</span>
                  <span className="text-[15px] font-bold">{alarmHelp(a, lang).title}</span>
                  {!a.acked && can('run') && <button className="btn btn-sm btn-quiet ml-auto" onClick={() => run(() => api.ack(a.code))}><Icon name="check" size={14} />{t('확인')}</button>}
                </div>
                <div className="mt-1.5 text-sm text-zinc-300">{alarmHelp(a, lang).cause}</div>
                <ol className="mt-2 list-inside list-decimal space-y-1 text-sm text-zinc-100">
                  {alarmHelp(a, lang, snap).steps.map((x) => <li key={x.text} className={x.done ? 'text-zinc-500 line-through' : ''}>{x.text}</li>)}
                </ol>
                <div className="mt-2 text-xs text-zinc-500">{fmtTs(a.ts)}{technical && <span className="ml-2 font-mono">{a.code} · {a.message}</span>}</div>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card className="lg:col-span-3" title={t('이벤트 로그')} icon="recipe"
        actions={<Segmented size="sm" value={kind} onChange={setKind} options={[{ v: '', label: t('전체') }, ...kinds.map((k) => ({ v: k, label: kindLabel(k, lang) }))]} />}>
        <div className="max-h-[70vh] overflow-auto">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-zinc-800">
              {shown.map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap py-1.5 pr-2 text-zinc-500">{fmtTs(e.ts)}</td>
                  <td className="pr-2"><span className={`rounded px-1.5 py-0.5 ${kindTone[e.kind] ?? 'bg-zinc-800'}`}>{kindLabel(e.kind, lang)}</span></td>
                  <td className="text-zinc-200" title={technical ? JSON.stringify(e.data) : undefined}>{eventText(e.kind, e.data, lang)}</td>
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
