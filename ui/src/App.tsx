import { NavLink, Route, Routes } from 'react-router-dom'
import { useStatus } from './useStatus'
import Dashboard from './pages/Dashboard'
import Manual from './pages/Manual'
import ProfilePage from './pages/Profile'
import Alarms from './pages/Alarms'
import Ota from './pages/Ota'
import { StateBadge } from './components'

const nav = [
  ['/', '대시보드'],
  ['/manual', '수동조작'],
  ['/profile', '프로파일'],
  ['/alarms', '알람/이벤트'],
  ['/ota', '업데이트'],
] as const

export default function App() {
  const { snap, connected, events } = useStatus()
  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-4 border-b border-zinc-800 bg-zinc-900/80 px-4 py-2 backdrop-blur">
        <div className="text-lg font-bold tracking-tight">Link<span className="text-emerald-400">Cnv</span></div>
        <div className="text-sm text-zinc-400">{snap?.module.id} · {snap?.module.name}</div>
        <div className="ml-auto flex items-center gap-3">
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
            <Route path="/manual" element={<Manual snap={snap} />} />
            <Route path="/profile" element={<ProfilePage snap={snap} />} />
            <Route path="/alarms" element={<Alarms snap={snap} live={events} />} />
            <Route path="/ota" element={<Ota />} />
          </Routes>
        )}
      </main>
      <nav className="grid grid-cols-5 border-t border-zinc-800 bg-zinc-900">
        {nav.map(([to, label]) => (
          <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) =>
            `py-3 text-center text-sm font-medium ${isActive ? 'text-emerald-400 border-t-2 border-emerald-400' : 'text-zinc-400'}`}>
            {label}
            {to === '/alarms' && snap && snap.alarms.length > 0 && (
              <span className="ml-1 rounded-full bg-red-600 px-1.5 text-xs text-white">{snap.alarms.length}</span>
            )}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
