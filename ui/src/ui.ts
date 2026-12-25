/* Screen preferences of this device: theme and text size (kept in the browser). */
import { useSyncExternalStore } from 'react'

export type Theme = 'dark' | 'light' | 'auto'
type Ui = { theme: Theme; scale: number }
const get = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
let ui: Ui = { theme: (get('linkcnv.theme') as Theme) || 'dark', scale: Number(get('linkcnv.scale')) || 100 }
const subs = new Set<() => void>()
const light = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: light)') : null

export function applyUi() {
  const el = document.documentElement
  el.dataset.theme = ui.theme === 'auto' ? (light?.matches ? 'light' : 'dark') : ui.theme
  el.style.fontSize = ui.scale === 100 ? '' : `${ui.scale}%`      // everything is sized in rem
}
light?.addEventListener('change', applyUi)

export function setUi(p: Partial<Ui>) {
  ui = { ...ui, ...p }
  try { localStorage.setItem('linkcnv.theme', ui.theme); localStorage.setItem('linkcnv.scale', String(ui.scale)) } catch { /* private mode */ }
  applyUi()
  subs.forEach((f) => f())
}
export const useUi = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f) } }, () => ui)
