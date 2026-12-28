/* Version management: every saved configuration (compare, name, go back, export) and every
   program version that ran on this device. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { ConfigChange, ConfigVersion, ConfigVersionDetail, Snapshot } from '../api'
import { api } from '../api'
import { useCan } from '../auth'
import { Empty, PageHeader, Segmented, useAction } from '../components'
import { changeLabel, changeValue } from '../configText'
import { confirmDialog } from '../dialog'
import { ROLE_LABEL } from '../auth'
import { useI18n } from '../i18n'
import { Icon } from '../icons'
import { saveFile } from '../native'
import { notify } from '../toast'
import { beginUpdate, endUpdate, updatingFor } from '../useStatus'

const SOURCE: Record<string, string> = { first: '처음 설정', edit: '상세 설정에서 변경', wizard: '쉬운 설정으로 만듦', '3d': '3D 화면에서 변경', restore: '이전 버전으로 되돌림', import: '파일에서 가져옴', file: '설정 파일이 직접 바뀜' }
const sourceText = (s: string, t: (k: string) => string) => { const [k, n] = s.split(':'); return `${t(SOURCE[k] ?? k)}${n ? ` (${t('버전')} ${n})` : ''}` }
const moving = (s: Snapshot) => s.state === 'running' || s.state === 'manual'

export default function Versions({ snap }: { snap: Snapshot }) {
  const { t } = useI18n()
  const [q, setQ] = useSearchParams()
  const tab = q.get('tab') === 'program' ? 'program' : 'config'
  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader icon="history" title={t('버전 관리')} sub={t(tab === 'config' ? '저장할 때마다 자동으로 기록됩니다. 언제든 예전 설정으로 돌아갈 수 있습니다.' : '프로그램을 업데이트하거나 예전 버전으로 바꿉니다.')}
        actions={<Segmented value={tab} onChange={(v) => setQ(v === 'program' ? { tab: v } : {})} options={[{ v: 'config', label: t('설정') }, { v: 'program', label: t('프로그램') }]} />} />
      {moving(snap) && (
        <div className="mb-4 flex items-center gap-2.5 rounded-xl bg-amber-500/10 px-4 py-3 text-[15px] text-amber-200 ring-1 ring-inset ring-amber-500/30">
          <Icon name="alert" size={18} className="shrink-0" />{t('지금은 보기만 할 수 있습니다. 버전을 바꾸려면 컨베이어를 정지하세요.')}
        </div>
      )}
      {tab === 'config' ? <ConfigVersions snap={snap} /> : <ProgramVersions snap={snap} />}
    </div>
  )
}

export function when(ts: number, lang: string) {
  const d = new Date(ts * 1000), now = new Date()
  const loc = lang === 'en' ? 'en-GB' : 'ko-KR'
  const time = d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit', hour12: false })
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000)
  const day = days === 0 ? (lang === 'en' ? 'Today' : '오늘') : days === 1 ? (lang === 'en' ? 'Yesterday' : '어제')
    : d.toLocaleDateString(loc, { year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric', month: 'long', day: 'numeric' })
  return `${day} ${time}`
}

/* ------------------------------------------------------------------ configuration */
function ConfigVersions({ snap }: { snap: Snapshot }) {
  const { lang, t } = useI18n()
  const { busy, run } = useAction()
  const [list, setList] = useState<ConfigVersion[] | null>(null)
  const [current, setCurrent] = useState<number | null>(null)
  const [sel, setSel] = useState<number | null>(null)
  const file = useRef<HTMLInputElement>(null)
  const load = useCallback(() => api.versions.list().then((r) => { setList(r.versions); setCurrent(r.current); setSel((s) => s ?? r.current ?? r.versions[0]?.id ?? null) }), [])
  useEffect(() => { load().catch(() => setList([])) }, [load])

  const done = async (r: { version: number; state: string }) => {
    await load(); setSel(r.version)
    if (r.state === 'fault') notify(t('적용했지만 장치에 연결되지 않습니다. 운전 화면의 안내를 확인하세요.'))
    else notify(t('적용했습니다'), 'ok')
  }
  const importFile = (f: File) => run(async () => {
    let d: any
    try { d = JSON.parse(await f.text()) } catch { throw new Error(t('설정 파일이 아닙니다.')) }
    if (await confirmDialog({ title: t('이 파일의 설정을 적용할까요?'), desc: `${f.name} — ${t('지금 설정은 버전 기록에 남아 있어 다시 돌아올 수 있습니다. PIN과 비밀번호는 바뀌지 않습니다.')}`, action: t('적용하기') })) await done(await api.versions.import(d))
  })

  if (!list) return <div className="card h-64 animate-pulse" />
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[340px_1fr]">
      <div className="card !p-2">
        <ul className="max-h-[calc(100vh-240px)] space-y-1 overflow-auto max-lg:max-h-72">
          {list.map((v) => (
            <li key={v.id}>
              <button aria-current={v.id === sel} onClick={() => setSel(v.id)} className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition ${v.id === sel ? 'bg-zinc-800' : 'hover:bg-zinc-800/50'}`}>
                <span className={`mt-0.5 grid h-8 min-w-8 place-items-center rounded-lg px-1 text-sm font-bold tabular-nums ${v.id === current ? 'bg-zinc-100 text-zinc-900' : 'bg-zinc-800 text-zinc-400'}`}>{v.id}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-[15px] font-medium text-zinc-100"><span className="truncate">{v.note || sourceText(v.source, t)}</span>{v.pinned && <Icon name="pin" size={13} className="shrink-0 text-zinc-400" />}</span>
                  <span className="block text-xs text-zinc-500">{when(v.ts, lang)}{v.changes > 0 && ` · ${v.changes}${t('곳 변경')}`}</span>
                </span>
                {v.id === current && <span className="mt-1.5 shrink-0 text-xs font-semibold text-zinc-300">{t('사용 중')}</span>}
              </button>
            </li>
          ))}
        </ul>
        <div className="mt-2 border-t border-zinc-800 p-1 pt-2">
          <input ref={file} type="file" accept=".json,application/json" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = '' }} />
          <button className="btn btn-sm btn-quiet w-full" disabled={busy || moving(snap)} onClick={() => file.current?.click()}><Icon name="upload" size={15} />{t('설정 파일 가져오기')}</button>
        </div>
      </div>
      {sel != null ? <Detail key={sel} id={sel} current={current} snap={snap} reload={load} done={done} /> : <div className="card"><Empty icon="history">{t('아직 기록이 없습니다')}</Empty></div>}
    </div>
  )
}

function Detail({ id, current, snap, reload, done }: { id: number; current: number | null; snap: Snapshot; reload: () => Promise<void>; done: (r: { version: number; state: string }) => Promise<void> }) {
  const { lang, t } = useI18n()
  const { busy, run } = useAction()
  const [v, setV] = useState<ConfigVersionDetail | null>(null)
  const [note, setNote] = useState('')
  const [view, setView] = useState<'diff' | 'now'>(id === current ? 'diff' : 'now')
  useEffect(() => { api.versions.get(id).then((x) => { setV(x); setNote(x.note) }).catch(() => {}) }, [id, current])
  if (!v) return <div className="card h-64 animate-pulse" />
  const isCurrent = v.id === current
  const label = (n: string, pinned: boolean) => run(async () => { await api.versions.label(v.id, n, pinned); setV({ ...v, note: n, pinned }); await reload() })
  const restore = async () => {
    const n = v.restore_diff.length
    if (await confirmDialog({ title: `${t('버전')} ${v.id}${t('(으)로 되돌릴까요?')}`, desc: `${n}${t('곳이 바뀌고 제어기가 다시 시작됩니다. 지금 설정도 기록에 남아 있어 다시 돌아올 수 있습니다. PIN과 비밀번호는 바뀌지 않습니다.')}`, action: t('되돌리기') })) run(async () => done(await api.versions.restore(v.id)))
  }
  const save = () => saveFile(`${v.data.module?.id ?? 'linkcnv'}-v${v.id}.json`, JSON.stringify(v.data, null, 2))
  return (
    <div className="card !p-5">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-2xl font-bold tracking-tight text-zinc-50">{t('버전')} {v.id}{isCurrent && <span className="ml-2 rounded-md bg-zinc-100 px-2 py-1 align-middle text-xs font-semibold text-zinc-900">{t('사용 중')}</span>}</h2>
          <div className="mt-1 text-sm text-zinc-400">{when(v.ts, lang)} · {sourceText(v.source, t)}{v.role ? ` · ${t(ROLE_LABEL[v.role] ?? v.role)}` : ''}</div>
        </div>
        <div className="flex gap-2">
          <button className="btn btn-sm btn-ghost" onClick={save}><Icon name="download" size={15} />{t('파일로 저장')}</button>
          {!isCurrent && <button className="btn btn-sm btn-primary" disabled={busy || moving(snap)} onClick={restore}><Icon name="history" size={15} />{t('이 설정으로 되돌리기')}</button>}
        </div>
      </div>

      <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); label(note, v.pinned) }}>
        <input className="input" maxLength={200} value={note} placeholder={t('이름이나 메모를 남겨 두세요 (예: 검수 완료)')} aria-label={t('메모')} onChange={(e) => setNote(e.target.value)} />
        {note !== v.note && <button className="btn btn-sm btn-ghost !min-h-10 shrink-0">{t('저장')}</button>}
        <button type="button" className={`btn btn-sm !min-h-10 shrink-0 ${v.pinned ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={v.pinned} title={t('고정하면 오래되어도 지워지지 않습니다')} onClick={() => label(note, !v.pinned)}><Icon name="pin" size={15} />{t(v.pinned ? '고정됨' : '고정')}</button>
      </form>

      <div className="mt-5">
        {!isCurrent && <Segmented size="sm" value={view} onChange={setView} options={[{ v: 'now', label: t('지금 설정과 다른 점') }, { v: 'diff', label: t('이 버전에서 바뀐 점') }]} />}
        {isCurrent && <h3 className="label">{t('이 버전에서 바뀐 점')}</h3>}
        <Changes list={view === 'now' ? v.restore_diff : v.diff}
          empty={view === 'now' ? t('지금 설정과 같습니다') : v.previous == null ? t('첫 번째 기록입니다') : t('바뀐 점이 없습니다')} />
      </div>
    </div>
  )
}

function Changes({ list, empty }: { list: ConfigChange[]; empty: string }) {
  const { lang, t } = useI18n()
  if (!list.length) return <div className="py-8 text-center text-sm text-zinc-500">{empty}</div>
  const groups = new Map<string, { c: ConfigChange; field: string }[]>()
  for (const c of list) { const { group, field } = changeLabel(c.path, lang); groups.set(group, [...(groups.get(group) ?? []), { c, field }]) }
  return (
    <div className="mt-2 divide-y divide-zinc-800">
      {[...groups].map(([g, rows]) => (
        <div key={g} className="grid gap-x-6 gap-y-1 py-3 sm:grid-cols-[180px_1fr]">
          <div className="font-semibold text-zinc-200">{g}</div>
          <ul className="space-y-1.5">
            {rows.map(({ c, field }) => (
              <li key={c.path} className="flex flex-wrap items-baseline gap-x-2.5 text-[15px]">
                {field && <span className="text-zinc-400">{field}</span>}
                {c.op !== 'add' && <span className={c.op === 'remove' ? 'text-zinc-400 line-through' : 'text-zinc-500 line-through'}>{changeValue(c.path, c.before, lang)}</span>}
                {c.op === 'change' && <Icon name="arrow" size={14} className="self-center text-zinc-500" />}
                {c.op !== 'remove' && <span className="font-medium text-zinc-50">{changeValue(c.path, c.after, lang)}</span>}
                {c.op !== 'change' && <span className="chip">{t(c.op === 'add' ? '추가' : '삭제')}</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}

/* ------------------------------------------------------------------ program */
type Hist = { ts: number; tag: string; image: string; result: string; action: string; notes: string }
const progress = (p = '') => (p.startsWith('pulling') ? '새 버전을 내려받는 중입니다.' : p.startsWith('health check failed') ? '문제가 있어 원래 버전으로 돌아가는 중입니다.' : p.startsWith('health') ? '잘 켜졌는지 확인하는 중입니다.' : '프로그램을 바꾸는 중입니다.')
const ACTION: Record<string, string> = { install: '설치', update: '업데이트', switch: '버전 바꾸기', rollback: '되돌리기' }

function ProgramVersions({ snap }: { snap: Snapshot }) {
  const { lang, t } = useI18n()
  const can = useCan()
  const { busy, run } = useAction()
  const [st, setSt] = useState<any>(null)
  const load = useCallback(() => api.ota.status().then((s) => { setSt(s); if (!s.busy && updatingFor() > 15_000) endUpdate() }).catch(() => {}), [])
  useEffect(() => { load(); const iv = setInterval(load, 3000); return () => clearInterval(iv) }, [load])
  if (!st) return <div className="card h-64 animate-pulse" />
  const on = st.available_updater
  const hist: Hist[] = st.history ?? []
  const update = st.available && st.available !== st.current ? st.available : null
  const locked = busy || st.busy || moving(snap) || !can('ota')
  const change = async (title: string, desc: string, action: string, fn: () => Promise<unknown>) => {
    if (!await confirmDialog({ title, desc, action })) return
    run(async () => { beginUpdate(); try { await fn() } catch (e) { endUpdate(); throw e } await load() })
  }
  const how = t('컨베이어가 잠시 멈추고 30초쯤 뒤 새 화면이 열립니다. 문제가 있으면 저절로 지금 버전으로 돌아옵니다. 설정은 그대로입니다.')
  const seen = new Set<string>()
  return (
    <div className="space-y-4">
      <div className="card !p-5">
        <div className="flex flex-wrap items-center gap-4">
          <div className="min-w-0 flex-1">
            <div className="text-sm text-zinc-400">{t('지금 쓰는 버전')}</div>
            <div className="text-4xl font-bold tracking-tight text-zinc-50">{snap.version ?? st.current}</div>
            <div className="mt-1 text-sm text-zinc-400">
              {!on ? t('이 장비에는 업데이트 서비스가 없습니다.') : st.busy ? <span className="text-sky-300">{t(progress(st.progress))}</span>
                : update ? t('새 버전이 있습니다.') : st.last_check ? `${t('최신 버전입니다.')} (${t('확인')}: ${when(st.last_check, lang)})` : t('아직 새 버전을 확인하지 않았습니다.')}
            </div>
          </div>
          {on && <button className="btn btn-ghost" disabled={busy || st.busy || !can('ota')} onClick={() => run(async () => { const r = await api.ota.check(); setSt(r); if (r.error) throw new Error(r.error); if (!r.manifest_url) throw new Error(t('업데이트 서버 주소가 설정되지 않았습니다.')) })}><Icon name="reset" size={17} />{t('새 버전 확인')}</button>}
        </div>
        {!on && <p className="mt-4 rounded-xl bg-zinc-800/50 p-4 text-sm leading-relaxed text-zinc-300">{st.desktop
          ? <>{t('새 버전은 내려받기 페이지에서 받아 설치하세요. 설정은 그대로 남습니다.')} <a className="font-semibold underline" href="https://github.com/MinaryHub/LinkCnv/releases/latest" target="_blank" rel="noreferrer">{t('내려받기 페이지')}</a></>
          : t('라즈베리파이에 install.sh 로 설치하면 여기서 업데이트하고 예전 버전으로 바꿀 수 있습니다. PC나 연습 환경에서는 쓰지 않습니다.')}</p>}
        {update && (
          <div className="mt-5 rounded-2xl bg-zinc-800/50 p-4 ring-1 ring-inset ring-line">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1 text-lg font-semibold">{t('새 버전')} {update}</div>
              <button className="btn btn-primary" disabled={locked} onClick={() => change(`${update} ${t('버전으로 업데이트할까요?')}`, how, t('업데이트'), api.ota.apply)}><Icon name="download" size={17} />{t('업데이트')}</button>
            </div>
            {st.notes && <div className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap border-t border-zinc-700/60 pt-3 text-sm leading-relaxed text-zinc-300">{st.notes}</div>}
          </div>
        )}
      </div>

      {hist.length > 0 && (
        <div className="card !p-5">
          <h2 className="card-t">{t('이 장비에서 쓴 버전')}</h2>
          <ul className="mt-2 divide-y divide-zinc-800">
            {hist.map((h, i) => {
              const first = h.result === 'ok' && !seen.has(h.tag)
              if (h.result === 'ok') seen.add(h.tag)
              const cur = !st.busy && h.tag === st.current_tag
              return (
                <li key={`${h.ts}-${i}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-zinc-100">{h.tag}{cur && first && <span className="chip ml-2">{t('사용 중')}</span>}{h.result !== 'ok' && <span className="ml-2 text-sm font-medium text-red-300">{t('실패 — 이전 버전으로 돌아옴')}</span>}</div>
                    <div className="text-sm text-zinc-500">{when(h.ts, lang)} · {t(ACTION[h.action] ?? h.action)}</div>
                  </div>
                  {first && !cur && <button className="btn btn-sm btn-ghost" disabled={locked} onClick={() => change(`${h.tag} ${t('버전으로 바꿀까요?')}`, how, t('바꾸기'), () => api.ota.switch(h.tag))}>{t('이 버전으로 바꾸기')}</button>}
                </li>
              )
            })}
          </ul>
        </div>
      )}
      <p className="px-1 text-sm text-zinc-500">{t('여러 대를 차례로 업데이트하려면')} <Link className="underline underline-offset-4" to="/line">{t('라인')}</Link> {t('화면을 쓰세요.')}</p>
    </div>
  )
}
