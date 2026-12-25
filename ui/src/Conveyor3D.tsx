/* 3D conveyor view built from CSS 3D transforms (no WebGL / extra deps, light
   enough for a Raspberry Pi kiosk). World axes: x = conveying direction
   (entry → exit), y = across the belt (toward the viewer), z = up.
   Drag to orbit; hover any part for its parameters. */
import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import type { Snapshot } from './api'
import { useI18n } from './i18n'
import { TipBody, useHelp, useTip, useTipApi } from './tooltip'

type View = { pitch: number; yaw: number }
const PRESETS: Record<string, View> = { iso: { pitch: 58, yaw: -24 }, top: { pitch: 0, yaw: 0 }, side: { pitch: 82, yaw: 0 } }

export default function Conveyor3D({ snap, className = "h-[280px] sm:h-[340px]" }: { snap: Snapshot; className?: string }) {
  const { t } = useI18n()
  const help = useHelp()
  const tip = useTip()
  const tipApi = useTipApi()
  const box = useRef<HTMLDivElement>(null)
  const [cw, setCw] = useState(640)
  const [view, setView] = useState<View>(PRESETS.iso)
  const drag = useRef<{ x: number; y: number; v: View } | null>(null)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setCw(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // ---- live data
  const lenMm = snap.sim?.length_mm ?? snap.module.length_mm
  const widMm = snap.module.width_mm ?? 500
  const motor = snap.motors[0]
  const running = snap.motors.some((m) => m.running)
  const rev = (motor?.direction ?? snap.recipe_cfg.direction) === 'rev'
  const stopper = snap.outputs.find((o) => o.kind === 'stopper')
  const speed = Number(snap.recipe_cfg.speed_pct ?? 0)
  const curSpeed = motor?.running ? motor.speed_pct : speed
  const zone = snap.zone ?? 'normal'
  // point sensors along the belt (older backends send no pos_mm: entry/exit only)
  const points = snap.sensors.flatMap((s) => {
    const pos = s.pos_mm ?? (s.role === 'entry' ? 0 : s.role === 'exit' ? lenMm : null)
    return pos == null ? [] : [{ ...s, pos }]
  })
  const firstPos = (role: string) => {
    const ps = points.filter((p) => p.role === role).map((p) => p.pos)
    return ps.length ? Math.min(...ps) : null
  }
  const exitPos = firstPos('exit') ?? lenMm
  const accelPos = firstPos('accel')
  const decelPos = firstPos('decel')
  const alarmState = ['jam', 'fault', 'estop'].includes(snap.state)
  const dv = snap.divert
  const divPos = dv?.pos_mm ?? lenMm * 0.66
  // route per tracked item (carrier id -> divert?)
  const routeOf = new Map((snap.carriers ?? []).map((c, i) => [c, !!snap.routes?.[i]]))

  // ---- scene scale (px)
  const L = Math.max(260, Math.min(cw * 0.66, 680))
  const k = L / lenMm
  const W = Math.max(48, Math.min(widMm * k, L * 0.42))
  const T = 12            // belt thickness
  const Z = 54            // belt top height
  const P = 22            // belt stripe period
  const stripeDur = (0.55 * 60) / Math.max(curSpeed, 5)

  const toX = (mm: number) => Math.max(6, Math.min(L - 6, (mm / lenMm) * L))
  const zones: { key: 'accel' | 'decel'; from: number; to: number }[] = []
  if (accelPos != null) zones.push({ key: 'accel', from: accelPos, to: decelPos != null && decelPos > accelPos ? decelPos : exitPos })
  if (decelPos != null) zones.push({ key: 'decel', from: decelPos, to: exitPos })
  const lbl = (ko: string) => t(ko)

  // ---- tooltips
  const beltTip = (
    <TipBody title={`${snap.module.name} (${snap.module.id})`} desc={help(`type.${snap.module.type}`) ?? lbl('컨베이어 벨트. 드래그해서 시점을 돌릴 수 있습니다.')}
      rows={[
        [lbl('타입'), lbl(TYPE_LABEL[snap.module.type] ?? snap.module.type)],
        [lbl('길이'), `${lenMm} mm`],
        [lbl('폭'), `${widMm} mm`],
        [lbl('레시피'), snap.recipe],
        [lbl('속도'), `${speed}%`],
        [lbl('현재 속도'), `${curSpeed.toFixed(0)}% (${lbl(ZONE_LABEL[zone])})`],
        ...(accelPos != null ? [[lbl('가속 속도'), `${snap.recipe_cfg.accel_speed_pct ?? '—'}%`] as [string, string]] : []),
        ...(decelPos != null ? [[lbl('감속 속도'), `${snap.recipe_cfg.decel_speed_pct ?? '—'}%`] as [string, string]] : []),
        [lbl('방향'), lbl(rev ? '역' : '정')],
        [lbl('잼 T/O'), `${Number(snap.recipe_cfg.jam_timeout_ms) / 1000}s`],
        [lbl('출구 정지(축적)'), lbl(snap.recipe_cfg.stop_at_exit ? '사용' : '안 함')],
      ]} />
  )
  const motorTip = motor && (
    <TipBody title={`${lbl('모터')} · ${motor.name}`} desc={lbl('벨트를 구동하는 모터(인버터). 출구 쪽 구동 롤러에 연결되어 있습니다.')}
      rows={[
        [lbl('상태'), motor.fault ? `FAULT ${motor.fault_code}` : motor.running ? (motor.direction === 'rev' ? 'REV' : 'FWD') : 'STOP'],
        [lbl('지령'), `${motor.speed_pct.toFixed(0)}%`],
        [lbl('출력'), `${motor.actual_hz.toFixed(1)} Hz`],
        [lbl('전류'), `${motor.current_a.toFixed(2)} A`],
      ]} />
  )
  const sensorTip = (s: (typeof points)[number]) => (
    <TipBody title={`${lbl('센서')} · ${s.name}`} desc={help(`role.${s.role}`)}
      rows={[[lbl('역할'), s.role], [lbl('위치'), `${Math.round(s.pos)} mm`],
        [lbl('값'), s.value == null ? '—' : lbl(s.value ? '감지' : '없음')]]} />
  )
  const zoneTip = (z: (typeof zones)[number]) => (
    <TipBody title={lbl(z.key === 'accel' ? '가속 구간' : '감속 구간')} desc={help(`zone.${z.key}`)}
      rows={[[lbl('범위'), `${Math.round(z.from)} → ${Math.round(z.to)} mm`],
        [lbl('속도'), `${snap.recipe_cfg[`${z.key}_speed_pct`] ?? '—'}%`],
        [lbl('상태'), lbl(zone === z.key ? '동작 중' : '대기')]]} />
  )

  // ---- drag to orbit
  const onDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    drag.current = { x: e.clientX, y: e.clientY, v: view }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const dx = e.clientX - d.x, dy = e.clientY - d.y
    if (Math.abs(dx) + Math.abs(dy) > 3) tipApi.suspend(true)
    setView({ yaw: d.v.yaw + dx * 0.4, pitch: Math.max(0, Math.min(88, d.v.pitch - dy * 0.35)) })
  }
  const onUp = () => { drag.current = null; tipApi.suspend(false); tipApi.hide() }

  const motorColor = motor?.fault ? '#dc2626' : motor?.running ? '#059669' : '#52525b'
  const type = snap.module.type
  const diverterOut = snap.outputs.find((o) => o.kind === 'diverter')
  const liftOut = snap.outputs.find((o) => o.kind === 'lift')
  const LIFT = 56
  const liftOff = type === 'lift' && liftOut?.value ? LIFT : 0
  /** animated surface: pattern of period p sliding at belt speed */
  const slide = (p: number): CSSProperties => ({
    ['--d' as any]: `${p}px`,
    animation: running ? `lc-slide ${(stripeDur * p) / P}s linear infinite${rev ? ' reverse' : ''}` : undefined,
  })
  const divX = toX(divPos)
  const ctx: DeckCtx = { L, W, Z, T, lenMm, slide, beltTip: tip(beltTip), alarm: alarmState,
    diverterOn: !!diverterOut?.value, tiltOn: !!diverterOut?.value, divX }
  const routed = type === 'diverter' || type === 'tilt'
  const typeLbl = lbl(TYPE_LABEL[type] ?? type)

  return (
    <div ref={box} data-theme="dark" className={`relative ${className} touch-none select-none overflow-hidden rounded-xl bg-[radial-gradient(ellipse_at_50%_40%,#27272a_0%,#18181b_55%,#09090b_100%)]`}
      style={{ perspective: 1000, cursor: drag.current ? 'grabbing' : 'grab' }}
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onDoubleClick={() => setView(PRESETS.iso)}>
      <style>{`
        @keyframes lc-slide { from { transform: translateX(calc(-1 * var(--d))) } to { transform: translateX(0) } }
        @keyframes lc-blink { 50% { opacity: .35 } }
      `}</style>

      {/* world */}
      <div className="absolute left-1/2 top-1/2" style={{
        width: L, height: W, marginLeft: -L / 2, marginTop: -W / 2,
        transformStyle: 'preserve-3d',
        transform: `translateY(${view.pitch > 45 ? 18 : 0}px) rotateX(${view.pitch}deg) rotateZ(${view.yaw}deg) translateZ(${-Z / 2}px)`,
        transition: drag.current ? 'none' : 'transform .4s ease-out',
      }}>
        {/* floor shadow + direction arrow */}
        <Face x={-40} y={-40} z={0.5} w={L + 80} h={W + 80}
          style={{ background: 'radial-gradient(ellipse at center, rgba(0,0,0,.55), transparent 70%)' }} />
        <Face x={L / 2 - 60} y={W + 26} z={1} w={120} h={22}
          className="flex items-center justify-center text-sm font-bold tracking-widest text-zinc-500">
          {rev ? `← ${lbl('역')}` : `${lbl('정')} →`}
        </Face>

        <Supports type={type} c={ctx} lift={LIFT} up={liftOff > 0} />

        {/* everything on the deck rides the lift (lift type) */}
        <div className="absolute left-0 top-0" style={{ transformStyle: 'preserve-3d', transform: `translateZ(${liftOff}px)`, transition: 'transform .9s ease-in-out' }}>
        <Deck type={type} c={ctx} />
        <Rails type={type} c={ctx} id={snap.module.id} />
        {type === 'diverter' && <Diverter c={ctx} out={diverterOut}
          tip={tip(<TipBody title={`${lbl('분기 암')}${diverterOut ? ` · ${diverterOut.name}` : ''}`} desc={help('kind.diverter')}
            rows={[[lbl('출력'), diverterOut ? (diverterOut.value ? 'ON' : 'OFF') : lbl('액추에이터 없음')]]} />)} />}

        {/* speed zones tinted on the belt */}
        {zones.map((z) => {
          const x0 = toX(z.from), x1 = toX(z.to)
          const c = ZONE_COLOR[z.key], on = zone === z.key
          return (
            <Face key={z.key} x={x0} y={1} z={Z + 0.6} w={Math.max(4, x1 - x0)} h={W - 2}
              style={{
                background: `repeating-linear-gradient(135deg, ${c}${on ? '55' : '22'} 0 6px, transparent 6px 14px)`,
                borderLeft: `2px solid ${c}`, boxShadow: on ? `inset 0 0 14px ${c}88` : undefined,
              }}>
              <div {...tip(zoneTip(z))} className="h-full w-full" />
            </Face>
          )
        })}

        {/* motor + gearbox at the drive end */}
        {motor && (
          <G3 x={0} y={0} z={0}>
            <Box x={(rev ? 6 : L - 50)} y={W + 5} z={Z - T - 28} w={44} d={24} h={24} c={motorColor} tip={tip(motorTip)}
              top={<div className="flex h-full items-center justify-center text-[8px] font-bold text-white/80">M</div>}
              front={<div className="flex h-full items-center justify-center text-[8px] font-bold text-white/90">{motor.name}</div>} />
            <Box x={(rev ? 14 : L - 40)} y={W + 29} z={Z - T - 22} w={22} d={10} h={12} c="#71717a" tip={tip(motorTip)} />
          </G3>
        )}

        {/* point sensors: posts on both sides + beam across the belt */}
        {points.map((s) => (
          <SensorPair key={s.name} x={toX(s.pos)} W={W} Z={Z} on={!!s.value} role={s.role}
            tag={ROLE_TAG[s.role] ?? s.name} tip={tip(sensorTip(s))} />
        ))}

        {/* stopper */}
        {stopper && (
          <Box x={L - 12} y={2} z={Z} w={4} d={W - 4} h={stopper.value ? 20 : 1.5}
            c={stopper.value ? '#ef4444' : '#7f1d1d'} anim
            tip={tip(<TipBody title={`${lbl('스토퍼')} · ${stopper.name}`} desc={help('kind.stopper')} rows={[[lbl('출력'), stopper.value ? 'ON' : 'OFF']]} />)} />
        )}

        {/* items */}
        {snap.sim?.items.map((it) => {
          const s = Math.max(16, Math.min(W * 0.5, 240 * k))
          const onBranch = it.branch_mm != null
          const willDivert = onBranch || routeOf.get(it.id) === true
          let x = Math.max(0, Math.min(L - s, (it.pos_mm / lenMm) * L - s / 2)), y = (W - s) / 2, z = Z
          if (onBranch) {
            const b = it.branch_mm! * k
            if (type === 'tilt') {                     // slides off the side of the tilted tray and drops
              x = divX - s / 2; y = (W - s) / 2 + b; z = Math.max(4, Z - Math.max(0, b - W / 2) * 0.9)
            } else {                                   // pushed onto the branch belt
              const p = branchPoint(L, W, divX, b)
              x = p.x - s / 2; y = p.y - s / 2
            }
          }
          return (
            <Box key={it.id} x={x} y={y} z={z} w={s} d={s} h={s * 0.6} c={willDivert && routed ? '#f472b6' : '#f59e0b'} anim
              tip={tip(<TipBody title={`${lbl('물품')} · ${it.id}`} rows={[
                [lbl('위치'), onBranch ? `${lbl('분기 라인')} ${it.branch_mm!.toFixed(0)} mm` : `${it.pos_mm.toFixed(0)} / ${lenMm} mm`],
                [lbl('진행률'), `${Math.round((it.pos_mm / lenMm) * 100)}%`],
                ...(routed ? [[lbl('경로'), lbl(willDivert ? '분기' : '직진')] as [string, string]] : []),
              ]} />)}
              top={<div className="flex h-full items-center justify-center text-[9px] font-bold text-black/80">{willDivert && routed ? '↘' : ''}{it.id}</div>} />
          )
        })}
        </div>
      </div>

      {/* HUD */}
      <div className="pointer-events-none absolute left-3 top-2 flex max-w-[calc(100%-150px)] flex-wrap items-center gap-y-1 text-[11px] text-zinc-400">
        <span className="mr-1 rounded bg-zinc-800/90 px-1.5 py-0.5 font-semibold text-zinc-200">{typeLbl}</span>
        {lenMm}×{widMm}mm
        {type === 'lift' && <span className={`ml-2 rounded px-1.5 py-0.5 font-semibold ${liftOut?.value ? 'bg-emerald-600 text-white' : liftOut ? 'bg-zinc-800 text-zinc-300' : 'bg-amber-600 text-black'}`}>{lbl(!liftOut ? '리프트 출력 없음' : liftOut.value ? '▲ 리프트 상승' : '▼ 리프트 하강')}</span>}
        {routed && diverterOut && <span className={`ml-2 rounded px-1.5 py-0.5 font-semibold ${diverterOut.value ? 'bg-amber-500 text-black' : 'bg-zinc-800 text-zinc-300'}`}>{lbl(diverterOut.value ? '분기' : '직진')}</span>}
        {zones.length > 0 && (
          <span className="ml-2 rounded px-1.5 py-0.5 font-semibold text-white" style={{ background: zone === 'normal' ? '#3f3f46' : ZONE_COLOR[zone] }}>
            {lbl(ZONE_LABEL[zone])} {curSpeed.toFixed(0)}%
          </span>
        )}
        {alarmState && <span className="ml-2 font-bold uppercase text-amber-400" style={{ animation: 'lc-blink 1s infinite' }}>{snap.state}</span>}
      </div>
      <div className="absolute right-2 top-2 flex gap-1" onPointerDown={(e) => e.stopPropagation()}>
        {(['iso', 'top', 'side'] as const).map((p) => (
          <button key={p} onClick={() => setView(PRESETS[p])}
            className="rounded-md bg-zinc-800/80 px-2 py-0.5 text-[11px] text-zinc-300 hover:bg-zinc-700">
            {lbl(p === 'iso' ? '3D' : p === 'top' ? '위' : '측면')}
          </button>
        ))}
      </div>
      <div className="pointer-events-none absolute bottom-2 right-3 text-[10px] text-zinc-600">{lbl('드래그: 회전 · 더블클릭: 초기화')}</div>
    </div>
  )
}

const ZONE_COLOR: Record<string, string> = { accel: '#0ea5e9', decel: '#a855f7' }
const ZONE_LABEL: Record<string, string> = { normal: '정상 구간', accel: '가속 구간', decel: '감속 구간' }
const ROLE_TAG: Record<string, string> = { entry: 'IN', exit: 'OUT', mid: 'MID', accel: 'ACC', decel: 'DEC', divert: 'DIV' }
const ROLE_COLOR: Record<string, string> = { entry: '#34d399', exit: '#34d399', mid: '#e4e4e7', accel: '#38bdf8', decel: '#c084fc', divert: '#f472b6' }

const TYPE_LABEL: Record<string, string> = {
  belt: '벨트', roller: '롤러', chain: '체인', tilt: '틸트 트레이', diverter: '분기', lift: '리프트', custom: '사용자 정의',
}

/* ------------------------------------------------------------------ conveyor types */
type DeckCtx = {
  L: number; W: number; Z: number; T: number; lenMm: number
  slide: (p: number) => CSSProperties; beltTip: Tip; alarm: boolean
  diverterOn: boolean; tiltOn: boolean
  divX: number            // where items leave the main line (px)
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))
/** Diverter branch geometry: leaves the front edge (y=W) at xd, angled DIV_ANG toward the exit. */
const DIV_ANG = 40
function divGeo(L: number, W: number, divX: number) {
  const rad = (DIV_ANG * Math.PI) / 180
  const bw = W * 0.8
  // arm tip lands mid-mouth; choose xd so the arm crosses the belt centre at divX
  const xd = Math.min(L - 4, divX + bw / Math.sin(rad) / 2 + (W / 2 - 6) / Math.tan(rad))
  const back = bw / Math.tan(rad)          // how far the far edge must start behind xd to meet the rail
  const mouth = bw / Math.sin(rad)         // opening length along the front rail
  return { rad, xd, bw, bl: W * 1.5, back, mouth }
}
/** World position of an item `b` px along the diverter branch: starts on the main belt centre at
    divX and blends onto the branch centre line (as if pushed by the arm). */
function branchPoint(L: number, W: number, divX: number, b: number) {
  const g = divGeo(L, W, divX)
  const c = Math.cos(g.rad), s = Math.sin(g.rad)
  // branch centre line: P0 + t*u
  const p0x = g.xd - (g.bw / 2) * s, p0y = W + (g.bw / 2) * c
  const t0 = (divX - p0x) * c + (W / 2 - p0y) * s
  const q = (t: number) => ({ x: p0x + t * c, y: p0y + t * s })
  const q0 = q(t0), qb = q(t0 + b)
  const f = Math.max(0, 1 - b / (W * 0.9))
  return { x: qb.x + (divX - q0.x) * f, y: qb.y + (W / 2 - q0.y) * f }
}
const BELT_BG = (p: number) => `repeating-linear-gradient(90deg, #3f3f46 0 3px, #2b2b30 3px ${p}px)`

/** Moving surface strip used on belt tops, rollers and chains. */
function Moving({ w, p, bg, style }: { w: number; p: number; bg: string; style: CSSProperties }) {
  return <div className="h-full" style={{ width: w + p * 2, background: bg, ...style }} />
}

/** A plain belt section (also used for the diverter branch and lift deck). */
function Belt({ x, y, w, d, c, alarm }: { x: number; y: number; w: number; d: number; c: DeckCtx; alarm?: boolean }) {
  return (
    <>
      <Box x={x} y={y} z={c.Z - c.T} w={w} d={d} h={c.T} c="#27272a" tip={c.beltTip}
        topStyle={{ overflow: 'hidden', boxShadow: alarm ? 'inset 0 0 0 2px #f59e0b' : undefined }}
        top={<Moving w={w} p={22} bg={BELT_BG(22)} style={c.slide(22)} />} />
      <Box x={x - 8} y={y} z={c.Z - c.T} w={8} d={d} h={c.T} c="#71717a" round />
      <Box x={x + w} y={y} z={c.Z - c.T} w={8} d={d} h={c.T} c="#71717a" round />
    </>
  )
}

function Deck({ type, c }: { type: string; c: DeckCtx }) {
  const { L, W, Z, T } = c
  switch (type) {
    case 'roller': {
      const n = clamp(Math.round(c.lenMm / 90), 8, 40)
      const pitch = L / n, rw = pitch * 0.7
      return (
        <>
          <Box x={0} y={3} z={Z - T} w={L} d={W - 6} h={T - 6} c="#141417" tip={c.beltTip} />
          {Array.from({ length: n }, (_, i) => (
            <Box key={i} x={i * pitch + (pitch - rw) / 2} y={0} z={Z - 6} w={rw} d={W} h={6} c="#a1a1aa" round tip={c.beltTip}
              topStyle={{ overflow: 'hidden', boxShadow: c.alarm ? 'inset 0 0 0 1px #f59e0b' : undefined }}
              top={<Moving w={rw} p={rw} bg={`repeating-linear-gradient(90deg, #52525b 0, #e4e4e7 ${rw * 0.35}px, #a1a1aa ${rw * 0.6}px, #52525b ${rw}px)`} style={c.slide(rw)} />} />
          ))}
        </>
      )
    }
    case 'chain': {
      const cw = clamp(W * 0.09, 6, 14)
      const strands = W > 150 ? [W * 0.1, W / 2 - cw / 2, W * 0.9 - cw] : [W * 0.12, W * 0.88 - cw]
      const LINKS = 'repeating-linear-gradient(90deg, #d4d4d8 0 5px, #3f3f46 5px 7px, #71717a 7px 12px, #3f3f46 12px 14px)'
      return (
        <>
          <Box x={0} y={0} z={Z - T} w={L} d={W} h={T - 5} c="#18181b" tip={c.beltTip} topStyle={{ boxShadow: c.alarm ? 'inset 0 0 0 2px #f59e0b' : undefined }} />
          {strands.map((y, i) => (
            <Box key={i} x={0} y={y} z={Z - 5} w={L} d={cw} h={5} c="#52525b" tip={c.beltTip}
              topStyle={{ overflow: 'hidden' }} top={<Moving w={L} p={14} bg={LINKS} style={c.slide(14)} />} />
          ))}
          {strands.map((y, i) => (<Fragment key={'s' + i}>
            <Box x={-10} y={y - 2} z={Z - T} w={10} d={cw + 4} h={T} c="#71717a" round />
            <Box x={L} y={y - 2} z={Z - T} w={10} d={cw + 4} h={T} c="#71717a" round />
          </Fragment>))}
        </>
      )
    }
    case 'tilt': {
      const n = clamp(Math.round(c.lenMm / 350), 4, 20)
      const tp = L / n
      return (
        <>
          <Box x={0} y={4} z={Z - T} w={L} d={W - 8} h={T - 7} c="#18181b" tip={c.beltTip} />
          {Array.from({ length: n }, (_, i) => {
            const tilted = c.tiltOn && i === Math.min(n - 1, Math.floor(c.divX / tp))
            return (
              <div key={i} className="absolute left-0 top-0" style={{
                transformStyle: 'preserve-3d', transformOrigin: `0 ${W / 2}px 0`, transition: 'transform .5s ease-in-out',
                transform: `translate3d(${i * tp + 1.5}px,0,${Z - 5}px) rotateX(${tilted ? -24 : 0}deg)`,
              }}>
                <Box x={0} y={0} z={0} w={tp - 3} d={W} h={5} c={tilted ? '#b45309' : '#3f3f46'} tip={c.beltTip}
                  topStyle={{ boxShadow: c.alarm ? 'inset 0 0 0 1px #f59e0b' : 'inset 0 0 0 1px rgba(255,255,255,.06)' }}
                  top={<div className="h-full" style={{ background: 'linear-gradient(180deg, rgba(255,255,255,.10), transparent 25%, transparent 75%, rgba(0,0,0,.35))' }} />} />
              </div>
            )
          })}
        </>
      )
    }
    case 'diverter': {
      const g = divGeo(L, W, c.divX)
      return (
        <>
          <Belt x={0} y={0} w={L} d={W} c={c} alarm={c.alarm} />
          {/* branch belt: starts under the main belt (1.5px lower, so it is hidden there) and leaves through the rail opening */}
          <div className="absolute left-0 top-0" style={{ transformStyle: 'preserve-3d', transform: `translate3d(${g.xd}px,${W}px,-1.5px) rotateZ(${DIV_ANG}deg)` }}>
            <Belt x={-g.back} y={0} w={g.bl + g.back} d={g.bw} c={c} />
            <Box x={6} y={-5} z={Z - T} w={g.bl - 6} d={5} h={T + 7} c="#52525b" />
            <Box x={-g.back + 6} y={g.bw} z={Z - T} w={g.bl + g.back - 6} d={5} h={T + 7} c="#52525b" />
            <Box x={g.bl - 4} y={2} z={0} w={6} d={6} h={Z - T} c="#3f3f46" />
            <Box x={g.bl - 4} y={g.bw - 8} z={0} w={6} d={6} h={Z - T} c="#3f3f46" />
          </div>
        </>
      )
    }
    case 'custom':
      return (
        <>
          <Box x={0} y={0} z={Z - T} w={L} d={W} h={T} c="#3f3f46" tip={c.beltTip}
            topStyle={{ overflow: 'hidden', boxShadow: c.alarm ? 'inset 0 0 0 2px #f59e0b' : undefined }}
            top={<Moving w={L} p={16} bg="radial-gradient(circle, #71717a 1.2px, transparent 1.6px) 0 0/16px 16px, #34343a" style={c.slide(16)} />} />
          <Box x={-8} y={0} z={Z - T} w={8} d={W} h={T} c="#71717a" round />
          <Box x={L} y={0} z={Z - T} w={8} d={W} h={T} c="#71717a" round />
        </>
      )
    default: // belt, lift
      return <Belt x={0} y={0} w={L} d={W} c={c} alarm={c.alarm} />
  }
}

/** Side guides. Roller/chain frames sit higher; the diverter leaves an opening for the branch. */
function Rails({ type, c, id }: { type: string; c: DeckCtx; id: string }) {
  const { L, W, Z, T } = c
  const h = type === 'roller' || type === 'chain' ? T + 10 : T + 7
  const label = <div className="flex h-full items-center justify-between px-3 text-[9px] font-bold text-zinc-300"><span>IN</span><span>{id}</span><span>OUT</span></div>
  if (type === 'diverter') {
    const g = divGeo(L, W, c.divX)
    const gap0 = g.xd - g.mouth
    return (
      <>
        <Box x={-8} y={-5} z={Z - T} w={L + 16} d={5} h={h} c="#52525b" tip={c.beltTip} />
        <Box x={-8} y={W} z={Z - T} w={gap0 + 8} d={5} h={h} c="#52525b" tip={c.beltTip}
          front={<div className="flex h-full items-center px-3 text-[9px] font-bold text-zinc-300">IN · {id}</div>} />
        <Box x={g.xd} y={W} z={Z - T} w={L + 8 - g.xd} d={5} h={h} c="#52525b" tip={c.beltTip}
          front={<div className="flex h-full items-center justify-end px-2 text-[9px] font-bold text-zinc-300">OUT</div>} />
      </>
    )
  }
  return (
    <>
      <Box x={-8} y={-5} z={Z - T} w={L + 16} d={5} h={h} c="#52525b" tip={c.beltTip} />
      <Box x={-8} y={W} z={Z - T} w={L + 16} d={5} h={h} c="#52525b" tip={c.beltTip} front={label} />
    </>
  )
}

/** Legs, or base + guide columns for a lift. */
function Supports({ type, c, lift, up }: { type: string; c: DeckCtx; lift: number; up?: boolean }) {
  const { L, W, Z, T } = c
  if (type === 'lift') {
    const BASE = 10
    const posts = [[-4, -16], [-4, W + 9], [L - 3, -16], [L - 3, W + 9]]
    const gap = Z - T - BASE + (up ? lift : 0)          // base top -> deck underside
    const arm = Math.max(lift + Z - T - BASE + 14, Math.min(L * 0.3, 150))
    return (
      <>
        {/* base frame with hazard striping */}
        <Box x={-14} y={-24} z={0} w={L + 28} d={W + 48} h={BASE} c="#27272a"
          top={<div className="h-full w-full p-[7px]" style={{ background: 'repeating-linear-gradient(45deg,#eab308 0 8px,#1c1917 8px 16px)' }}>
            <div className="h-full w-full bg-[#27272a]" /></div>}
          front={<div className="flex h-full items-center justify-center text-[8px] font-black tracking-[0.3em] text-yellow-400">LIFT</div>} />
        {/* guide columns + up/down scale */}
        {posts.map(([x, y], i) => <Box key={i} x={x} y={y} z={BASE} w={8} d={8} h={Z + lift + 8} c="#a1a1aa" />)}
        {posts.map(([x, y], i) => <Box key={'cap' + i} x={x - 2} y={y - 2} z={Z + lift + BASE + 8} w={12} d={12} h={3} c="#eab308" />)}
        {/* scissor mechanisms (both sides, two stations) */}
        {[0.27, 0.73].map((f) => [3, W - 9].map((y) => (
          <Scissor key={`${f}-${y}`} cx={L * f} y={y} zb={BASE} h={gap} len={arm} />
        )))}
        {/* hydraulic cylinder in the middle */}
        <Box x={L / 2 - 7} y={W / 2 - 7} z={BASE} w={14} d={14} h={Math.max(8, gap * 0.55)} c="#b45309" anim />
        <Box x={L / 2 - 3} y={W / 2 - 3} z={BASE} w={6} d={6} h={gap} c="#d4d4d8" anim />
      </>
    )
  }
  return (
    <>
      {[[10, -10], [10, W + 4], [L - 16, -10], [L - 16, W + 4]].map(([x, y], i) => (
        <Box key={i} x={x} y={y} z={0} w={6} d={6} h={Z - T} c="#3f3f46" />
      ))}
      <Box x={10} y={-10} z={14} w={L - 20} d={4} h={4} c="#3f3f46" />
      <Box x={10} y={W + 6} z={14} w={L - 20} d={4} h={4} c="#3f3f46" />
    </>
  )
}

/** Scissor lift pair of arms in the x-z plane at depth y; animates when h changes. */
function Scissor({ cx, y, zb, h, len }: { cx: number; y: number; zb: number; h: number; len: number }) {
  const hh = Math.min(h, len - 4)
  const span = Math.sqrt(len * len - hh * hh)
  const th = (Math.atan2(hh, span) * 180) / Math.PI
  const x0 = cx - span / 2
  const arm = (key: string, z: number, ang: number, col: string) => (
    <div key={key} className="absolute left-0 top-0" style={{
      transformStyle: 'preserve-3d', transformOrigin: '0 0 0', transition: 'transform .9s ease-in-out',
      transform: `translate3d(${x0}px,${y}px,${z}px) rotateY(${ang}deg)`,
    }}>
      <Box x={0} y={0} z={-3} w={len} d={6} h={6} c={col} />
    </div>
  )
  return <>{arm('a', zb, -th, '#eab308')}{arm('b', zb + hh, th, '#ca8a04')}</>
}

/** Swing arm: parked along the back rail, swings across the belt toward the branch when ON. */
function Diverter({ c, out, tip }: { c: DeckCtx; out?: { value: boolean }; tip: Tip }) {
  const { L, W, Z } = c
  const g = divGeo(L, W, c.divX)
  const ang = DIV_ANG, rad = g.rad
  // arm tip lands mid-way along the rail opening
  const tx = g.xd - g.mouth * 0.5, ty = W - 6
  const la = (ty - 4) / Math.sin(rad)
  const px = tx - la * Math.cos(rad)
  const on = !!out?.value
  return (
    <div {...tip} className="absolute left-0 top-0" style={{ transformStyle: 'preserve-3d' }}>
      <Box x={px - 5} y={-1} z={Z} w={10} d={10} h={20} c="#a1a1aa" />
      <div className="absolute left-0 top-0" style={{
        transformStyle: 'preserve-3d', transformOrigin: '0 0 0', transition: 'transform .45s ease-in-out',
        transform: `translate3d(${px}px,4px,${Z + 2}px) rotateZ(${on ? ang : 0}deg)`,
      }}>
        <Box x={0} y={-2} z={0} w={la} d={4} h={12} c={on ? '#f59e0b' : '#71717a'} />
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ primitives */
type Tip = ReturnType<ReturnType<typeof useTip>>

/** Flat face lying in the floor plane at height z. */
function Face({ x, y, z, w, h, className, style, children }: { x: number; y: number; z: number; w: number; h: number; className?: string; style?: CSSProperties; children?: ReactNode }) {
  return <div className={`absolute left-0 top-0 ${className ?? ''}`} style={{ width: w, height: h, transform: `translate3d(${x}px,${y}px,${z}px)`, ...style }}>{children}</div>
}

/** Group wrapper: a translated 3D container (lets children animate together). */
function G3({ x, y, z, children }: { x: number; y: number; z: number; children: ReactNode }) {
  return <div className="absolute left-0 top-0" style={{ transformStyle: 'preserve-3d', transform: `translate3d(${x}px,${y}px,${z}px)` }}>{children}</div>
}

function shade(hex: string, f: number) {
  const n = parseInt(hex.slice(1), 16)
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * f)))
  return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`
}

/** Axis-aligned box: origin (x,y,z) is its min corner; z is its bottom. */
function Box({ x, y, z, w, d, h, c, tip, top, front, topStyle, anim, round }: {
  x: number; y: number; z: number; w: number; d: number; h: number; c: string
  tip?: Tip; top?: ReactNode; front?: ReactNode; topStyle?: CSSProperties; anim?: boolean; round?: boolean
}) {
  const face = (extra: CSSProperties): CSSProperties => ({ position: 'absolute', left: 0, top: 0, transformOrigin: '0 0', ...extra })
  const r = round ? { borderRadius: 3 } : undefined
  return (
    <div {...tip} className="absolute left-0 top-0" style={{
      transformStyle: 'preserve-3d', transform: `translate3d(${x}px,${y}px,${z}px)`,
      transition: anim ? 'transform .25s linear' : undefined,
    }}>
      {/* top */}
      <div style={face({ width: w, height: d, background: c, transform: `translateZ(${h}px)`, transition: anim ? 'transform .2s' : undefined, ...r, ...topStyle })}>{top}</div>
      {/* back (y=0) and front (y=d): stand up from the top edge */}
      <div style={face({ width: w, height: h, background: shade(c, 0.55), transform: `translateZ(${h}px) rotateX(-90deg)` })} />
      <div style={face({ width: w, height: h, background: shade(c, 0.72), transform: `translate3d(0,${d}px,${h}px) rotateX(-90deg)`, transition: anim ? 'height .2s' : undefined })}>{front}</div>
      {/* left (x=0) and right (x=w) */}
      <div style={face({ width: h, height: d, background: shade(c, 0.6), transform: `translateZ(${h}px) rotateY(90deg)` })} />
      <div style={face({ width: h, height: d, background: shade(c, 0.85), transform: `translate3d(${w}px,0,${h}px) rotateY(90deg)` })} />
    </div>
  )
}

function SensorPair({ x, W, Z, on, tag, tip, role }: { x: number; W: number; Z: number; on: boolean; tag: string; tip: Tip; role: string }) {
  const base = ROLE_COLOR[role] ?? '#a1a1aa'
  const hit = role === 'entry' || role === 'exit' ? '#ef4444' : base
  const head = on ? hit : base
  const beamZ = Z + 12
  return (
    <div {...tip} className="absolute left-0 top-0" style={{ transformStyle: 'preserve-3d' }}>
      <Box x={x - 3} y={-16} z={Z - 4} w={6} d={6} h={24} c="#a1a1aa" />
      <Box x={x - 4} y={-17} z={Z + 16} w={8} d={8} h={6} c={head} />
      <Box x={x - 3} y={W + 10} z={Z - 4} w={6} d={6} h={24} c="#a1a1aa" />
      <Box x={x - 4} y={W + 9} z={Z + 16} w={8} d={8} h={6} c={head} />
      {/* beam */}
      <Face x={x - 1.5} y={-10} z={beamZ} w={3} h={W + 20} style={{
        background: on ? hit : `${base}55`,
        boxShadow: on ? `0 0 10px 2px ${hit}cc` : undefined,
      }} />
      {/* tag on the floor in front */}
      <Face x={x - 16} y={W + 20} z={1} w={32} h={14}
        className="flex items-center justify-center text-[10px] font-bold" style={{ color: on ? hit : '#71717a' }}>{tag}</Face>
    </div>
  )
}
