/* What each conveyor type needs on top of a plain belt so its control features work,
   shared by the Profile editor and the Dashboard ("add required I/O"). */
import type { Profile } from './api'

export const DIVERT_MODE: Record<string, string> = {
  off: '항상 직진', all: '모두 분기', alternate: '교대 (2개 중 1개)', pattern: 'ID 패턴', command: '지정 물품만',
}

export const TYPE_IO: Record<string, { act?: { kind: string; name: string }; sensor?: { role: string; name: string }; note: string }> = {
  diverter: { act: { kind: 'diverter', name: 'diverter' }, sensor: { role: 'divert', name: 'div_pe' },
    note: '분기 암 출력(diverter)과 분기 위치 센서(divert)가 있어야 물품별로 직진/분기를 제어합니다.' },
  tilt: { act: { kind: 'diverter', name: 'tilt' }, sensor: { role: 'divert', name: 'div_pe' },
    note: '트레이 틸트 출력(diverter)과 틸트 위치 센서(divert)가 있어야 물품별로 배출을 제어합니다.' },
  lift: { act: { kind: 'lift', name: 'lift' }, note: '리프트 상승/하강 출력(lift)이 있어야 대시보드에서 리프트를 올리고 내릴 수 있습니다.' },
}

/** Missing pieces for the profile's type ([] = complete or nothing needed). */
export function missingTypeIo(p: Profile): ('act' | 'sensor')[] {
  const need = TYPE_IO[p.module.type]
  if (!need) return []
  const out: ('act' | 'sensor')[] = []
  if (need.act && !p.actuators.some((a: any) => a.kind === need.act!.kind)) out.push('act')
  if (need.sensor && !p.sensors.some((s: any) => s.role === need.sensor!.role)) out.push('sensor')
  return out
}

/** Adds the missing actuator / sensor in place, on the first driver's first free channel. */
export function addTypeIo(d: Profile): void {
  const need = TYPE_IO[d.module.type]
  if (!need) return
  const miss = missingTypeIo(d)
  const drv = d.drivers[0]?.name ?? 'sim'
  const free = (used: number[]) => { let c = 0; while (used.includes(c)) c++; return c }
  const uniq = (base: string, names: string[]) => { let n = base, k = 2; while (names.includes(n)) n = `${base}${k++}`; return n }
  if (miss.includes('act')) d.actuators.push({ name: uniq(need.act!.name, d.actuators.map((a: any) => a.name)), driver: drv,
    do: free(d.actuators.filter((a: any) => a.driver === drv).map((a: any) => a.do)), kind: need.act!.kind, default_on: false })
  if (miss.includes('sensor')) d.sensors.push({ name: uniq(need.sensor!.name, d.sensors.map((s: any) => s.name)), driver: drv,
    di: free(d.sensors.filter((s: any) => s.driver === drv).map((s: any) => s.di)), role: need.sensor!.role, nc: false, debounce_ms: 20, pos_mm: null })
}

/** Default divert position (mirrors Profile.divert_pos_mm in the backend). */
export function divertPos(p: Profile): number {
  const L = Number(p.module.length_mm)
  const a = p.actuators.find((x: any) => x.kind === 'diverter' && x.pos_mm != null)
  if (a) return Math.min(Number(a.pos_mm), L)
  if (p.module.type === 'tilt') { const n = Math.max(4, Math.min(20, Math.round(L / 350))); return L - L / n / 2 }
  return L * 0.66
}
