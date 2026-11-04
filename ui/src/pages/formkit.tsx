/* Small form building blocks shared by the profile editor and setup sections. */
import { useEffect, useState } from 'react'
import { useT } from '../i18n'

export function Section({ title, children, onAdd, extra }: { title: string; children: React.ReactNode; onAdd?: () => void; extra?: React.ReactNode }) {
  const t = useT()
  return (
    <section className="card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="label">{t(title)}</span>
        <div className="flex flex-wrap items-center gap-2">
          {extra}
          {onAdd && <button className="btn btn-ghost !px-3 !py-1 !text-sm" onClick={onAdd}>{t('+ 추가')}</button>}
        </div>
      </div>
      <div className="mt-2 space-y-2">{children}</div>
    </section>
  )
}
export function Grid({ children }: { children: React.ReactNode }) { return <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">{children}</div> }
export function Row({ children, onDel, tone }: { children: React.ReactNode; onDel?: () => void; tone?: string }) {
  return (
    <div className={`relative grid gap-3 rounded-xl p-3 pr-12 sm:grid-cols-3 lg:grid-cols-6 ${tone ?? 'bg-zinc-800/50'}`}>
      {children}
      {onDel && <button type="button" className="absolute right-2 top-2 rounded-lg px-2 py-1 text-zinc-500 hover:bg-red-900/50 hover:text-red-300" onClick={onDel}>✕</button>}
    </div>
  )
}
export function F({ label, children, wide, full, hint }: { label: string; children: React.ReactNode; wide?: boolean; full?: boolean; hint?: string }) {
  const t = useT()
  return (
    <label className={`block ${full ? 'sm:col-span-3 lg:col-span-6' : wide ? 'sm:col-span-3' : ''}`}>
      <span className="label">{t(label)}</span>
      <div className="mt-1">{children}</div>
      {hint && <div className="mt-0.5 text-[11px] text-zinc-500">{t(hint)}</div>}
    </label>
  )
}
export function DrvSel({ v, names, onChange }: { v: string; names: string[]; onChange: (v: string) => void }) {
  return <select className="input" value={v} onChange={(e) => onChange(e.target.value)}>{names.map((n) => <option key={n}>{n}</option>)}</select>
}
export function JsonInput({ value, onChange }: { value: any; onChange: (v: any) => void }) {
  const [txt, setTxt] = useState(JSON.stringify(value ?? {}))
  const [bad, setBad] = useState(false)
  useEffect(() => { setTxt(JSON.stringify(value ?? {})) }, [value])
  return <input className={`input font-mono text-xs ${bad ? '!border-red-500' : ''}`} value={txt}
    onChange={(e) => { setTxt(e.target.value); try { onChange(JSON.parse(e.target.value)); setBad(false) } catch { setBad(true) } }} />
}
export function Num({ v, onChange, step, min, max, placeholder }: { v: number | null | undefined; onChange: (v: number | null) => void; step?: number; min?: number; max?: number; placeholder?: string }) {
  return <input className="input" type="number" step={step} min={min} max={max} placeholder={placeholder} value={v ?? ''}
    onChange={(e) => onChange(e.target.value === '' ? null : +e.target.value)} />
}
/** Register address input: accepts decimal or 0x-hex, shows hex. */
export function HexInput({ v, onChange, placeholder, addr }: { v: number | undefined; onChange: (v: number | undefined) => void; placeholder?: string; addr?: boolean }) {
  // addr: register address -> always 0x0000 form; otherwise hex only for values >= 16
  const fmt = (n: number | undefined) => (n == null ? '' : Number.isInteger(n) && n >= 0 && (addr || n >= 16) ? `0x${n.toString(16).toUpperCase().padStart(addr ? 4 : 2, '0')}` : String(n))
  const [txt, setTxt] = useState(fmt(v))
  const [bad, setBad] = useState(false)
  useEffect(() => { setTxt(fmt(v)) }, [v])
  return <input className={`input font-mono ${bad ? '!border-red-500' : ''}`} value={txt} placeholder={placeholder}
    onChange={(e) => {
      const s = e.target.value.trim(); setTxt(e.target.value)
      if (s === '') { setBad(false); onChange(undefined); return }
      const n = /^0x[0-9a-f]+$/i.test(s) ? parseInt(s, 16) : Number(s)
      if (Number.isFinite(n)) { setBad(false); onChange(n) } else setBad(true)
    }} />
}
export function Check({ v, onChange, label }: { v: boolean; onChange: (v: boolean) => void; label: string }) {
  const t = useT()
  return <label className="flex h-9 items-center gap-2 text-sm"><input type="checkbox" checked={!!v} onChange={(e) => onChange(e.target.checked)} /> {t(label)}</label>
}
