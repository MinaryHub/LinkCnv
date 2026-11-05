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
import { Guard, ROLE_LABEL, useAuth } from './auth'
import type { Perm } from './auth'
import { lazy, Suspense } from 'react'

const Sim3D = lazy(() => import('./pages/Sim3D'))

// [path, label, permission needed to see the tab]
const nav: [string, string, Perm][] = [
  ['/', '대시보드', 'view'],
  ['/sim', '3D 뷰', 'view'],
  ['/manual', '수동조작', 'view'],
  ['/profile', '프로파일', 'config'],
  ['/diag', '진단', 'view'],
  ['/line', '라인', 'view'],
  ['/alarms', '알람/이벤트', 'view'],
  ['/ota', '업데이트', 'ota'],
]

export default function App() {
  const { snap, connected, events } = useStatus()
  const { lang, setLang, t } = useI18n()
  const { auth, logout, can, login } = useAuth()
  const tabs = nav.filter(([, , p]) => can(p))
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-4 border-b border-zinc-800 bg-zinc-900/80 px-4 py-2 backdrop-blur">
        <div className="text-lg font-bold tracking-tight">Link<span className="text-emerald-400">Cnv</span></div>
        <div className="text-sm text-zinc-400">{snap?.module.id} · {snap?.module.name}</div>
        <div className="ml-auto flex items-center gap-3">
          <button className="rounded px-1.5 py-0.5 text-xs text-zinc-400 hover:bg-zinc-800" onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')}>{lang === 'ko' ? 'EN' : '한국어'}</button>
          {snap?.auth_enabled ? (
            auth.role === 'viewer'
              ? <button className="rounded-lg bg-zinc-800 px-2.5 py-1 text-xs" onClick={login}>🔒 {t('로그인')}</button>
              : <button className={`rounded-lg px-2.5 py-1 text-xs ${auth.role === 'developer' ? 'bg-violet-900/60 text-violet-200' : 'bg-emerald-900/60 text-emerald-300'}`} onClick={logout} title={t('로그아웃')}>
                  {auth.role === 'developer' ? '🛠' : '👷'} {t(ROLE_LABEL[auth.role] ?? auth.role)} ✕
                </button>
          ) : snap && (
            <span className="rounded-lg bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-500" title={t('프로파일 → 접근 권한에서 PIN 인증을 켤 수 있습니다')}>{t('인증 꺼짐')} · {t('개발자')}</span>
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
            <Route path="/profile" element={<Guard perm="config"><ProfilePage snap={snap} /></Guard>} />
            <Route path="/diag" element={<Diagnostics snap={snap} />} />
            <Route path="/line" element={<Line />} />
            <Route path="/alarms" element={<Alarms snap={snap} live={events} />} />
            <Route path="/ota" element={<Guard perm="ota"><Ota /></Guard>} />
          </Routes>
        )}
      </main>
      <nav className="grid border-t border-zinc-800 bg-zinc-900" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
        {tabs.map(([to, label]) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) =>
            `py-3 text-center text-sm font-medium ${isActive ? 'text-emerald-400 border-t-2 border-emerald-400' : 'text-zinc-400'}`}>
            {t(label)}
            {to === '/alarms' && snap && snap.alarms.length > 0 && (
              <span className="ml-1 rounded-full bg-red-600 px-1.5 text-xs text-white">{snap.alarms.length}</span>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
