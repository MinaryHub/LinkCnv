/* Imperative three.js scene for one conveyor module (digital twin / simulator view).

   Units: 1 three unit = 1 metre. Conveyor runs along +X (entry at -L/2, exit at +L/2),
   belt top surface at y = BELT_Y. Items are positioned from the backend's pos_mm (item
   centre) and rendered ~100 ms in the past, interpolated between the last two status
   snapshots, so motion is smooth even though status arrives at ~10 Hz. */
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { SimItem, Snapshot } from '../api'

const BELT_Y = 0.75
const INTERP_DELAY_MS = 110

export type PickEvent = { kind: 'belt'; posMm: number } | { kind: 'item'; id: string }
type Layout = { length: number; width: number; type: string; sensors: string; stopper: boolean; lamp: boolean }
type ItemView = { mesh: THREE.Mesh; label: THREE.Sprite; a: { t: number; x: number }; b: { t: number; x: number }; key: string }

function labelSprite(text: string): THREE.Sprite {
  const c = document.createElement('canvas')
  c.width = 256; c.height = 64
  const g = c.getContext('2d')!
  g.fillStyle = 'rgba(9,9,11,0.75)'
  g.beginPath(); g.roundRect(4, 8, 248, 48, 12); g.fill()
  g.fillStyle = '#fafafa'; g.font = 'bold 28px ui-sans-serif, system-ui, sans-serif'
  g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText(text.length > 16 ? text.slice(0, 15) + '…' : text, 128, 33)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }))
  s.scale.set(0.32, 0.08, 1)
  s.renderOrder = 10
  return s
}

function beltTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 256; c.height = 32
  const g = c.getContext('2d')!
  g.fillStyle = '#26262b'; g.fillRect(0, 0, 256, 32)
  g.fillStyle = '#34343b'
  for (let x = 0; x < 256; x += 32) g.fillRect(x, 0, 14, 32)
  const t = new THREE.CanvasTexture(c)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

export class ConveyorScene {
  onPick: (e: PickEvent) => void = () => {}
  /** ghost item (place mode); null hides it */
  ghost: { len: number; width: number; height: number } | null = null

  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera: THREE.PerspectiveCamera
  private controls: OrbitControls
  private ro: ResizeObserver
  private raf = 0
  private clock = new THREE.Clock()
  private staticGroup = new THREE.Group()
  private itemGroup = new THREE.Group()
  private layoutKey = ''
  private L = 1.5
  private W = 0.5
  private beltTex = beltTexture()
  private rollers: THREE.Mesh[] = []
  private beams: { name: string; mesh: THREE.Mesh; post: THREE.Mesh }[] = []
  private stopper: THREE.Mesh | null = null
  private lampMats: Record<'green' | 'amber' | 'red', THREE.MeshStandardMaterial> | null = null
  private estopMat: THREE.MeshStandardMaterial | null = null
  private items = new Map<string, ItemView>()
  private ghostMesh: THREE.Mesh
  private beltPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -BELT_Y)
  private ray = new THREE.Raycaster()
  private pointer = new THREE.Vector2()
  private hoverMm: number | null = null
  private down: { x: number; y: number } | null = null
  private speed = 0          // belt surface speed m/s (signed)
  private stopperOn = false
  private lastItems: SimItem[] = []
  private viewed = false

  private el: HTMLElement

  constructor(el: HTMLElement) {
    this.el = el
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap
    el.appendChild(this.renderer.domElement)
    this.renderer.domElement.style.touchAction = 'none'

    this.scene.background = new THREE.Color('#0c0c0f')
    this.scene.fog = new THREE.Fog('#0c0c0f', 6, 14)
    this.camera = new THREE.PerspectiveCamera(40, 1, 0.05, 50)
    this.camera.position.set(-1.3, 1.9, 2.2)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.target.set(0, BELT_Y, 0)
    this.controls.enableDamping = true
    this.controls.maxPolarAngle = Math.PI * 0.49
    this.controls.minDistance = 0.6
    this.controls.maxDistance = 8

    // lights + floor
    this.scene.add(new THREE.HemisphereLight('#e4e4e7', '#18181b', 1.1))
    const sun = new THREE.DirectionalLight('#ffffff', 2.0)
    sun.position.set(2, 4, 2.5)
    sun.castShadow = true
    sun.shadow.mapSize.set(1024, 1024)
    Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3 })
    this.scene.add(sun)
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), new THREE.MeshStandardMaterial({ color: '#17171b', roughness: 1 }))
    floor.rotation.x = -Math.PI / 2
    floor.receiveShadow = true
    this.scene.add(floor)
    const grid = new THREE.GridHelper(30, 60, '#2a2a30', '#202025')
    grid.position.y = 0.001
    this.scene.add(grid)

    this.scene.add(this.staticGroup, this.itemGroup)
    this.ghostMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: '#34d399', transparent: true, opacity: 0.35, depthWrite: false }))
    this.ghostMesh.visible = false
    this.scene.add(this.ghostMesh)

    const cvs = this.renderer.domElement
    cvs.addEventListener('pointermove', this.onMove)
    cvs.addEventListener('pointerdown', this.onDown)
    cvs.addEventListener('pointerup', this.onUp)
    cvs.addEventListener('pointerleave', () => { this.hoverMm = null })
    this.ro = new ResizeObserver(() => this.resize())
    this.ro.observe(el)
    this.resize()
    this.loop()
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    this.ro.disconnect()
    this.controls.dispose()
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh
      m.geometry?.dispose?.()
      const mat = m.material as THREE.Material | THREE.Material[] | undefined
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose?.()
    })
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  resetView() {
    const d = Math.max(this.L, 1.2)
    this.camera.position.set(-d * 0.9, BELT_Y + d * 0.9, d * 1.4)
    this.controls.target.set(0, BELT_Y, 0)
  }

  // ------------------------------------------------------------- state in
  update(snap: Snapshot) {
    const L = (snap.sim?.length_mm ?? snap.module.length_mm) / 1000
    const W = (snap.module.width_mm || 500) / 1000
    const positional = snap.sensors.filter((s) => s.position_mm != null)
    const layout: Layout = {
      length: L, width: W, type: snap.module.type,
      sensors: positional.map((s) => `${s.name}@${s.position_mm}`).join(','),
      stopper: snap.outputs.some((o) => o.kind === 'stopper'),
      lamp: true,
    }
    const key = JSON.stringify(layout)
    if (key !== this.layoutKey) {
      this.layoutKey = key
      this.buildStatic(layout, positional.map((s) => ({ name: s.name, pos: s.position_mm! / 1000, role: s.role })))
      if (!this.viewed) { this.viewed = true; this.resetView() }
    }

    // belt speed
    const m = snap.motors[0]
    const mmps = snap.sim?.mm_per_s ?? m?.surface_mm_s ?? 500
    this.speed = m && m.running && !m.fault ? (mmps * m.speed_pct / 100 / 1000) * (m.direction === 'rev' ? -1 : 1) : 0

    // sensors (beam colour)
    for (const b of this.beams) {
      const on = !!snap.sensors.find((s) => s.name === b.name)?.value
      const mat = b.mesh.material as THREE.MeshBasicMaterial
      mat.color.set(on ? '#ef4444' : '#22c55e')
      mat.opacity = on ? 0.85 : 0.25
      ;(b.post.material as THREE.MeshStandardMaterial).emissive.set(on ? '#7f1d1d' : '#000000')
    }
    this.stopperOn = !!(snap.sim?.stopper ?? snap.outputs.find((o) => o.kind === 'stopper')?.value)

    // tower lamp + e-stop
    if (this.lampMats) {
      const st = snap.state
      const g = st === 'running', a = st === 'idle' || st === 'manual' || st === 'init', r = st === 'jam' || st === 'fault' || st === 'estop'
      this.lampMats.green.emissiveIntensity = g ? 2.2 : 0.05
      this.lampMats.amber.emissiveIntensity = a ? 1.6 : 0.05
      this.lampMats.red.emissiveIntensity = r ? 2.4 : 0.05
    }
    if (this.estopMat) this.estopMat.emissiveIntensity = snap.state === 'estop' ? 1.5 : 0.1

    // items
    const now = performance.now()
    const items = snap.sim?.items ?? []
    this.lastItems = items
    const seen = new Set<string>()
    for (const it of items) {
      seen.add(it.id)
      const x = it.pos_mm / 1000 - this.L / 2
      const key2 = `${it.len_mm}x${it.width_mm}x${it.height_mm}${it.color}`
      let v = this.items.get(it.id)
      if (v && v.key !== key2) { this.removeItem(it.id); v = undefined }
      if (!v) {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(it.len_mm / 1000, it.height_mm / 1000, it.width_mm / 1000),
          new THREE.MeshStandardMaterial({ color: it.color, roughness: 0.75 }))
        mesh.castShadow = mesh.receiveShadow = true
        mesh.userData.itemId = it.id
        // tape stripe on top, so boxes read as cartons
        const tape = new THREE.Mesh(new THREE.BoxGeometry(it.len_mm / 1000 * 1.001, 0.002, Math.min(0.05, it.width_mm / 4000)),
          new THREE.MeshStandardMaterial({ color: '#e7d3a8', roughness: 0.5 }))
        tape.position.y = it.height_mm / 2000 + 0.001
        mesh.add(tape)
        const label = labelSprite(it.id)
        this.itemGroup.add(mesh, label)
        v = { mesh, label, a: { t: now, x }, b: { t: now, x }, key: key2 }
        this.items.set(it.id, v)
      } else {
        v.a = { t: v.b.t, x: v.b.x }
        v.b = { t: now, x }
      }
      v.mesh.position.y = BELT_Y + it.height_mm / 2000
      v.label.position.y = BELT_Y + it.height_mm / 1000 + 0.07
    }
    for (const id of [...this.items.keys()]) if (!seen.has(id)) this.removeItem(id)
  }

  private removeItem(id: string) {
    const v = this.items.get(id)
    if (!v) return
    this.itemGroup.remove(v.mesh, v.label)
    v.mesh.geometry.dispose(); (v.mesh.material as THREE.Material).dispose()
    v.mesh.children.forEach((c) => { const m = c as THREE.Mesh; m.geometry.dispose(); (m.material as THREE.Material).dispose() })
    v.label.material.map?.dispose(); v.label.material.dispose()
    this.items.delete(id)
  }

  // ------------------------------------------------------------- static geometry
  private buildStatic(l: Layout, sensors: { name: string; pos: number; role: string }[]) {
    this.staticGroup.traverse((o) => {
      const m = o as THREE.Mesh
      m.geometry?.dispose()
      const mat = m.material as THREE.Material | undefined
      if (mat && (mat as THREE.MeshStandardMaterial).map !== this.beltTex) mat.dispose()
    })
    this.staticGroup.clear()
    this.rollers = []; this.beams = []; this.stopper = null; this.lampMats = null; this.estopMat = null
    this.L = l.length; this.W = l.width
    const L = l.length, W = l.width
    const steel = new THREE.MeshStandardMaterial({ color: '#9ca3af', metalness: 0.6, roughness: 0.4 })
    const dark = new THREE.MeshStandardMaterial({ color: '#3f3f46', metalness: 0.3, roughness: 0.6 })
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
      const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true
      this.staticGroup.add(m); return m
    }
    // side rails
    const railH = 0.08
    for (const z of [-W / 2 - 0.02, W / 2 + 0.02]) add(new THREE.BoxGeometry(L + 0.04, railH, 0.03), steel, 0, BELT_Y - 0.03, z)
    // legs
    const nLeg = Math.max(2, Math.ceil(L / 1.2) + 1)
    for (let i = 0; i < nLeg; i++) {
      const x = -L / 2 + 0.06 + (L - 0.12) * i / (nLeg - 1)
      for (const z of [-W / 2 + 0.02, W / 2 - 0.02]) add(new THREE.BoxGeometry(0.04, BELT_Y - 0.07, 0.04), dark, x, (BELT_Y - 0.07) / 2, z)
      add(new THREE.BoxGeometry(0.03, 0.03, W - 0.04), dark, x, 0.2, 0)
    }
    const roller = l.type === 'roller' || l.type === 'chain'
    if (roller) {
      const pitch = 0.1
      const n = Math.max(2, Math.floor(L / pitch))
      const geo = new THREE.CylinderGeometry(0.024, 0.024, W, 20)
      geo.rotateX(Math.PI / 2)
      const mat = new THREE.MeshStandardMaterial({ color: '#d4d4d8', metalness: 0.7, roughness: 0.3 })
      for (let i = 0; i < n; i++) {
        const r = add(geo, mat, -L / 2 + pitch / 2 + i * (L - pitch) / (n - 1), BELT_Y - 0.024, 0)
        this.rollers.push(r)
      }
    } else {
      // belt + end pulleys
      const tex = this.beltTex
      tex.repeat.set(L / 0.25, 1)
      const belt = add(new THREE.BoxGeometry(L, 0.012, W), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }), 0, BELT_Y - 0.006, 0)
      belt.userData.belt = true
      const pg = new THREE.CylinderGeometry(0.045, 0.045, W * 0.98, 24)
      pg.rotateX(Math.PI / 2)
      for (const x of [-L / 2, L / 2]) this.rollers.push(add(pg, steel, x, BELT_Y - 0.052, 0))
    }
    // drive motor (at exit end, under the frame)
    const motor = add(new THREE.CylinderGeometry(0.06, 0.06, 0.18, 24), new THREE.MeshStandardMaterial({ color: '#1d4ed8', metalness: 0.4, roughness: 0.5 }), L / 2 - 0.12, BELT_Y - 0.16, W / 2 + 0.12)
    motor.rotation.x = Math.PI / 2

    // photo-eye sensors: post on far side, reflector on near side, beam across
    for (const s of sensors) {
      const x = s.pos - L / 2
      const post = add(new THREE.BoxGeometry(0.03, 0.12, 0.03), new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.5 }), x, BELT_Y + 0.04, -W / 2 - 0.05)
      add(new THREE.BoxGeometry(0.03, 0.05, 0.01), dark, x, BELT_Y + 0.04, W / 2 + 0.045)
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.006, W + 0.1), new THREE.MeshBasicMaterial({ color: '#22c55e', transparent: true, opacity: 0.25 }))
      beam.position.set(x, BELT_Y + 0.06, 0)
      this.staticGroup.add(beam)
      const tag = labelSprite(s.name)
      tag.scale.set(0.24, 0.06, 1)
      tag.position.set(x, BELT_Y + 0.17, -W / 2 - 0.05)
      this.staticGroup.add(tag)
      this.beams.push({ name: s.name, mesh: beam, post })
    }
    // stopper at exit end
    if (l.stopper) {
      this.stopper = add(new THREE.BoxGeometry(0.03, 0.1, W * 0.8), new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.5 }), L / 2 + 0.03, BELT_Y - 0.06, 0)
    }
    // tower lamp at entry end
    const mk = (c: string) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.05, transparent: true, opacity: 0.9 })
    this.lampMats = { green: mk('#22c55e'), amber: mk('#f59e0b'), red: mk('#ef4444') }
    const lx = -L / 2 + 0.05, lz = -W / 2 - 0.12
    add(new THREE.CylinderGeometry(0.012, 0.012, 0.35, 12), dark, lx, BELT_Y + 0.1, lz)
    ;(['green', 'amber', 'red'] as const).forEach((c, i) => add(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 20), this.lampMats![c], lx, BELT_Y + 0.3 + i * 0.055, lz))
    // E-Stop box at entry end, near side
    add(new THREE.BoxGeometry(0.08, 0.08, 0.06), new THREE.MeshStandardMaterial({ color: '#facc15' }), -L / 2 + 0.1, BELT_Y + 0.0, W / 2 + 0.07)
    this.estopMat = new THREE.MeshStandardMaterial({ color: '#dc2626', emissive: '#dc2626', emissiveIntensity: 0.1 })
    const mush = add(new THREE.CylinderGeometry(0.03, 0.03, 0.025, 20), this.estopMat, -L / 2 + 0.1, BELT_Y + 0.0, W / 2 + 0.11)
    mush.rotation.x = Math.PI / 2
  }

  // ------------------------------------------------------------- interaction
  private setPointer(e: PointerEvent) {
    const r = this.renderer.domElement.getBoundingClientRect()
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
    this.ray.setFromCamera(this.pointer, this.camera)
  }
  private beltHitMm(): number | null {
    const p = new THREE.Vector3()
    if (!this.ray.ray.intersectPlane(this.beltPlane, p)) return null
    if (Math.abs(p.z) > this.W / 2 + 0.05 || Math.abs(p.x) > this.L / 2 + 0.1) return null
    return Math.round((p.x + this.L / 2) * 1000)
  }
  private onMove = (e: PointerEvent) => { this.setPointer(e); this.hoverMm = this.beltHitMm() }
  private onDown = (e: PointerEvent) => { this.down = { x: e.clientX, y: e.clientY } }
  private onUp = (e: PointerEvent) => {
    if (!this.down || Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 6) { this.down = null; return }
    this.down = null
    this.setPointer(e)
    const hits = this.ray.intersectObjects([...this.items.values()].map((v) => v.mesh), false)
    if (hits.length) { this.onPick({ kind: 'item', id: hits[0].object.userData.itemId }); return }
    const mm = this.beltHitMm()
    if (mm != null) this.onPick({ kind: 'belt', posMm: Math.max(0, Math.min(this.L * 1000, mm)) })
  }

  /** would an item of length lenMm centred at posMm overlap a current item? */
  private occupied(posMm: number, lenMm: number) {
    return this.lastItems.some((it) => Math.abs(it.pos_mm - posMm) < (it.len_mm + lenMm) / 2)
  }

  // ------------------------------------------------------------- render
  private resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight
    if (!w || !h) return
    this.renderer.setSize(w, h, false)
    this.renderer.domElement.style.width = '100%'
    this.renderer.domElement.style.height = '100%'
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop)
    const dt = Math.min(this.clock.getDelta(), 0.1)
    // belt / roller motion
    if (this.speed) {
      this.beltTex.offset.x -= (this.speed * dt) / 0.25
      for (const r of this.rollers) {
        const rad = (r.geometry as THREE.CylinderGeometry).parameters.radiusTop
        r.rotation.z -= (this.speed * dt) / rad
      }
    }
    // stopper rise/fall
    if (this.stopper) {
      const target = this.stopperOn ? BELT_Y + 0.05 : BELT_Y - 0.06
      this.stopper.position.y += (target - this.stopper.position.y) * Math.min(1, dt * 12)
    }
    // items: interpolate between last two samples, rendered slightly in the past
    const tr = performance.now() - INTERP_DELAY_MS
    for (const v of this.items.values()) {
      const span = v.b.t - v.a.t
      const k = span > 0 ? Math.max(0, Math.min(1, (tr - v.a.t) / span)) : 1
      const x = v.a.x + (v.b.x - v.a.x) * k
      v.mesh.position.x = x
      v.label.position.x = x
    }
    // ghost for place mode
    if (this.ghost && this.hoverMm != null) {
      const g = this.ghost
      this.ghostMesh.visible = true
      this.ghostMesh.scale.set(g.len / 1000, g.height / 1000, g.width / 1000)
      this.ghostMesh.position.set(this.hoverMm / 1000 - this.L / 2, BELT_Y + g.height / 2000, 0)
      ;(this.ghostMesh.material as THREE.MeshStandardMaterial).color.set(this.occupied(this.hoverMm, g.len) ? '#ef4444' : '#34d399')
    } else this.ghostMesh.visible = false
    this.controls.update()
    this.renderer.render(this.scene, this.camera)
  }
}
