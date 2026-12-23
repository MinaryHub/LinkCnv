/* Dead-man jog: the motor runs only while the browser keeps saying so.
   The command is repeated every 200 ms with a 700 ms life time, so a dropped connection, a
   closed tab or a crashed browser stops the motor by itself. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api'
import { friendlyError } from './guide'
import { useI18n } from './i18n'
import { notify } from './toast'

export type JogDir = 'fwd' | 'rev'
const REPEAT_MS = 200
const TTL_MS = 700

export function useJog(motor: string | undefined, speed: number) {
  const { lang } = useI18n()
  const [dir, setDir] = useState<JogDir | null>(null)
  const want = useRef<JogDir | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const speedRef = useRef(speed)
  useEffect(() => { speedRef.current = speed }, [speed])

  const halt = useCallback(() => api.jog({ motor, direction: 'fwd', speed_pct: 0, run: false }), [motor])
  const stop = useCallback(() => {
    if (!want.current) return
    want.current = null
    clearInterval(timer.current)
    setDir(null)
    halt().catch(() => { /* the motor stops when the jog expires */ })
  }, [halt])

  const start = useCallback((d: JogDir) => {
    clearInterval(timer.current)
    want.current = d
    setDir(d)
    const send = () => {
      if (want.current !== d) return
      api.jog({ motor, direction: d, speed_pct: speedRef.current, run: true, ttl_ms: TTL_MS })
        // released while this request was on its way: make sure "stop" is the last word
        .then(() => { if (!want.current) halt().catch(() => {}) })
        .catch((e) => { if (want.current) { notify(friendlyError(e.message, lang)); stop() } })
    }
    send()
    timer.current = window.setInterval(send, REPEAT_MS)
  }, [motor, halt, stop, lang])

  // leaving the page, switching tabs or losing focus counts as letting go
  useEffect(() => {
    const hidden = () => { if (document.hidden) stop() }
    window.addEventListener('blur', stop)
    document.addEventListener('visibilitychange', hidden)
    return () => { window.removeEventListener('blur', stop); document.removeEventListener('visibilitychange', hidden); stop() }
  }, [stop])
  return { dir, start, stop }
}

/** Props for a press-and-hold button. The release is caught anywhere on the screen. */
export function holdProps(jog: { start: (d: JogDir) => void; stop: () => void }, d: JogDir) {
  return {
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return
      const up = () => { window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); jog.stop() }
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', up)
      jog.start(d)
    },
    onKeyDown: (e: React.KeyboardEvent) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); jog.start(d) } },
    onKeyUp: (e: React.KeyboardEvent) => { if (e.key === ' ' || e.key === 'Enter') jog.stop() },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    style: { touchAction: 'none' as const },
  }
}
