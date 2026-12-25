import { useEffect, useMemo, useRef, useState } from 'react'
import type { MetricsResp, Snapshot } from '../api'
import { api } from '../api'
import { Empty, PageHeader, Segmented } from '../components'
import { useT } from '../i18n'
import { Icon } from '../icons'

const RANGES = [5, 30, 120] // minutes

export default function Diagnostics({ snap }: { snap: Snapshot }) {
  const t = useT()
  const motors = snap.motors.map((m) => m.name)
  const [motor, setMotor] = useState(motors[0])
  const [minutes, setMinutes] = useState(30)
  const [resp, setResp] = useState<MetricsResp | null>(null)
  const [table, setTable] = useState(false)
  useEffect(() => { if (!motor && motors[0]) setMotor(motors[0]) }, [motors, motor])
  useEffect(() => {
    if (!motor) return
    const load = () => api.metrics(motor, minutes).then(setResp).catch(() => {})
    load(); const iv = setInterval(load, 2000); return () => clearInterval(iv)
  }, [motor, minutes])

  const diag = snap.diag?.[motor]
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader icon="diag" title={t('진단')} sub={t('모터 전류 트렌드')}
        actions={<>
          {motors.length > 1 && <Segmented value={motor} options={motors.map((m) => ({ v: m, label: m }))} onChange={setMotor} />}
          <Segmented size="sm" value={String(minutes)} options={RANGES.map((r) => ({ v: String(r), label: `${r}${t('분')}` }))} onChange={(v) => setMinutes(+v)} />
          <button className="btn btn-sm btn-ghost" onClick={() => setTable(!table)}><Icon name={table ? 'diag' : 'recipe'} size={15} />{table ? t('차트로 보기') : t('표로 보기')}</button>
        </>} />

      {diag && <Health diag={diag} min={60} />}

      {/* predictive summary tiles */}
      {diag && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile k={t('평소와 다른 정도')} v={diag.last_z.toFixed(1)} warn={diag.anomaly} />
          <Tile k={t('전류')} v={diag.last ? `${diag.last.current_a.toFixed(2)}A` : '–'} />
          <Tile k={t('평소 전류')} v={base(diag)} />
          <Tile k={t('샘플')} v={String(diag.samples)} />
        </div>
      )}

      {!resp || resp.data.length === 0 ? (
        <div className="card"><Empty icon="diag">{t('데이터 없음')}</Empty></div>
      ) : table ? (
        <DataTable resp={resp} />
      ) : (
        <>
          <TrendChart title={`${t('모터 전류 트렌드')} — ${motor}`} unit="A" color="#3987e5"
            data={resp.data} pick={(d) => d[1]} running={(d) => d[3] === 1}
            baseline={diag && Object.values(diag.baselines)[0]?.mean} />
          <TrendChart title={`${t('회전 속도')} — ${motor}`} unit="Hz" color="#199e70"
            data={resp.data} pick={(d) => d[2]} running={(d) => d[3] === 1} />
        </>
      )}
    </div>
  )
}

function base(diag: NonNullable<Snapshot['diag']>[string]) {
  const b = Object.values(diag.baselines)[0]
  return b ? `${b.mean.toFixed(2)}±${b.std.toFixed(2)}A` : '–'
}

function Health({ diag, min }: { diag: NonNullable<Snapshot['diag']>[string]; min: number }) {
  const t = useT()
  const n = Math.max(0, ...Object.values(diag.baselines).map((b) => b.n))
  const learning = n < min
  const [box, icon, title, desc] = diag.anomaly
    ? ['bg-amber-500/15 ring-amber-500/50 text-amber-200', 'alert', '모터 상태가 평소와 다릅니다', '베어링, 벨트 장력, 이물질을 점검하세요.'] as const
    : learning ? ['bg-zinc-800/60 ring-line text-zinc-200', 'update', '평소 상태를 배우는 중입니다', '조금 더 운전하면 이상을 미리 알려 드립니다.'] as const
      : ['bg-emerald-500/10 ring-emerald-500/40 text-emerald-200', 'check', '모터 상태가 정상입니다', '전류가 평소 범위 안에 있습니다.'] as const
  return (
    <div className={`flex items-center gap-4 rounded-2xl px-5 py-4 ring-1 ring-inset ${box}`}>
      <Icon name={icon} size={28} className="shrink-0" />
      <div><div className="text-xl font-bold">{t(title)}</div><div className="text-[15px] text-zinc-300">{t(desc)}{learning && !diag.anomaly ? ` (${n}/${min})` : ''}</div></div>
    </div>
  )
}

function Tile({ k, v, warn }: { k: string; v: string; warn?: boolean }) {
  return (
    <div className={`card !p-3 ${warn ? '!border-amber-500' : ''}`}>
      <div className="label">{k}{warn && <span className="ml-1 text-amber-400">⚠</span>}</div>
      <div className={`mt-1 text-xl font-semibold tabular-nums ${warn ? 'text-amber-400' : ''}`}>{v}</div>
    </div>
  )
}

/* Single-series time line chart: 2px line, recessive grid, crosshair + tooltip,
   running-state shading. Colors pre-validated on the dark surface. */
function TrendChart({ title, unit, color, data, pick, running, baseline }: {
  title: string; unit: string; color: string
  data: [number, number, number, number][]
  pick: (d: [number, number, number, number]) => number
  running: (d: [number, number, number, number]) => boolean
  baseline?: number | null
}) {
  const W = 720, H = 180, PAD = { l: 44, r: 12, t: 10, b: 22 }
  const [hover, setHover] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  const { pts, t0, t1, vmax, segs } = useMemo(() => {
    const t0 = data[0][0], t1 = data[data.length - 1][0] || t0 + 1
    const vals = data.map(pick)
    const vmax = Math.max(0.1, ...vals, baseline ?? 0) * 1.15
    const x = (ts: number) => PAD.l + ((ts - t0) / Math.max(1, t1 - t0)) * (W - PAD.l - PAD.r)
    const y = (v: number) => PAD.t + (1 - v / vmax) * (H - PAD.t - PAD.b)
    const pts = data.map((d) => [x(d[0]), y(pick(d)), d[0], pick(d)] as const)
    // running shading segments
    const segs: [number, number][] = []
    let start: number | null = null
    data.forEach((d, i) => {
      if (running(d) && start === null) start = x(d[0])
      if ((!running(d) || i === data.length - 1) && start !== null) { segs.push([start, x(d[0])]); start = null }
    })
    return { pts, t0, t1, vmax, segs }
  }, [data, pick, running, baseline])

  const onMove = (e: React.MouseEvent) => {
    const r = svgRef.current?.getBoundingClientRect()
    if (!r) return
    const px = ((e.clientX - r.left) / r.width) * W
    let best = 0, bd = Infinity
    pts.forEach((p, i) => { const d = Math.abs(p[0] - px); if (d < bd) { bd = d; best = i } })
    setHover(best)
  }
  const hv = hover !== null ? pts[hover] : null
  const yTicks = 3
  const fmtT = (ts: number) => new Date(ts * 1000).toLocaleTimeString('ko-KR', { hour12: false, hour: '2-digit', minute: '2-digit' })

  return (
    <div className="card">
      <div className="flex items-baseline justify-between">
        <span className="label">{title}</span>
        <span className="text-xs text-zinc-500">{fmtT(t0)} – {fmtT(t1)}</span>
      </div>
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="mt-2 w-full touch-none select-none"
        onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {/* running shading */}
        {segs.map(([a, b], i) => (
          <rect key={i} x={a} y={PAD.t} width={Math.max(1, b - a)} height={H - PAD.t - PAD.b} fill={color} opacity={0.06} />
        ))}
        {/* grid + y labels */}
        {Array.from({ length: yTicks + 1 }, (_, i) => {
          const v = (vmax / yTicks) * i
          const y = PAD.t + (1 - v / vmax) * (H - PAD.t - PAD.b)
          return (
            <g key={i}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y} y2={y} stroke="var(--color-zinc-700)" strokeWidth={i === yTicks ? 0 : 0.5} strokeDasharray="2 4" />
              <text x={PAD.l - 6} y={y + 3} textAnchor="end" fontSize={9} fill="var(--color-zinc-400)">{v.toFixed(v < 10 ? 1 : 0)}</text>
            </g>
          )
        })}
        <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} stroke="var(--color-zinc-600)" strokeWidth={1} />
        {/* baseline */}
        {baseline != null && baseline > 0 && (
          <line x1={PAD.l} x2={W - PAD.r} y1={PAD.t + (1 - baseline / vmax) * (H - PAD.t - PAD.b)}
            y2={PAD.t + (1 - baseline / vmax) * (H - PAD.t - PAD.b)} stroke="var(--color-zinc-400)" strokeWidth={1} strokeDasharray="6 4" />
        )}
        {/* series line */}
        <polyline points={pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')}
          fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
        {/* crosshair + tooltip */}
        {hv && (
          <g>
            <line x1={hv[0]} x2={hv[0]} y1={PAD.t} y2={H - PAD.b} stroke="var(--color-zinc-500)" strokeWidth={1} />
            <circle cx={hv[0]} cy={hv[1]} r={4} fill={color} stroke="var(--color-zinc-900)" strokeWidth={2} />
            <g transform={`translate(${Math.min(hv[0] + 8, W - 120)},${Math.max(hv[1] - 30, PAD.t)})`}>
              <rect width={112} height={30} rx={6} fill="var(--color-zinc-950)" stroke="var(--color-zinc-700)" />
              <text x={8} y={13} fontSize={9} fill="var(--color-zinc-400)">{fmtT(hv[2])}</text>
              <text x={8} y={25} fontSize={11} fontWeight={600} fill="var(--color-zinc-50)">{hv[3].toFixed(2)} {unit}</text>
            </g>
          </g>
        )}
        {/* x labels */}
        <text x={PAD.l} y={H - 6} fontSize={9} fill="var(--color-zinc-400)">{fmtT(t0)}</text>
        <text x={W - PAD.r} y={H - 6} textAnchor="end" fontSize={9} fill="var(--color-zinc-400)">{fmtT(t1)}</text>
      </svg>
    </div>
  )
}

function DataTable({ resp }: { resp: MetricsResp }) {
  const t = useT()
  const rows = resp.data.slice(-200).reverse()
  return (
    <div className="card max-h-[60vh] overflow-auto">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-zinc-900 text-zinc-400">
          <tr><th className="py-1.5 text-left">{t('시간')}</th><th className="text-right">{t('전류')} (A)</th><th className="text-right">Hz</th><th className="text-right">{t('운전')}</th></tr>
        </thead>
        <tbody className="divide-y divide-zinc-800 tabular-nums">
          {rows.map((d, i) => (
            <tr key={i}>
              <td className="py-1">{new Date(d[0] * 1000).toLocaleTimeString('ko-KR', { hour12: false })}</td>
              <td className="text-right">{d[1].toFixed(2)}</td>
              <td className="text-right">{d[2].toFixed(1)}</td>
              <td className="text-right">{d[3] ? '●' : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
