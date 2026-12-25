/* Everything needed to run the conveyor, in one place: what is happening, what to do next,
   Start / Stop, speed and work mode. Start and Stop never change place or meaning. */
import { useEffect, useState } from 'react'
import type { Snapshot } from './api'
import { api } from './api'
import { Guard, useCan } from './auth'
import { useAction } from './components'
import { canStart, guideFor, recipeName, type Guide } from './guide'
import { useI18n } from './i18n'
import { Icon, type IconName } from './icons'

const TONE: Record<Guide['tone'], { box: string; icon: IconName; btn: string }> = {
  ready: { box: 'bg-sky-500/10 ring-sky-500/30 text-sky-200', icon: 'check', btn: '' },
  run: { box: 'bg-emerald-500/10 ring-emerald-500/40 text-emerald-200', icon: 'play', btn: '' },
  wait: { box: 'bg-sky-500/10 ring-sky-500/40 text-sky-200', icon: 'update', btn: 'bg-sky-600 text-white hover:bg-sky-500' },
  warn: { box: 'bg-amber-500/15 ring-amber-500/50 text-amber-200', icon: 'alert', btn: 'bg-amber-500 text-black hover:bg-amber-400' },
  stop: { box: 'bg-red-500/15 ring-red-500/60 text-red-200', icon: 'alert', btn: 'bg-amber-500 text-black hover:bg-amber-400' },
  manual: { box: 'bg-violet-500/10 ring-violet-500/40 text-violet-200', icon: 'manual', btn: 'bg-violet-600 text-white hover:bg-violet-500' },
}

export function OperatorPanel({ snap }: { snap: Snapshot }) {
  const { lang, t } = useI18n()
  const can = useCan()
  const { busy, run } = useAction()
  const g = guideFor(snap, lang)
  const tone = TONE[g.tone]
  const ok = can('run')
  return (
    <section className="card flex flex-col gap-4">
      <div className={`rounded-xl px-4 py-3.5 ring-1 ring-inset ${tone.box}`} aria-live="polite">
        <div className="flex items-start gap-3">
          <Icon name={tone.icon} size={26} className="mt-1 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-2xl font-bold leading-snug tracking-tight">{g.title}</div>
            {g.desc && <div className="mt-0.5 text-[15px] text-zinc-300">{g.desc}</div>}
          </div>
        </div>
        {g.steps.length > 0 && (
          <ol className="mt-3 space-y-2">
            {g.steps.map((s, i) => (
              <li key={i} className="flex items-center gap-3 text-[15px] text-zinc-100">
                <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold ${s.done ? 'bg-emerald-600 text-white' : 'bg-zinc-100/15'}`}>
                  {s.done ? <Icon name="check" size={15} /> : i + 1}
                </span>
                <span className={s.done ? 'text-zinc-400 line-through' : ''}>{s.text}</span>
              </li>
            ))}
          </ol>
        )}
        {g.action && ok && (
          <button className={`btn mt-3 !min-h-14 w-full text-lg ${tone.btn}`} disabled={busy} onClick={() => run(() => api.control(g.action!.do))}>{g.action.label}</button>
        )}
      </div>

      {ok ? (
        <div className="grid grid-cols-2 gap-3">
          <button className="btn !min-h-28 [@media(max-height:520px)]:!min-h-20 flex-col !gap-1 bg-emerald-600 !text-2xl text-white hover:bg-emerald-500" disabled={busy || !canStart(snap)}
            onClick={() => run(() => api.control('start'))}><Icon name="play" size={30} />{t('시작')}</button>
          {/* never disabled: stop must work whatever the screen thinks the state is */}
          <button className={`btn !min-h-28 [@media(max-height:520px)]:!min-h-20 flex-col !gap-1 !text-2xl ${snap.motors.some((m) => m.running) || snap.state === 'running' ? 'bg-red-600 text-white hover:bg-red-500' : 'bg-red-500/10 text-red-300 ring-2 ring-inset ring-red-500/50 hover:bg-red-500/20'}`}
            onClick={() => run(() => api.control('stop'))}><Icon name="stop" size={30} />{t('정지')}</button>
        </div>
      ) : <Guard perm="run" inline>{null}</Guard>}

      <SpeedControl snap={snap} disabled={!ok} />
      <ModePicker snap={snap} disabled={!ok} />
    </section>
  )
}

const SPEEDS = [{ v: 50, ko: '천천히', en: 'Slow' }, { v: 100, ko: '보통', en: 'Normal' }, { v: 130, ko: '빠르게', en: 'Fast' }]

function SpeedControl({ snap, disabled }: { snap: Snapshot; disabled: boolean }) {
  const { lang, t } = useI18n()
  const { busy, run } = useAction()
  const sp = snap.speed
  if (!sp || !sp.adjustable) return null
  const full = snap.sim?.mm_per_s ?? snap.motors[0]?.surface_mm_s
  const base = Number(snap.recipe_cfg.speed_pct)
  const max = Math.min(150, Math.floor(10000 / Math.max(1, base) / 10) * 10)   // never above 100 % motor speed
  const set = (v: number) => run(() => api.speed(Math.max(20, Math.min(Math.max(100, max), v))))
  const fast = Math.min(130, max)
  return (
    <fieldset disabled={disabled || busy} className="min-w-0">
      <div className="mb-1.5 flex items-baseline justify-between">
        <span className="label">{t('속도')}</span>
        <span className="text-sm text-zinc-400"><b className="text-2xl font-bold tabular-nums text-zinc-50">{full ? (full * sp.effective_pct / 100 * 0.06).toFixed(1) : sp.effective_pct}</b> {full ? 'm/min' : '%'}</span>
      </div>
      <div className="flex gap-2">
        <button className="btn btn-ghost w-12 !px-0 text-2xl" aria-label={t('속도 낮추기')} disabled={sp.override <= 20} onClick={() => set(sp.override - 10)}>−</button>
        <div className="grid flex-1 grid-cols-3 gap-1 rounded-xl bg-zinc-950/60 p-1 ring-1 ring-inset ring-line">
          {SPEEDS.map((o) => {
            const v = o.v > 100 ? fast : o.v
            const on = sp.override === v && (o.v <= 100 || v > 100)
            return (
              <button key={o.v} type="button" disabled={o.v > 100 && v <= 100} onClick={() => set(v)}
                className={`min-h-10 rounded-lg text-[15px] font-semibold transition disabled:opacity-30 ${on ? 'bg-zinc-100 text-zinc-900 shadow' : 'text-zinc-300 hover:bg-zinc-800'}`}>{lang === 'en' ? o.en : o.ko}</button>
            )
          })}
        </div>
        <button className="btn btn-ghost w-12 !px-0 text-2xl" aria-label={t('속도 높이기')} disabled={sp.override >= Math.max(100, max)} onClick={() => set(sp.override + 10)}>+</button>
      </div>
    </fieldset>
  )
}

function ModePicker({ snap, disabled }: { snap: Snapshot; disabled: boolean }) {
  const { lang, t } = useI18n()
  const { busy, run } = useAction()
  const [names, setNames] = useState<string[]>([])
  const key = `${snap.recipe}|${snap.module.type}|${snap.module.name}`
  useEffect(() => { api.profile().then((p) => setNames(Object.keys(p.recipes ?? {}))).catch(() => {}) }, [key])
  if (names.length < 2) return null
  return (
    <fieldset disabled={disabled || busy} className="min-w-0">
      <div className="label mb-1.5">{t('작업 모드')}</div>
      <div className="flex flex-wrap gap-2">
        {names.map((n) => (
          <button key={n} type="button" aria-pressed={n === snap.recipe} onClick={() => n !== snap.recipe && run(() => api.recipe(n))}
            className={`min-h-11 rounded-xl px-4 text-[15px] font-medium ring-1 ring-inset transition ${n === snap.recipe ? 'bg-zinc-100 text-zinc-900 ring-transparent' : 'bg-zinc-950/40 text-zinc-300 ring-line hover:bg-zinc-800'}`}>{recipeName(n, lang)}</button>
        ))}
      </div>
    </fieldset>
  )
}

/** Compact Start / Stop for the top bar of every other page. */
export function QuickControls({ snap }: { snap: Snapshot }) {
  const { t } = useI18n()
  const can = useCan()
  const { busy, run } = useAction()
  if (!can('run')) return null
  return (
    <div className="flex gap-1.5">
      <button className="btn btn-sm !min-h-10 bg-emerald-600 text-white hover:bg-emerald-500" disabled={busy || !canStart(snap)} onClick={() => run(() => api.control('start'))}>
        <Icon name="play" size={16} /><span className="hidden sm:inline">{t('시작')}</span></button>
      <button className="btn btn-sm !min-h-10 bg-red-600 !px-4 text-white hover:bg-red-500" onClick={() => run(() => api.control('stop'))}>
        <Icon name="stop" size={16} />{t('정지')}</button>
    </div>
  )
}
