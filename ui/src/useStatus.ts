import { useEffect, useRef, useState } from 'react'
import { api, type Snapshot } from './api'

export type WsEvent = { type: string; data: any; at: number }

export function useStatus() {
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [connected, setConnected] = useState(false)
  const [events, setEvents] = useState<WsEvent[]>([])
  const retry = useRef<number | undefined>(undefined)
  const connectedRef = useRef(false)
  const lastAt = useRef(Date.now())
  const [online, setOnline] = useState(true)      // fresh data within the last 3 s

  useEffect(() => {
    let ws: WebSocket | null = null
    let closed = false
    const got = () => { lastAt.current = Date.now(); setOnline(true) }
    const watch = setInterval(() => { if (Date.now() - lastAt.current > 3000) setOnline(false) }, 500)
    // HTTP fallback so the UI renders even before/without the WebSocket
    api.status().then((s) => setSnap((prev) => prev ?? s)).catch(() => {})
    const poll = setInterval(() => {
      api.status().then((s) => { got(); setSnap((prev) => (connectedRef.current ? prev : s)) }).catch(() => {})
    }, 2000)
    const connect = () => {
      const proto = location.protocol === 'https:' ? 'wss' : 'ws'
      ws = new WebSocket(`${proto}://${location.host}/ws/status`)
      ws.onopen = () => { connectedRef.current = true; setConnected(true) }
      ws.onmessage = (m) => {
        const msg = JSON.parse(m.data)
        got()
        if (msg.type === 'status') setSnap(msg.data)
        else setEvents((e) => [{ ...msg, at: Date.now() }, ...e].slice(0, 100))
      }
      ws.onclose = () => {
        connectedRef.current = false
        setConnected(false)
        if (!closed) retry.current = window.setTimeout(connect, 1000)
      }
      ws.onerror = () => ws?.close()
    }
    connect()
    return () => { closed = true; clearTimeout(retry.current); clearInterval(poll); clearInterval(watch); ws?.close() }
  }, [])
  return { snap, connected, online, events }
}
