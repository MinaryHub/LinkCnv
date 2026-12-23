import { useEffect, useState } from 'react'
import { Icon } from './icons'

type T = { id: number; msg: string; tone: 'error' | 'ok' }
let push: ((t: T) => void) | null = null
let n = 0
/** Short message at the bottom of the screen, visible from every page. */
export function notify(msg: string, tone: T['tone'] = 'error') { push?.({ id: ++n, msg, tone }) }

export function Toaster() {
  const [list, setList] = useState<T[]>([])
  useEffect(() => {
    push = (t) => {
      setList((l) => [...l.filter((x) => x.msg !== t.msg), t].slice(-3))
      setTimeout(() => setList((l) => l.filter((x) => x.id !== t.id)), t.tone === 'error' ? 6000 : 3000)
    }
    return () => { push = null }
  }, [])
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 md:bottom-6" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`flex max-w-lg items-center gap-2.5 rounded-xl px-4 py-3 text-[15px] font-medium shadow-xl ${t.tone === 'error' ? 'bg-red-600 text-white' : 'bg-emerald-600 text-white'}`}>
          <Icon name={t.tone === 'error' ? 'alert' : 'check'} size={18} className="shrink-0" />{t.msg}
        </div>
      ))}
    </div>
  )
}
