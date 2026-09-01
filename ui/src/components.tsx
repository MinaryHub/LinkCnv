import { useState } from 'react'
import { useT } from './i18n'

export const stateColor: Record<string, string> = {
  init: 'bg-zinc-600', idle: 'bg-sky-600', running: 'bg-emerald-600', jam: 'bg-amber-500 text-black',
  fault: 'bg-red-600', manual: 'bg-violet-600', estop: 'bg-red-700 animate-pulse',
}
export const stateLabel: Record<string, string> = {
  init: '초기화', idle: '대기', running: '운전', jam: '잼(끼임)', fault: '고장', manual: '수동', estop: '비상정지',
}

export function StateBadge({ state, big }: { state: string; big?: boolean }) {
  const t = useT()
  return (
    <span className={`rounded-lg font-bold text-white ${stateColor[state] ?? 'bg-zinc-600'} ${big ? 'px-5 py-3 text-2xl' : 'px-3 py-1 text-sm'}`}>
      {t(stateLabel[state] ?? state)}
    </span>
  )
}

export function Dot({ on, color = 'emerald' }: { on: boolean | null | undefined; color?: string }) {
  if (on == null) return <span className="inline-block h-3.5 w-3.5 rounded-full bg-zinc-700" />
  return <span className={`inline-block h-3.5 w-3.5 rounded-full ${on ? `bg-${color}-400 shadow-[0_0_8px] shadow-${color}-400/60` : 'bg-zinc-700'}`} />
}

export function useAction() {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn() } catch (e: any) { setErr(e.message ?? String(e)); setTimeout(() => setErr(null), 4000) }
    finally { setBusy(false) }
  }
  return { busy, err, run }
}

export function ErrorBar({ err }: { err: string | null }) {
  if (!err) return null
  return <div className="rounded-lg border border-red-800 bg-red-950/60 px-3 py-2 text-sm text-red-300">{err}</div>
}

export function fmtTs(ts: number) {
  return new Date(ts * 1000).toLocaleString('ko-KR', { hour12: false })
}
