import { useState, type ReactNode } from 'react'
import { friendlyError } from './guide'
import { useI18n, useT } from './i18n'
import { Icon, type IconName } from './icons'
import { notify } from './toast'
import { TipBody, useHelp, useTip } from './tooltip'

/* ---------------------------------------------------------------- state */
export const stateColor: Record<string, string> = {
  init: 'bg-zinc-600', idle: 'bg-sky-600', running: 'bg-emerald-600', jam: 'bg-amber-500 text-black',
  fault: 'bg-red-600', manual: 'bg-violet-600', estop: 'bg-red-700 animate-pulse',
}
/** Softer tone for large state panels: [panel bg, ring, text]. */
export const stateTone: Record<string, string> = {
  init: 'bg-zinc-500/10 ring-zinc-500/30 text-zinc-200',
  idle: 'bg-sky-500/10 ring-sky-500/30 text-sky-300',
  running: 'bg-emerald-500/10 ring-emerald-500/40 text-emerald-300',
  jam: 'bg-amber-500/15 ring-amber-500/50 text-amber-300',
  fault: 'bg-red-500/15 ring-red-500/50 text-red-300',
  manual: 'bg-violet-500/10 ring-violet-500/40 text-violet-300',
  estop: 'bg-red-600/20 ring-red-500/70 text-red-300 animate-pulse',
}
export const stateLabel: Record<string, string> = {
  init: '초기화', idle: '대기', running: '운전', jam: '잼(끼임)', fault: '고장', manual: '수동', estop: '비상정지',
}

export function StateBadge({ state, big }: { state: string; big?: boolean }) {
  const t = useT()
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-lg font-bold text-white ${stateColor[state] ?? 'bg-zinc-600'} ${big ? 'px-5 py-3 text-2xl' : 'px-2.5 py-1 text-xs'}`}>
      {!big && state === 'running' && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />}
      {t(stateLabel[state] ?? state)}
    </span>
  )
}

const DOT_ON: Record<string, string> = {
  emerald: 'bg-emerald-400 shadow-[0_0_8px] shadow-emerald-400/60',
  amber: 'bg-amber-400 shadow-[0_0_8px] shadow-amber-400/60',
  red: 'bg-red-500 shadow-[0_0_8px] shadow-red-500/60',
  sky: 'bg-sky-400 shadow-[0_0_8px] shadow-sky-400/60',
  violet: 'bg-violet-400 shadow-[0_0_8px] shadow-violet-400/60',
  pink: 'bg-pink-400 shadow-[0_0_8px] shadow-pink-400/60',
}
export function Dot({ on, color = 'emerald' }: { on: boolean | null | undefined; color?: string }) {
  const cls = on == null ? 'bg-zinc-700/60' : on ? DOT_ON[color] ?? DOT_ON.emerald : 'bg-zinc-700'
  return <span className={`inline-block h-3 w-3 shrink-0 rounded-full ${cls}`} />
}

/* ---------------------------------------------------------------- actions */
/** Runs a command: busy flag while it runs, failures as a plain-language message. Without
    `inline` the message pops up as a toast; with it the caller shows `err` in an ErrorBar. */
export function useAction(inline = false) {
  const { lang } = useI18n()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await fn() } catch (e: any) {
      const msg = friendlyError(e.message || String(e), lang)
      if (inline) { setErr(msg); setTimeout(() => setErr(null), 6000) } else notify(msg)
    }
    finally { setBusy(false) }
  }
  return { busy, err, run }
}

export function ErrorBar({ err }: { err: string | null }) {
  if (!err) return null
  return (
    <div className="flex items-start gap-2 rounded-lg border border-red-800/70 bg-red-950/50 px-3 py-2 text-sm text-red-300">
      <Icon name="alert" size={16} className="mt-0.5 shrink-0" />{err}
    </div>
  )
}

export function fmtTs(ts: number) {
  return new Date(ts * 1000).toLocaleString(document.documentElement.lang === 'en' ? 'en-GB' : 'ko-KR', { hour12: false })
}

/* ---------------------------------------------------------------- layout */
export function Card({ title, icon, actions, children, className = '', bodyClass = '', id }: {
  title?: ReactNode; icon?: IconName; actions?: ReactNode; children?: ReactNode; className?: string; bodyClass?: string; id?: string
}) {
  return (
    <section id={id} className={`card ${className}`}>
      {(title || actions) && (
        <div className="card-h">
          {title && <h2 className="card-t">{icon && <Icon name={icon} size={16} />}{title}</h2>}
          {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  )
}

export function PageHeader({ title, sub, actions, icon }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; icon?: IconName }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      {icon && <div className="grid h-10 w-10 place-items-center rounded-xl bg-zinc-800/80 text-zinc-300"><Icon name={icon} size={20} /></div>}
      <div className="min-w-0">
        <h1 className="text-lg font-bold tracking-tight text-zinc-50">{title}</h1>
        {sub && <div className="text-sm text-zinc-400">{sub}</div>}
      </div>
      {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/** Number tile. `h` = help key for the hover tooltip. */
export function Stat({ k, v, unit, warn, h, tone }: { k: ReactNode; v: ReactNode; unit?: string; warn?: boolean; h?: string; tone?: 'accent' }) {
  const tip = useTip()
  const desc = useHelp()(h)
  return (
    <div {...tip(desc && <TipBody title={k} desc={desc} />)}
      className={`rounded-xl bg-zinc-950/50 px-3 py-2 ring-1 ring-inset ${warn ? 'ring-amber-500/50' : 'ring-line'} ${desc ? 'cursor-help' : ''}`}>
      <div className="truncate text-[11px] text-zinc-500">{k}</div>
      <div className={`text-xl font-semibold leading-tight tabular-nums ${warn ? 'text-amber-400' : tone === 'accent' ? 'text-emerald-300' : 'text-zinc-50'}`}>
        {v}{unit && <span className="ml-0.5 text-xs font-normal text-zinc-500">{unit}</span>}
      </div>
    </div>
  )
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
      className="inline-flex min-h-10 items-center gap-2.5 text-sm text-zinc-300 disabled:opacity-40">
      <span className={`relative h-6 w-11 shrink-0 rounded-full transition ${checked ? 'bg-emerald-600' : 'bg-zinc-700'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
      </span>
      {label}
    </button>
  )
}

export function Segmented<T extends string>({ value, options, onChange, size = 'md' }: {
  value: T; options: { v: T; label: ReactNode }[]; onChange: (v: T) => void; size?: 'sm' | 'md'
}) {
  return (
    <div className="inline-flex flex-wrap gap-1 rounded-xl bg-zinc-950/60 p-1 ring-1 ring-inset ring-line">
      {options.map((o) => (
        <button key={o.v} type="button" onClick={() => onChange(o.v)}
          className={`rounded-lg font-medium transition ${size === 'sm' ? 'px-2.5 py-1 text-xs' : 'min-h-9 px-3.5 text-sm'} ${o.v === value ? 'bg-zinc-100 text-zinc-900 shadow' : 'text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200'}`}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Empty({ icon = 'check', children }: { icon?: IconName; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-sm text-zinc-500">
      <div className="grid h-10 w-10 place-items-center rounded-full bg-zinc-800/70 text-zinc-400"><Icon name={icon} size={18} /></div>
      {children}
    </div>
  )
}
