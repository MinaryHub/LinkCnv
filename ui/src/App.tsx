import { NavLink, Route, Routes } from 'react-router-dom'
import { useStatus } from './useStatus'
import Dashboard from './pages/Dashboard'
import Manual from './pages/Manual'
import ProfilePage from './pages/Profile'
import Alarms from './pages/Alarms'
import Ota from './pages/Ota'
import Line from './pages/Line'
import { StateBadge } from './components'
import Diagnostics from './pages/Diagnostics'
import { useI18n } from './i18n'
import { LoginDialog, useAuth } from './auth'
import { lazy, Suspense, useState } from 'react'

const Sim3D = lazy(() => import('./pages/Sim3D'))

const nav = [
  ['/', '대시보드'],
  ['/sim', '3D 시뮬'],
  ['/manual', '수동조작'],
  ['/profile', '프로파일'],
  ['/diag', '진단'],
  ['/line', '라인'],
  ['/alarms', '알람/이벤트'],
  ['/ota', '업데이트'],
] as const

export default function App() {
  const { snap, connected, events } = useStatus()
  const { lang, setLang, t } = useI18n()
  const { auth, logout } = useAuth()
  const [login, setLogin] = useState(false)
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-4 border-b border-zinc-800 bg-zinc-900/80 px-4 py-2 backdrop-blur">
        <div className="text-lg font-bold tracking-tight">Link<span className="text-emerald-400">Cnv</span></div>
        <div className="text-sm text-zinc-400">{snap?.module.id} · {snap?.module.name}</div>
        <div className="ml-auto flex items-center gap-3">
          <button className="rounded px-1.5 py-0.5 text-xs text-zinc-400 hover:bg-zinc-800" onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')}>{lang === 'ko' ? 'EN' : '한국어'}</button>
          {snap?.auth_enabled && (
            auth.role === 'viewer'
              ? <button className="rounded-lg bg-zinc-800 px-2.5 py-1 text-xs" onClick={() => setLogin(true)}>{t('로그인')}</button>
              : <button className="rounded-lg bg-emerald-900/60 px-2.5 py-1 text-xs text-emerald-300" onClick={logout} title={t('로그아웃')}>{t(auth.role === 'admin' ? '관리자' : '운영자')} ✕</button>
          )}
          {snap && <StateBadge state={snap.state} />}
          <span className={`h-2.5 w-2.5 rounded-full ${connected ? 'bg-emerald-400' : 'bg-red-500 animate-pulse'}`} title={connected ? 'connected' : 'disconnected'} />
        </div>
      </header>
      <main className="flex-1 overflow-auto p-4">
        {!snap ? (
          <div className="flex h-full items-center justify-center text-zinc-500">컨트롤러 연결 중…</div>
        ) : (
          <Routes>
            <Route path="/" element={<Dashboard snap={snap} />} />
            <Route path="/sim" element={<Suspense fallback={<div className="text-zinc-500">3D…</div>}><Sim3D snap={snap} /></Suspense>} />
            <Route path="/manual" element={<Manual snap={snap} />} />
            <Route path="/profile" element={<ProfilePage snap={snap} />} />
            <Route path="/diag" element={<Diagnostics snap={snap} />} />
            <Route path="/line" element={<Line />} />
            <Route path="/alarms" element={<Alarms snap={snap} live={events} />} />
            <Route path="/ota" element={<Ota />} />
          </Routes>
        )}
      </main>
      <nav className="grid grid-cols-8 border-t border-zinc-800 bg-zinc-900">
        {nav.map(([to, label]) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) =>
            `py-3 text-center text-sm font-medium ${isActive ? 'text-emerald-400 border-t-2 border-emerald-400' : 'text-zinc-400'}`}>
            {t(label)}
            {to === '/alarms' && snap && snap.alarms.length > 0 && (
              <span className="ml-1 rounded-full bg-red-600 px-1.5 text-xs text-white">{snap.alarms.length}</span>
            )}
          </NavLink>
        ))}
      </nav>
      {login && <LoginDialog onClose={() => setLogin(false)} />}
    </div>
  )
}
