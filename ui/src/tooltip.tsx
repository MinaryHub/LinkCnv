/* Cursor-following hover tooltip. A single floating box is rendered into
   document.body (portal), so it also works on elements inside CSS 3D
   transforms, where position:fixed would be relative to the transformed parent. */
import { createContext, Fragment, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { HELP } from './help'
import { useI18n } from './i18n'

type TipState = { content: ReactNode; x: number; y: number } | null
type Api = { show: (c: ReactNode, x: number, y: number) => void; hide: () => void; suspend: (on: boolean) => void }
const Ctx = createContext<Api>({ show: () => {}, hide: () => {}, suspend: () => {} })

export function TipProvider({ children }: { children: ReactNode }) {
  const [tip, setTip] = useState<TipState>(null)
  const suspended = useRef(false)
  const api = useMemo<Api>(() => ({
    show: (content, x, y) => { if (!suspended.current) setTip({ content, x, y }) },
    hide: () => setTip(null),
    suspend: (on) => { suspended.current = on; if (on) setTip(null) },
  }), [])
  return (
    <Ctx.Provider value={api}>
      {children}
      {tip && createPortal(<TipBox {...tip} />, document.body)}
    </Ctx.Provider>
  )
}

function TipBox({ content, x, y }: { content: ReactNode; x: number; y: number }) {
  const W = 300
  const left = Math.min(x + 14, window.innerWidth - W - 8)
  const below = y + 18 + 120 < window.innerHeight
  return (
    <div role="tooltip"
      className="pointer-events-none fixed z-[1000] rounded-lg border border-zinc-700 bg-zinc-950/95 px-3 py-2 text-xs leading-relaxed text-zinc-200 shadow-xl backdrop-blur"
      style={{ left: Math.max(8, left), maxWidth: W, ...(below ? { top: y + 18 } : { bottom: window.innerHeight - y + 12 }) }}>
      {content}
    </div>
  )
}

export function useTipApi() { return useContext(Ctx) }

/** Returns props to spread on any element: <div {...tip(content)} />. */
export function useTip() {
  const api = useContext(Ctx)
  return useCallback((content: ReactNode) => content == null || content === '' ? {} : {
    onPointerEnter: (e: React.PointerEvent) => api.show(content, e.clientX, e.clientY),
    onPointerMove: (e: React.PointerEvent) => api.show(content, e.clientX, e.clientY),
    onPointerLeave: () => api.hide(),
  }, [api])
}

/** Help text lookup for a parameter key, in the current UI language. */
export function useHelp() {
  const { lang } = useI18n()
  return useCallback((key: string | undefined) => {
    if (!key) return undefined
    const h = HELP[key]
    return h ? h[lang === 'en' ? 1 : 0] : undefined
  }, [lang])
}

/** Title + description block used inside tooltips. */
export function TipBody({ title, desc, rows }: { title?: ReactNode; desc?: ReactNode; rows?: [ReactNode, ReactNode][] }) {
  return (
    <div>
      {title && <div className="mb-0.5 font-semibold text-zinc-50">{title}</div>}
      {desc && <div className="text-zinc-300">{desc}</div>}
      {rows && rows.length > 0 && (
        <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 tabular-nums">
          {rows.map(([k, v], i) => <Fragment key={i}><dt className="text-zinc-500">{k}</dt><dd className="text-zinc-100">{v}</dd></Fragment>)}
        </dl>
      )}
    </div>
  )
}

/** Inline label with dotted underline that shows its help text on hover. */
export function HelpLabel({ k, children, className = '' }: { k: string; children: ReactNode; className?: string }) {
  const tip = useTip()
  const help = useHelp()(k)
  if (!help) return <span className={className}>{children}</span>
  return (
    <span {...tip(<TipBody title={children} desc={help} />)}
      className={`cursor-help underline decoration-zinc-600 decoration-dotted underline-offset-4 ${className}`}>{children}</span>
  )
}
