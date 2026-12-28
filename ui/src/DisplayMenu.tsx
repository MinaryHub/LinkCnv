import { useEffect, useRef, useState } from 'react'
import { useAuth } from './auth'
import { Segmented } from './components'
import { useI18n } from './i18n'
import { Icon } from './icons'
import { native } from './native'
import { setUi, useUi, type Theme } from './ui'

/** Everything about *this screen* in one place: theme, text size, language, full screen, account. */
export function DisplayMenu({ authEnabled }: { authEnabled: boolean }) {
  const { lang, setLang, t } = useI18n()
  const { auth, logout, login } = useAuth()
  const ui = useUi()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', out); window.addEventListener('keydown', esc)
    return () => { window.removeEventListener('pointerdown', out); window.removeEventListener('keydown', esc) }
  }, [open])
  const row = (label: string, child: React.ReactNode) => <div className="flex min-h-12 items-center justify-between gap-4"><span className="shrink-0 text-sm text-zinc-300">{label}</span>{child}</div>
  return (
    <div ref={box} className="relative">
      <button className="grid h-10 w-10 place-items-center rounded-lg text-zinc-300 hover:bg-zinc-800" aria-label={t('화면 설정')} title={t('화면 설정')} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="display" size={19} /></button>
      {open && (
        <div className="pop absolute right-0 top-12 z-40 w-[min(340px,calc(100vw-24px))] rounded-2xl border border-zinc-800 bg-zinc-900 p-4 shadow-2xl">
          {row(t('밝기'), <Segmented size="sm" value={ui.theme} onChange={(v) => setUi({ theme: v as Theme })} options={[{ v: 'dark', label: t('어둡게') }, { v: 'light', label: t('밝게') }, { v: 'auto', label: t('자동') }]} />)}
          {row(t('글자 크기'), <Segmented size="sm" value={String(ui.scale)} onChange={(v) => setUi({ scale: +v })} options={[{ v: '100', label: t('보통') }, { v: '112', label: t('크게') }, { v: '125', label: t('아주 크게') }]} />)}
          {row(t('언어'), <Segmented size="sm" value={lang} onChange={(v) => setLang(v)} options={[{ v: 'ko', label: '한국어' }, { v: 'en', label: 'English' }]} />)}
          {document.fullscreenEnabled && row(t('전체 화면'), <button className="btn btn-sm btn-ghost" onClick={() => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); setOpen(false) }}><Icon name="expand" size={15} />{t(document.fullscreenElement ? '끄기' : '켜기')}</button>)}
          {native && row(t('연결된 장비'), <button className="btn btn-sm btn-ghost" onClick={() => native?.chooseDevice()}>{t('다른 장비 연결')}</button>)}
          <div className="mt-2 border-t border-zinc-800 pt-3 text-sm text-zinc-400">
            {!authEnabled ? t('로그인이 꺼져 있어 누구나 모든 기능을 쓸 수 있습니다. 상세 설정의 접근 권한에서 켤 수 있습니다.')
              : auth.role === 'viewer' ? <button className="btn btn-primary w-full" onClick={() => { setOpen(false); login() }}>{t('로그인')}</button>
              : <button className="btn btn-ghost w-full" onClick={() => { setOpen(false); logout() }}>{t('로그아웃')}</button>}
          </div>
        </div>
      )}
    </div>
  )
}
