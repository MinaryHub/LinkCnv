/* confirmDialog(): asks before something that can't simply be undone. Resolves true / false. */
import { useEffect, useRef, useState } from 'react'
import { useT } from './i18n'

type Ask = { title: string; desc?: string; action: string; danger?: boolean }
let open: ((a: Ask) => Promise<boolean>) | null = null
export const confirmDialog = (a: Ask) => (open ? open(a) : Promise.resolve(false))

export function DialogHost() {
  const t = useT()
  const [ask, setAsk] = useState<(Ask & { done: (v: boolean) => void }) | null>(null)
  const yes = useRef<HTMLButtonElement>(null)
  useEffect(() => { open = (a) => new Promise((done) => setAsk({ ...a, done })); return () => { open = null } }, [])
  const close = (v: boolean) => { ask?.done(v); setAsk(null) }
  useEffect(() => {
    if (!ask) return
    yes.current?.focus()
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(false) }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })
  if (!ask) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-4 sm:items-center" onClick={() => close(false)}>
      <div role="alertdialog" aria-modal="true" aria-label={ask.title} className="pop w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="text-xl font-bold text-zinc-50">{ask.title}</div>
        {ask.desc && <div className="mt-2 text-[15px] leading-relaxed text-zinc-300">{ask.desc}</div>}
        <div className="mt-5 grid grid-cols-2 gap-3">
          <button className="btn btn-ghost" onClick={() => close(false)}>{t('취소')}</button>
          <button ref={yes} className={`btn ${ask.danger ? 'btn-danger' : 'btn-primary'}`} onClick={() => close(true)}>{ask.action}</button>
        </div>
      </div>
    </div>
  )
}
