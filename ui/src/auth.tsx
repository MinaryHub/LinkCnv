import { createContext, useContext, useEffect, useState } from 'react'
import { api, setToken } from './api'
import { useT } from './i18n'

type AuthState = { role: string; enabled: boolean }
const Ctx = createContext<{ auth: AuthState; refresh: () => void; logout: () => void }>({
  auth: { role: 'admin', enabled: false }, refresh: () => {}, logout: () => {},
})

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [auth, setAuth] = useState<AuthState>({ role: 'admin', enabled: false })
  const refresh = () => api.me().then(setAuth).catch(() => {})
  useEffect(() => {
    try { setToken(localStorage.getItem('linkcnv.token')) } catch { /* ignore */ }
    refresh()
    const t = setInterval(refresh, 60000)
    return () => clearInterval(t)
  }, [])
  const logout = () => { setToken(null); try { localStorage.removeItem('linkcnv.token') } catch { /* ignore */ } refresh() }
  return <Ctx.Provider value={{ auth, refresh, logout }}>{children}</Ctx.Provider>
}
export function useAuth() { return useContext(Ctx) }

export function LoginDialog({ onClose }: { onClose: () => void }) {
  const t = useT()
  const { refresh } = useAuth()
  const [pin, setPin] = useState('')
  const [err, setErr] = useState(false)
  const submit = async () => {
    try {
      const r = await api.login(pin)
      setToken(r.token)
      try { localStorage.setItem('linkcnv.token', r.token) } catch { /* ignore */ }
      refresh(); onClose()
    } catch { setErr(true); setPin(''); setTimeout(() => setErr(false), 1500) }
  }
  const key = (k: string) => {
    if (k === 'C') setPin('')
    else if (k === '<') setPin((p) => p.slice(0, -1))
    else if (pin.length < 8) setPin((p) => p + k)
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70" onClick={onClose}>
      <div className="card w-80" onClick={(e) => e.stopPropagation()}>
        <div className="label">{t('PIN 입력')}</div>
        <div className="mt-1 text-xs text-zinc-500">{t('운영자 또는 관리자 PIN을 입력하세요.')}</div>
        <div className={`mt-3 flex h-12 items-center justify-center rounded-lg bg-zinc-800 text-2xl tracking-[0.4em] ${err ? 'ring-2 ring-red-500' : ''}`}>
          {'●'.repeat(pin.length) || <span className="text-zinc-600 text-base tracking-normal">····</span>}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {['1','2','3','4','5','6','7','8','9','C','0','<'].map((k) => (
            <button key={k} className="btn btn-ghost !py-3 text-lg" onClick={() => key(k)}>{k === 'C' ? t('지우기') : k}</button>
          ))}
        </div>
        <button className="btn btn-primary mt-3 w-full" disabled={!pin} onClick={submit}>{t('로그인')}</button>
      </div>
    </div>
  )
}
