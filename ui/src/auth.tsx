import { createContext, useContext, useEffect, useState } from 'react'
import { api, setToken } from './api'
import { useT } from './i18n'

/* Roles: viewer < operator(운영자) < developer(개발자). The server sends the caller's
   permission list (GET /api/auth/me); the UI only hides/disables — the API enforces. */
export type Perm = 'view' | 'run' | 'manual' | 'robot' | 'config' | 'sim' | 'ota'
type AuthState = { role: string; enabled: boolean; perms: string[] }
const ALL: Perm[] = ['view', 'run', 'manual', 'robot', 'config', 'sim', 'ota']
export const ROLE_LABEL: Record<string, string> = { viewer: '뷰어', operator: '운영자', developer: '개발자' }
const Ctx = createContext<{ auth: AuthState; refresh: () => void; logout: () => void; can: (p: Perm) => boolean; login: () => void }>({
  auth: { role: 'developer', enabled: false, perms: ALL }, refresh: () => {}, logout: () => {}, can: () => true, login: () => {},
})

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [auth, setAuth] = useState<AuthState>({ role: 'developer', enabled: false, perms: ALL })
  const [showLogin, setShowLogin] = useState(false)
  const refresh = () => api.me().then((r) => setAuth({ ...r, perms: r.perms ?? ALL })).catch(() => {})
  useEffect(() => {
    try { setToken(localStorage.getItem('linkcnv.token')) } catch { /* ignore */ }
    refresh()
    const t = setInterval(refresh, 60000)
    return () => clearInterval(t)
  }, [])
  const logout = () => { setToken(null); try { localStorage.removeItem('linkcnv.token') } catch { /* ignore */ } refresh() }
  const can = (p: Perm) => auth.perms.includes(p)
  return (
    <Ctx.Provider value={{ auth, refresh, logout, can, login: () => setShowLogin(true) }}>
      {children}
      {showLogin && <LoginDialog onClose={() => setShowLogin(false)} />}
    </Ctx.Provider>
  )
}
export function useAuth() { return useContext(Ctx) }
export function useCan() { return useContext(Ctx).can }

const PERM_ROLE: Record<Perm, string> = { view: 'viewer', run: 'operator', manual: 'operator', robot: 'operator', config: 'developer', sim: 'developer', ota: 'developer' }

/** Render children only with permission `perm`; otherwise a lock card with a login button. */
export function Guard({ perm, children, inline }: { perm: Perm; children: React.ReactNode; inline?: boolean }) {
  const t = useT()
  const { can, login } = useContext(Ctx)
  if (can(perm)) return <>{children}</>
  const need = t(ROLE_LABEL[PERM_ROLE[perm]])
  return (
    <div className={`${inline ? 'rounded-xl border border-dashed border-zinc-700 p-3' : 'card mx-auto max-w-md text-center'} text-sm text-zinc-400`}>
      🔒 {need} {t('권한이 필요합니다')}
      <button className="btn btn-ghost ml-3 !px-3 !py-1 !text-sm" onClick={login}>{t('로그인')}</button>
    </div>
  )
}
/** Disables every control inside unless the user has `perm` (fieldset semantics). */
export function Perm({ perm, children, className }: { perm: Perm; children: React.ReactNode; className?: string }) {
  const can = useCan()
  return <fieldset disabled={!can(perm)} className={`min-w-0 ${className ?? ''}`} title={can(perm) ? undefined : '권한 없음'}>{children}</fieldset>
}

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
        <div className="mt-1 text-xs text-zinc-500">{t('운영자 또는 개발자 PIN을 입력하세요.')}</div>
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
