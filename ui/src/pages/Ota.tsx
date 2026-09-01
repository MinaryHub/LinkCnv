import { useEffect, useState } from 'react'
import { api } from '../api'
import { ErrorBar, useAction } from '../components'
import { useT } from '../i18n'

export default function Ota() {
  const t = useT()
  const [st, setSt] = useState<any>(null)
  const { busy, err, run } = useAction()
  const load = () => api.ota.status().then(setSt).catch(() => {})
  useEffect(() => { load(); const t = setInterval(load, 5000); return () => clearInterval(t) }, [])
  const avail = st?.available_updater
  const hasUpdate = st?.available && st.available !== st.current
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <section className="card">
        <span className="label">{t('소프트웨어 업데이트 (OTA)')}</span>
        <div className="mt-3 grid grid-cols-2 gap-3">
          <Info k={t('현재 버전')} v={st?.current ?? '-'} />
          <Info k={t('사용 가능 버전')} v={st?.available ?? '-'} hl={hasUpdate} />
          <Info k={t('채널')} v={st?.channel ?? '-'} />
          <Info k={t('마지막 확인')} v={st?.last_check ? new Date(st.last_check * 1000).toLocaleString('ko-KR') : '-'} />
        </div>
        {!avail && <div className="mt-3 rounded-lg bg-zinc-800 p-3 text-sm text-zinc-400">{st?.message ?? '업데이터 서비스에 연결할 수 없습니다.'}<br />Pi에서는 <code>linkcnv-updater</code> systemd 서비스가 실행되어야 합니다.</div>}
        {st?.progress && <div className="mt-3 text-sm text-emerald-300">{st.progress}</div>}
        <div className="mt-3"><ErrorBar err={err} /></div>
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn btn-ghost" disabled={busy || !avail} onClick={() => run(async () => setSt(await api.ota.check()))}>{t('업데이트 확인')}</button>
          <button className="btn btn-primary" disabled={busy || !avail || !hasUpdate || st?.busy} onClick={() => run(async () => { await api.ota.apply(); load() })}>{t('업데이트 적용')}</button>
          <button className="btn btn-warn" disabled={busy || !avail || !st?.previous} onClick={() => run(async () => { await api.ota.rollback(); load() })}>{t('이전 버전으로 롤백')}{st?.previous ? ` (${st.previous})` : ''}</button>
        </div>
        <p className="mt-4 text-xs text-zinc-500">업데이트는 새 이미지를 내려받은 뒤 컨트롤러를 재시작합니다(약 10~30초). 재시작 후 헬스체크에 실패하면 자동으로 이전 버전으로 되돌립니다. 설정과 로그는 유지됩니다.</p>
      </section>
    </div>
  )
}
function Info({ k, v, hl }: { k: string; v: string; hl?: boolean }) {
  return <div className="rounded-lg bg-zinc-800/60 p-3"><div className="label">{k}</div><div className={`mt-1 font-semibold ${hl ? 'text-emerald-400' : ''}`}>{v}</div></div>
}
