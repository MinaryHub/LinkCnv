import { lazy, Suspense, useState } from 'react'
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import type { Snapshot } from './api'
import { Guard, ROLE_LABEL, useAuth, useCan } from './auth'
import type { Perm } from './auth'
import { StateBadge } from './components'
import { alarmHelp, topAlarm, isBlocking } from './guide'
import { useI18n } from './i18n'
import { Icon, type IconName } from './icons'
import { QuickControls } from './OperatorPanel'
import Alarms from './pages/Alarms'
import Dashboard from './pages/Dashboard'
import Diagnostics from './pages/Diagnostics'
import Line from './pages/Line'
import Manual from './pages/Manual'
import Ota from './pages/Ota'
import ProfilePage from './pages/Profile'
import Wizard from './pages/Wizard'
import { Toaster } from './toast'
import { useStatus } from './useStatus'

// 3D view + editor pulls in three.js: load it only when the tab is opened
const Sim3D = lazy(() => import('./pages/Sim3D'))

// perm: permission needed to see the tab. Operating comes first, configuration below.
const NAV: { to: string; label: string; icon: IconName; perm: Perm; group: 'run' | 'setup' }[] = [
  { to: '/', label: '운전', icon: 'play', perm: 'view', group: 'run' },
  { to: '/manual', label: '수동조작', icon: 'manual', perm: 'manual', group: 'run' },
  { to: '/alarms', label: '알람/이벤트', icon: 'bell', perm: 'view', group: 'run' },
  { to: '/sim', label: '3D 뷰', icon: 'cube', perm: 'view', group: 'run' },
  { to: '/line', label: '라인', icon: 'line', perm: 'view', group: 'run' },
  { to: '/diag', label: '진단', icon: 'diag', perm: 'view', group: 'run' },
  { to: '/setup', label: '쉬운 설정', icon: 'check', perm: 'config', group: 'setup' },
  { to: '/profile', label: '상세 설정', icon: 'profile', perm: 'config', group: 'setup' },
  { to: '/ota', label: '업데이트', icon: 'update', perm: 'ota', group: 'setup' },
]
const MOBILE_TABS = 4

export default function App() {
  const { snap, connected, online, events } = useStatus()
  const { t } = useI18n()
  const can = useCan()
  const [more, setMore] = useState(false)
  const { pathname } = useLocation()
  // the line view only means something once modules are networked
  const nav = NAV.filter((n) => can(n.perm) && (n.to !== '/line' || can('config') || snap?.link?.mqtt))
  const stalled = !!snap && snap.loop_age_ms > 2000
  const alarmCount = snap?.alarms.length ?? 0

  return (
    <div className="flex h-full">
      {/* sidebar (md+) */}
      <aside className="hidden w-[76px] shrink-0 flex-col border-r border-zinc-800/80 bg-zinc-950 md:flex xl:w-56">
        <div className="flex h-14 items-center gap-2 px-4">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-600 text-sm font-black text-white">L</div>
          <span className="hidden text-lg font-bold tracking-tight xl:inline">Link<span className="text-emerald-400">Cnv</span></span>
        </div>
        <nav className="mt-2 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-2 pb-2 [&>*]:shrink-0">
          {nav.map((n, i) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} title={t(n.label)}
              className={({ isActive }) => `${n.group === 'setup' && nav[i - 1]?.group === 'run' ? 'mt-3 border-t border-zinc-800/80 ' : ''}group relative flex h-12 items-center gap-3 rounded-xl px-3 text-sm font-medium transition
                ${isActive ? 'bg-emerald-500/10 text-emerald-300' : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'}
                max-xl:flex-col max-xl:justify-center max-xl:gap-0.5 max-xl:h-14 max-xl:px-1 max-xl:text-[10px]`}>
              {({ isActive }) => (<>
                {isActive && <span className="absolute left-0 top-3 bottom-3 w-[3px] rounded-r bg-emerald-400" />}
                <Icon name={n.icon} size={20} />
                <span className="truncate">{t(n.label)}</span>
                {n.to === '/alarms' && alarmCount > 0 && (
                  <span className="ml-auto rounded-full bg-red-600 px-1.5 text-[11px] font-bold text-white max-xl:absolute max-xl:right-2 max-xl:top-1.5">{alarmCount}</span>
                )}
              </>)}
            </NavLink>
          ))}
        </nav>
        <div className="hidden px-4 pb-4 text-[11px] text-zinc-600 xl:block">{snap ? `${t('가동')} ${Math.floor(snap.uptime_s / 60)}${t('분')}` : ''}</div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar snap={snap} connected={connected && online} />
        {snap && (!online || stalled) && (
          <div className="flex items-center gap-3 bg-red-700 px-4 py-3 font-semibold text-white" role="alert">
            <Icon name="wifiOff" size={22} className="shrink-0" />
            <div>{t(online ? '제어기가 응답하지 않습니다.' : '컨트롤러와 연결이 끊겼습니다.')} <span className="font-normal">{t('화면의 값은 실제와 다를 수 있습니다. 급하면 설비의 비상정지 버튼을 누르세요.')}</span></div>
          </div>
        )}
        {snap && alarmCount > 0 && pathname !== '/' && pathname !== '/alarms' && <AlarmBanner snap={snap} />}
        <main className="flex-1 overflow-auto p-3 sm:p-4 lg:p-5">
          {!snap ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-zinc-500">
              <span className="h-8 w-8 animate-spin rounded-full border-2 border-zinc-700 border-t-emerald-500" />
              {t('컨트롤러 연결 중…')}
            </div>
          ) : (
            <fieldset disabled={!online} className="contents-fieldset">
            <Routes>
              <Route path="/" element={<Dashboard snap={snap} />} />
              <Route path="/sim" element={<Suspense fallback={<div className="text-zinc-500">3D…</div>}><Sim3D snap={snap} /></Suspense>} />
              <Route path="/manual" element={<Manual snap={snap} />} />
              <Route path="/profile" element={<Guard perm="config"><ProfilePage snap={snap} /></Guard>} />
              <Route path="/setup" element={<Guard perm="config"><Wizard snap={snap} /></Guard>} />
              <Route path="/diag" element={<Diagnostics snap={snap} />} />
              <Route path="/line" element={<Line />} />
              <Route path="/alarms" element={<Alarms snap={snap} live={events} />} />
              <Route path="/ota" element={<Guard perm="ota"><Ota /></Guard>} />
            </Routes>
            </fieldset>
          )}
        </main>
        {/* bottom tabs (mobile): the everyday ones, the rest behind "more" */}
        {more && (
          <div className="fixed inset-x-0 bottom-0 top-14 z-30 bg-black/60 md:hidden" onClick={() => setMore(false)}>
            <div className="absolute inset-x-0 bottom-[60px] grid grid-cols-3 gap-2 rounded-t-2xl border-t border-zinc-800 bg-zinc-950 p-3">
              {nav.slice(MOBILE_TABS).map((n) => (
                <Link key={n.to} to={n.to} className="flex flex-col items-center gap-1.5 rounded-xl bg-zinc-900 py-3 text-xs text-zinc-300"><Icon name={n.icon} size={22} />{t(n.label)}</Link>
              ))}
            </div>
          </div>
        )}
        <nav className="grid border-t border-zinc-800 bg-zinc-950 md:hidden" style={{ gridTemplateColumns: `repeat(${Math.min(nav.length, MOBILE_TABS) + (nav.length > MOBILE_TABS ? 1 : 0)}, minmax(0, 1fr))` }}>
          {nav.slice(0, MOBILE_TABS).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.to === '/'} onClick={() => setMore(false)}
              className={({ isActive }) => `relative flex h-[60px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${isActive ? 'text-emerald-400' : 'text-zinc-400'}`}>
              <Icon name={n.icon} size={22} />
              <span className="max-w-full truncate px-0.5">{t(n.label)}</span>
              {n.to === '/alarms' && alarmCount > 0 && <span className="absolute right-3 top-2 h-2.5 w-2.5 rounded-full bg-red-500" />}
            </NavLink>
          ))}
          {nav.length > MOBILE_TABS && (
            <button className="flex h-[60px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-zinc-400" aria-expanded={more} onClick={() => setMore(!more)}>
              <Icon name="recipe" size={22} />{t('더보기')}
            </button>
          )}
        </nav>
      </div>
      <Toaster />
    </div>
  )
}

function TopBar({ snap, connected }: { snap: Snapshot | null; connected: boolean }) {
  const { lang, setLang, t } = useI18n()
  const { auth, logout, login } = useAuth()
  const go = useNavigate()
  const { pathname } = useLocation()
  const alarms = snap?.alarms.length ?? 0
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-zinc-800/80 bg-zinc-950/80 px-3 backdrop-blur sm:px-4">
      <div className="text-base font-bold tracking-tight md:hidden">Link<span className="text-emerald-400">Cnv</span></div>
      {snap && (
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="hidden rounded-md bg-zinc-800 px-2 py-0.5 font-mono text-xs text-zinc-300 sm:inline">{snap.module.id}</span>
          <span className="hidden truncate text-sm text-zinc-300 lg:inline">{snap.module.name}</span>
          <StateBadge state={snap.state} />
        </div>
      )}
      <div className="ml-auto flex items-center gap-1.5">
        {snap && pathname !== '/' && <QuickControls snap={snap} />}
        <span className={`hidden items-center gap-1.5 rounded-lg px-2 py-1 text-xs sm:flex ${connected ? 'text-emerald-400' : 'text-red-400'}`}
          title={connected ? 'WebSocket connected' : 'disconnected'}>
          <Icon name={connected ? 'wifi' : 'wifiOff'} size={15} />{connected ? 'LIVE' : 'OFFLINE'}
        </span>
        <button className={`relative grid h-9 w-9 place-items-center rounded-lg ${alarms ? 'text-red-400 hover:bg-red-500/10' : 'text-zinc-400 hover:bg-zinc-800'}`}
          onClick={() => go('/alarms')} title={t('알람/이벤트')}>
          <Icon name="bell" size={18} />
          {alarms > 0 && <span className="absolute right-0.5 top-0.5 min-w-4 rounded-full bg-red-600 px-1 text-[10px] font-bold leading-4 text-white">{alarms}</span>}
        </button>
        <button className="hidden h-9 items-center gap-1 rounded-lg sm:flex px-2 text-xs font-medium text-zinc-400 hover:bg-zinc-800" onClick={() => setLang(lang === 'ko' ? 'en' : 'ko')}>
          <Icon name="globe" size={15} />{lang === 'ko' ? 'EN' : '한국어'}
        </button>
        {snap?.auth_enabled ? (
          auth.role === 'viewer'
            ? <button className="btn btn-sm btn-ghost" onClick={login}><Icon name="user" size={15} />{t('로그인')}</button>
            : <button className={`btn btn-sm ${auth.role === 'developer' ? 'bg-violet-900/50 text-violet-200' : 'bg-emerald-900/50 text-emerald-300'}`} onClick={logout} title={t('로그아웃')}>
                <Icon name="user" size={15} />{auth.role === 'developer' ? '🛠' : '👷'} {t(ROLE_LABEL[auth.role] ?? auth.role)} ✕
              </button>
        ) : snap && (
          <span className="hidden rounded-lg bg-zinc-800 px-2 py-1 text-[11px] text-zinc-500 sm:inline" title={t('프로파일 → 접근 권한에서 PIN 인증을 켤 수 있습니다')}>{t('인증 꺼짐')} · {t('개발자')}</span>
        )}
      </div>
    </header>
  )
}

/** Shown on pages other than the operating page: what is wrong + the way to the instructions. */
function AlarmBanner({ snap }: { snap: Snapshot }) {
  const { t, lang } = useI18n()
  const top = topAlarm(snap)!
  const critical = isBlocking(top)
  return (
    <Link to={critical ? '/' : '/alarms'} className={`flex items-center gap-3 border-b px-4 py-2.5 text-sm ${critical ? 'border-red-900 bg-red-950/70 text-red-200' : 'border-amber-900 bg-amber-950/60 text-amber-200'}`}>
      <Icon name="alert" size={18} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate font-semibold">{alarmHelp(top, lang).title}{snap.alarms.length > 1 && <span className="ml-2 font-normal opacity-75">+{snap.alarms.length - 1}</span>}</span>
      <span className="shrink-0 underline underline-offset-4">{t('해결 방법 보기')}</span>
    </Link>
  )
}
