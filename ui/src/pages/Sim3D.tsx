/* 3D simulator / digital twin page. Lazy-loaded (three.js) so the touch-panel
   dashboard stays light. Click the belt to drop a virtual item; click an item to remove it. */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Profile, Snapshot } from '../api'
import { api } from '../api'
import { Perm, useCan } from '../auth'
import { ErrorBar, StateBadge, useAction } from '../components'
import { useT } from '../i18n'
import { ConveyorScene } from '../three/ConveyorScene'
import type { Sel } from './Editor3D'
import { applyDrag, defaultSensorDriver, draftSnap, EditPanel, pickToSel, selToPick } from './Editor3D'
import { addSensorOfRole, usePresets } from './setup'

type Tool = 'place' | 'remove' | 'view'
const SIZE_LABEL: Record<string, string> = { small: '소형 박스', medium: '중형 박스', large: '대형 박스', tote: '토트(상자)', pallet: '팔레트', custom: '직접 입력' }
const FALLBACK_SIZES = {
  small: { len_mm: 150, width_mm: 200, height_mm: 120, weight_kg: 2, color: '#f59e0b' },
  medium: { len_mm: 250, width_mm: 300, height_mm: 200, weight_kg: 6, color: '#d97706' },
}

export default function Sim3D({ snap }: { snap: Snapshot }) {
  const t = useT()
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<ConveyorScene | null>(null)
  const { busy, err, run } = useAction()
  const can = useCan()
  const canSim = can('sim')
  const canEdit = can('config')
  const [tool, setTool] = useState<Tool>(canSim ? 'place' : 'view')
  // ---- 3D configuration (developer)
  const presets = usePresets()
  const [mode, setMode] = useState<'run' | 'edit'>('run')
  const [draft, setDraft] = useState<Profile | null>(null)
  const [base, setBase] = useState('')
  const [sel, setSel] = useState<Sel>(null)
  const [armed, setArmed] = useState<string | null>(null)
  const editing = mode === 'edit' && !!draft && canEdit
  const dirty = !!draft && JSON.stringify(draft) !== base
  const up = (fn: (d: Profile) => void) => setDraft((prev) => { if (!prev) return prev; const d = structuredClone(prev); fn(d); return d })
  const loadDraft = () => api.profile().then((d) => { setDraft(d); setBase(JSON.stringify(d)) })
  const enterEdit = () => { setMode('edit'); loadDraft(); setTool('view') }
  const leaveEdit = () => {
    if (dirty && !window.confirm(t('저장하지 않은 변경이 있습니다. 편집을 종료할까요?'))) return
    setMode('run'); setDraft(null); setSel(null); setArmed(null)
  }
  const sceneSnap = useMemo(() => (editing ? draftSnap(snap, draft!) : snap), [editing, snap, draft])
  const [size, setSize] = useState('medium')
  const [custom, setCustom] = useState({ len_mm: 300, width_mm: 300, height_mm: 200, weight_kg: 5, color: '#10b981' })
  const [itemId, setItemId] = useState('')
  const [feedMs, setFeedMs] = useState(3000)
  const [feedSize, setFeedSize] = useState('random')
  const sim = snap.sim
  const sizes = sim?.sizes ?? FALLBACK_SIZES
  const dims = size === 'custom' ? custom : (sizes as any)[size] ?? custom

  const itemArgs = () => (size === 'custom'
    ? { length_mm: custom.len_mm, width_mm: custom.width_mm, height_mm: custom.height_mm, weight_kg: custom.weight_kg, color: custom.color }
    : { size })
  const placeBody = (pos: number) => ({ op: 'place', pos_mm: pos, id: itemId.trim() || undefined, ...itemArgs() })

  // scene lifecycle
  useEffect(() => {
    if (!host.current) return
    let s: ConveyorScene | null = null
    try { s = new ConveyorScene(host.current) } catch (e) { console.error(e); return }
    scene.current = s
    ;(window as any).__linkcnv3d = s   // handle for UI tests / debugging
    return () => { s?.dispose(); scene.current = null }
  }, [])
  // feed status (or the draft layout while editing) in
  useEffect(() => { scene.current?.update(sceneSnap) }, [sceneSnap])
  useEffect(() => { scene.current?.setEditMode(editing) }, [editing])
  useEffect(() => { scene.current?.setSelected(editing ? selToPick(sel, draft) : null) }, [editing, sel, draft])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { setArmed(null); setSel(null) } }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [])
  // ghost + pick handler follow the current tool/size
  useEffect(() => {
    const s = scene.current
    if (!s) return
    s.ghost = tool === 'place' && sim && canSim ? { len: dims.len_mm, width: dims.width_mm, height: dims.height_mm } : null
    s.armed = editing && !!armed
    s.onSelect = (p) => setSel(pickToSel(p, draft))
    s.onDrag = (p, mm, done) => {
      if (!done) return
      up((d) => applyDrag(d, p, mm))
      if (p.kind === 'sensor') setSel(pickToSel(p, draft))
      else setSel({ kind: 'module', index: 0 })
    }
    s.onPlace = (posMm) => {
      if (!armed || !draft) return
      const role = armed
      up((d) => { addSensorOfRole(d, presets?.sensor_roles.find((r) => r.id === role), role, defaultSensorDriver(d), posMm) })
      setSel({ kind: 'sensor', index: (draft.sensors ?? []).length })
      setArmed(null)
    }
    s.onPick = (e) => {
      if (!sim || !canSim) return
      if (e.kind === 'item' && tool === 'remove') {
        run(() => api.sim({ op: 'remove', id: e.id }))
      } else if (e.kind === 'belt' && tool === 'place') {
        run(() => api.sim(placeBody(e.posMm)))
        setItemId('')
      }
    }
  })
  const s = snap.state
  const load = (sim?.items ?? []).reduce((a, x) => a + x.weight_kg, 0)
  const m = snap.motors[0]

  return (
    <div className={`mx-auto grid h-full max-w-7xl gap-4 ${editing ? 'lg:grid-cols-[1fr_440px]' : 'lg:grid-cols-[1fr_340px]'}`}>
      {/* viewport */}
      <section className={`card relative flex min-h-[420px] flex-col !p-0 overflow-hidden ${editing ? '!border-violet-700' : ''}`}>
        <div ref={host} className="relative min-h-[420px] flex-1" />
        <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2">
          <StateBadge state={s} />
          <span className="rounded bg-black/50 px-2 py-0.5 text-xs text-zinc-300">{snap.module.id} · {snap.module.type} · {snap.module.length_mm}mm</span>
        </div>
        <div className="pointer-events-none absolute bottom-3 left-3 rounded bg-black/50 px-2 py-1 text-xs text-zinc-300">
          {editing ? t('클릭: 선택 · 센서 드래그: 설치 위치 · ▶ 핸들 드래그: 길이/폭 · 빈 곳 드래그: 회전') : sim && canSim ? (tool === 'place' ? t('벨트를 클릭하면 물품을 올립니다 (빨간 미리보기 = 자리 없음)') : tool === 'remove' ? t('제거할 물품을 클릭하세요') : t('드래그: 회전 · 휠: 확대 · 우클릭 드래그: 이동'))
            : sim ? t('드래그: 회전 · 휠: 확대 · 우클릭 드래그: 이동')
            : t('실기 모드: 센서·모터 상태만 표시합니다 (가상 물품은 sim 드라이버에서만)')}
        </div>
        <div className="absolute right-3 top-3 flex gap-1">
          {canEdit && (
            <button onClick={editing ? leaveEdit : enterEdit}
              className={`mr-2 rounded-lg px-3 py-1.5 text-sm font-semibold ${editing ? 'bg-violet-600 text-white' : 'bg-black/50 text-violet-300 hover:bg-violet-900/60'}`}>
              {editing ? `✓ ${t('편집 종료')}` : `🛠 ${t('설정 편집')}`}
            </button>
          )}
          {!editing && canSim && (['place', 'remove', 'view'] as Tool[]).map((k) => (
            <button key={k} disabled={(!sim || !canSim) && k !== 'view'} onClick={() => setTool(k)}
              className={`rounded-lg px-3 py-1.5 text-sm ${tool === k ? 'bg-emerald-600 text-white' : 'bg-black/50 text-zinc-300 hover:bg-zinc-800'} disabled:opacity-30`}>
              {t({ place: '올리기', remove: '제거', view: '보기' }[k])}
            </button>
          ))}
          <button className="rounded-lg bg-black/50 px-3 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800" onClick={() => scene.current?.resetView()}>⟲</button>
        </div>
      </section>

      {/* control panel */}
      {editing ? (
        <aside className="overflow-auto">
          <EditPanel draft={draft!} up={up} dirty={dirty} locked={snap.state === 'running' || snap.state === 'manual'} busy={busy} err={err}
            onSave={() => run(async () => { await api.saveProfile(draft!); await loadDraft() })}
            onRevert={() => { setDraft(JSON.parse(base)); setSel(null) }}
            sel={sel} setSel={setSel} armed={armed} setArmed={setArmed} snap={snap} presets={presets} />
        </aside>
      ) : (
      <aside className="flex flex-col gap-4 overflow-auto">
        <section className="card space-y-3">
          <span className="label">{t('운전')}</span>
          <ErrorBar err={err} />
          <Perm perm="run" className="grid grid-cols-2 gap-2">
            <button className="btn btn-primary" disabled={busy || s !== 'idle'} onClick={() => run(() => api.control('start'))}>▶ {t('운전')}</button>
            <button className="btn btn-ghost" disabled={busy || s !== 'running'} onClick={() => run(() => api.control('stop'))}>■ {t('정지')}</button>
            <button className="btn btn-warn" disabled={busy || !['jam', 'fault', 'estop', 'init'].includes(s)} onClick={() => run(() => api.control('reset'))}>↺ {t('리셋')}</button>
            <button className="btn btn-ghost" disabled={busy || s !== 'running'} onClick={() => run(() => api.control('release'))}>⤴ {t('방출')}</button>
          </Perm>
          <div className="grid grid-cols-4 gap-2 text-center text-sm">
            <Stat k={t('입고')} v={snap.counts.in} />
            <Stat k={t('출고')} v={snap.counts.out} />
            <Stat k={t('벨트 위')} v={sim?.items.length ?? '-'} />
            <Stat k={t('잼')} v={snap.counts.jams} warn={snap.counts.jams > 0} />
          </div>
          {m && (
            <div className="text-xs text-zinc-400">
              {m.name}: {m.running ? `${m.direction === 'rev' ? 'REV' : 'FWD'} ${m.speed_pct.toFixed(0)}%` : 'STOP'} · {m.current_a.toFixed(2)}A{m.raw?.ao_signal != null && <> · AO {Number(m.raw.ao_signal).toFixed(2)}{m.raw.ao_unit}</>}
              {sim && <> · {t('적재')} {load.toFixed(1)}kg · {((sim.mm_per_s * (m.running ? m.speed_pct : 0)) / 100 * 0.06).toFixed(1)} m/min</>}
            </div>
          )}
        </section>

        {sim && canSim ? (
          <>
            <section className="card space-y-3">
              <span className="label">{t('가상 물품')}</span>
              <div className="flex flex-wrap gap-1.5">
                {[...Object.keys(sizes), 'custom'].map((k) => (
                  <button key={k} onClick={() => { setSize(k); setTool('place') }}
                    className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm ${size === k ? 'bg-emerald-600 text-white' : 'bg-zinc-800 text-zinc-300'}`}>
                    <span className="h-3 w-3 rounded-sm" style={{ background: k === 'custom' ? custom.color : (sizes as any)[k].color }} />
                    {t(SIZE_LABEL[k] ?? k)}
                  </button>
                ))}
              </div>
              {size === 'custom' ? (
                <div className="grid grid-cols-3 gap-2">
                  {([['len_mm', '길이'], ['width_mm', '폭'], ['height_mm', '높이'], ['weight_kg', '무게kg']] as const).map(([k, l]) => (
                    <label key={k} className="text-xs text-zinc-400">{t(l)}
                      <input className="input mt-0.5" type="number" value={custom[k]} onChange={(e) => setCustom({ ...custom, [k]: +e.target.value })} />
                    </label>
                  ))}
                  <label className="text-xs text-zinc-400">{t('색')}
                    <input className="mt-0.5 h-9 w-full rounded-lg bg-zinc-800" type="color" value={custom.color} onChange={(e) => setCustom({ ...custom, color: e.target.value })} />
                  </label>
                </div>
              ) : (
                <div className="text-xs text-zinc-500">{dims.len_mm}×{dims.width_mm}×{dims.height_mm}mm · {dims.weight_kg}kg</div>
              )}
              <input className="input" placeholder={t('물품 ID (비우면 자동, 캐리어 ID로 전달)')} value={itemId} onChange={(e) => setItemId(e.target.value)} />
              <div className="grid grid-cols-2 gap-2">
                <button className="btn btn-ghost !py-2 !text-sm" disabled={busy} onClick={() => run(() => api.sim({ op: 'inject', id: itemId.trim() || undefined, ...itemArgs() }).then(() => setItemId('')))}>⇥ {t('입구에 투입')}</button>
                <button className="btn btn-ghost !py-2 !text-sm" disabled={busy || !sim.items.length} onClick={() => run(() => api.sim({ op: 'clear' }))}>🗑 {t('모두 제거')}</button>
              </div>
            </section>

            <section className="card space-y-2">
              <span className="label">{t('자동 투입')}</span>
              <div className="flex items-center gap-2">
                <input className="input !w-24" type="number" min={300} step={100} value={feedMs} onChange={(e) => setFeedMs(+e.target.value)} />
                <span className="text-xs text-zinc-500">ms</span>
                <select className="input" value={feedSize} onChange={(e) => setFeedSize(e.target.value)}>
                  <option value="random">{t('무작위')}</option>
                  {Object.keys(sizes).map((k) => <option key={k} value={k}>{t(SIZE_LABEL[k] ?? k)}</option>)}
                </select>
              </div>
              {sim.auto_feed_ms > 0 ? (
                <button className="btn btn-warn w-full !py-2 !text-sm" onClick={() => run(() => api.sim({ op: 'auto_feed', interval_ms: 0 }))}>■ {t('자동 투입 중지')} ({sim.auto_feed_ms}ms)</button>
              ) : (
                <button className="btn btn-primary w-full !py-2 !text-sm" onClick={() => run(() => api.sim({ op: 'auto_feed', interval_ms: feedMs, size: feedSize }))}>▶ {t('자동 투입 시작')}</button>
              )}
            </section>

            <section className="card space-y-2">
              <span className="label">{t('이상 상황 시뮬레이션')}</span>
              <div className="grid grid-cols-2 gap-2">
                <button className="btn btn-ghost !py-2 !text-sm" onClick={() => run(() => api.sim({ op: 'fault', code: 21 }))}>{t('모터 고장')}</button>
                {snap.state === 'estop'
                  ? <button className="btn btn-ghost !py-2 !text-sm" onClick={() => run(() => api.sim({ op: 'estop', pressed: false }))}>{t('E-Stop 해제')}</button>
                  : <button className="btn btn-danger !py-2 !text-sm" onClick={() => run(() => api.sim({ op: 'estop', pressed: true }))}>{t('E-Stop 누름')}</button>}
              </div>
            </section>

            {sim.items.length > 0 && (
              <section className="card">
                <span className="label">{t('벨트 위 물품')}</span>
                <ul className="mt-2 max-h-56 divide-y divide-zinc-800 overflow-auto text-sm">
                  {[...sim.items].sort((a, b) => b.pos_mm - a.pos_mm).map((it) => (
                    <li key={it.id} className="flex items-center gap-2 py-1.5">
                      <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: it.color }} />
                      <span className="truncate">{it.id}</span>
                      <span className="ml-auto tabular-nums text-xs text-zinc-500">{Math.round(it.pos_mm)}mm</span>
                      <button className="rounded px-1.5 text-zinc-500 hover:bg-red-900/50 hover:text-red-300" onClick={() => run(() => api.sim({ op: 'remove', id: it.id }))}>✕</button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        ) : sim ? null : (
          <section className="card text-sm text-zinc-400">{t('현재 프로파일에 sim 드라이버가 없습니다. 프로파일 → 템플릿에서 *_sim.yaml 을 불러오면 가상 물품 시뮬레이션을 할 수 있습니다.')}</section>
        )}

        <section className="card">
          <span className="label">{t('센서')}</span>
          <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
            {snap.sensors.map((x) => (
              <li key={x.name} className="flex items-center gap-2">
                <span className={`h-2.5 w-2.5 rounded-full ${x.value ? (x.role === 'estop' || x.role === 'overload' ? 'bg-red-500' : 'bg-emerald-400') : 'bg-zinc-700'}`} />
                <span className="truncate">{x.name}</span>
                {x.position_mm != null && <span className="ml-auto text-[10px] text-zinc-500">{x.position_mm}mm</span>}
              </li>
            ))}
          </ul>
        </section>
      </aside>
      )}
    </div>
  )
}

function Stat({ k, v, warn }: { k: string; v: string | number; warn?: boolean }) {
  return (
    <div className="rounded-lg bg-zinc-800/60 px-1 py-1">
      <div className="text-[10px] uppercase tracking-wider text-zinc-500">{k}</div>
      <div className={`text-base font-semibold tabular-nums ${warn ? 'text-amber-400' : ''}`}>{v}</div>
    </div>
  )
}
