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
/** a configurable component in edit mode */
export type Pick = { kind: 'module' | 'sensor' | 'motor' | 'actuator' | 'handle'; id: string }
type Layout = {
  length: number; width: number; type: string; sensors: string; stopper: string | null; lamp: string | null
  motor: string | null; estop: string | null
}
const SEL_COLOR = '#a78bfa'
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
  /** edit mode: component clicked (null = empty space) */
  onSelect: (p: Pick | null) => void = () => {}
  /** edit mode: sensor position / conveyor length / width dragged (mm); done=true on release */
  onDrag: (p: Pick, mm: number, done: boolean) => void = () => {}
  /** edit mode with `armed`: belt clicked at posMm to place a new component */
  onPlace: (posMm: number) => void = () => {}
  armed = false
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
  private editMode = false
  private selected: Pick | null = null
  private selBox = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(SEL_COLOR))
  private handles = new THREE.Group()
  private pickables: THREE.Object3D[] = []
  private drag: { pick: Pick; mm: number; moved: boolean } | null = null
  private dragLabel: THREE.Sprite | null = null
  private dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(BELT_Y + 0.04))
  private ghostFrame: THREE.Mesh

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
    this.ghostFrame = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: SEL_COLOR, transparent: true, opacity: 0.18, depthWrite: false }))
    this.ghostFrame.visible = false
    this.selBox.visible = false
    this.scene.add(this.ghostFrame, this.selBox, this.handles)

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

  setEditMode(on: boolean) {
    this.editMode = on
    this.handles.visible = on
    if (!on) { this.setSelected(null); this.armed = false }
    this.renderer.domElement.style.cursor = ''
  }

  setSelected(p: Pick | null) {
    this.selected = p
    this.updateSelBox()
  }

  private updateSelBox() {
    const p = this.selected
    if (!p || !this.editMode) { this.selBox.visible = false; return }
    const box = new THREE.Box3()
    for (const o of this.pickables) {
      const q = o.userData.pick as Pick
      if (q.kind === p.kind && q.id === p.id) box.expandByObject(o)
    }
    if (box.isEmpty()) { this.selBox.visible = false; return }
    box.expandByScalar(0.015)
    this.selBox.box.copy(box)
    this.selBox.visible = true
  }

  /** client (page) coordinates of a component's centre - used by UI tests / tooltips */
  screenOf(p: Pick): { x: number; y: number } | null {
    const box = new THREE.Box3()
    const objs = p.kind === 'handle' ? this.handles.children.filter((o) => (o.userData.pick as Pick).id === p.id) : this.pickables.filter((o) => {
      const q = o.userData.pick as Pick; return q.kind === p.kind && q.id === p.id && !(o as THREE.Sprite).isSprite
    })
    const post = objs.find((o) => o.userData.posMm != null)   // sensors: the post you grab
    if (post) objs.splice(0, objs.length, post)
    objs.forEach((o) => box.expandByObject(o))
    if (box.isEmpty()) return null
    const v = box.getCenter(new THREE.Vector3()).project(this.camera)
    const r = this.renderer.domElement.getBoundingClientRect()
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height }
  }
  /** client coordinates of a point on the belt (mm from the entry end) */
  screenOfBelt(posMm: number): { x: number; y: number } {
    const v = new THREE.Vector3(posMm / 1000 - this.L / 2, BELT_Y, 0).project(this.camera)
    const r = this.renderer.domElement.getBoundingClientRect()
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height }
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
      stopper: snap.outputs.find((o) => o.kind === 'stopper')?.name ?? null,
      lamp: snap.outputs.find((o) => o.kind === 'lamp')?.name ?? null,
      motor: snap.motors[0]?.name ?? null,
      estop: snap.sensors.find((s) => s.role === 'estop')?.name ?? null,
    }
    const key = JSON.stringify(layout)
    if (key !== this.layoutKey) {
      this.layoutKey = key
      this.buildStatic(layout, positional.map((s) => ({ name: s.name, pos: s.position_mm! / 1000, role: s.role })))
      if (!this.viewed) { this.viewed = true; this.resetView() }
      this.updateSelBox()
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
    this.pickables = []
    const tag = <T extends THREE.Object3D>(o: T, kind: Pick['kind'], id: string): T => {
      o.userData.pick = { kind, id }; this.pickables.push(o); return o
    }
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
    for (const z of [-W / 2 - 0.02, W / 2 + 0.02]) tag(add(new THREE.BoxGeometry(L + 0.04, railH, 0.03), steel, 0, BELT_Y - 0.03, z), 'module', 'module')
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
        this.rollers.push(tag(r, 'module', 'module'))
      }
    } else {
      // belt + end pulleys
      const tex = this.beltTex
      tex.repeat.set(L / 0.25, 1)
      const belt = add(new THREE.BoxGeometry(L, 0.012, W), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9 }), 0, BELT_Y - 0.006, 0)
      belt.userData.belt = true
      tag(belt, 'module', 'module')
      const pg = new THREE.CylinderGeometry(0.045, 0.045, W * 0.98, 24)
      pg.rotateX(Math.PI / 2)
      for (const x of [-L / 2, L / 2]) this.rollers.push(add(pg, steel, x, BELT_Y - 0.052, 0))
    }
    // drive motor (at exit end, under the frame)
    const motor = add(new THREE.CylinderGeometry(0.06, 0.06, 0.18, 24), new THREE.MeshStandardMaterial({ color: '#1d4ed8', metalness: 0.4, roughness: 0.5 }), L / 2 - 0.12, BELT_Y - 0.16, W / 2 + 0.12)
    motor.rotation.x = Math.PI / 2
    if (l.motor) tag(motor, 'motor', l.motor)

    // photo-eye sensors: post on far side, reflector on near side, beam across
    for (const s of sensors) {
      const x = s.pos - L / 2
      const posMm = Math.round(s.pos * 1000)
      const post = tag(add(new THREE.BoxGeometry(0.03, 0.12, 0.03), new THREE.MeshStandardMaterial({ color: '#facc15', roughness: 0.5 }), x, BELT_Y + 0.04, -W / 2 - 0.05), 'sensor', s.name)
      tag(add(new THREE.BoxGeometry(0.03, 0.05, 0.01), dark, x, BELT_Y + 0.04, W / 2 + 0.045), 'sensor', s.name)
      const beam = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.006, W + 0.1), new THREE.MeshBasicMaterial({ color: '#22c55e', transparent: true, opacity: 0.25 }))
      beam.position.set(x, BELT_Y + 0.06, 0)
      beam.userData.pick = { kind: 'sensor', id: s.name }   // moves with the sensor, not clickable
      this.staticGroup.add(beam)
      const nameTag = labelSprite(s.name)
      nameTag.scale.set(0.24, 0.06, 1)
      nameTag.position.set(x, BELT_Y + 0.17, -W / 2 - 0.05)
      tag(nameTag, 'sensor', s.name)
      post.userData.posMm = posMm
      nameTag.userData.posMm = posMm
      this.staticGroup.add(nameTag)
      this.beams.push({ name: s.name, mesh: beam, post })
    }
    // stopper at exit end
    if (l.stopper) {
      this.stopper = tag(add(new THREE.BoxGeometry(0.03, 0.1, W * 0.8), new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.5 }), L / 2 + 0.03, BELT_Y - 0.06, 0), 'actuator', l.stopper)
    }
    // tower lamp at entry end
    const mk = (c: string) => new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.05, transparent: true, opacity: 0.9 })
    this.lampMats = { green: mk('#22c55e'), amber: mk('#f59e0b'), red: mk('#ef4444') }
    const lx = -L / 2 + 0.05, lz = -W / 2 - 0.12
    const lampPick: [Pick['kind'], string] = l.lamp ? ['actuator', l.lamp] : ['module', 'module']
    tag(add(new THREE.CylinderGeometry(0.012, 0.012, 0.35, 12), dark, lx, BELT_Y + 0.1, lz), ...lampPick)
    ;(['green', 'amber', 'red'] as const).forEach((c, i) => tag(add(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 20), this.lampMats![c], lx, BELT_Y + 0.3 + i * 0.055, lz), ...lampPick))
    // E-Stop box at entry end, near side
    const esPick: [Pick['kind'], string] = l.estop ? ['sensor', l.estop] : ['module', 'module']
    tag(add(new THREE.BoxGeometry(0.08, 0.08, 0.06), new THREE.MeshStandardMaterial({ color: '#facc15' }), -L / 2 + 0.1, BELT_Y + 0.0, W / 2 + 0.07), ...esPick)
    this.estopMat = new THREE.MeshStandardMaterial({ color: '#dc2626', emissive: '#dc2626', emissiveIntensity: 0.1 })
    const mush = tag(add(new THREE.CylinderGeometry(0.03, 0.03, 0.025, 20), this.estopMat, -L / 2 + 0.1, BELT_Y + 0.0, W / 2 + 0.11), ...esPick)
    mush.rotation.x = Math.PI / 2
    // legs/cross bars are part of the frame too
    this.staticGroup.children.forEach((o) => { if (!o.userData.pick && (o as THREE.Mesh).isMesh && o.position.y < BELT_Y - 0.1) tag(o, 'module', 'module') })
    this.buildHandles(L, W)
  }

  private buildHandles(L: number, W: number) {
    this.handles.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose?.() })
    this.handles.clear()
    const mat = () => new THREE.MeshStandardMaterial({ color: SEL_COLOR, emissive: SEL_COLOR, emissiveIntensity: 0.6 })
    const cone = new THREE.ConeGeometry(0.035, 0.09, 20)
    const len = new THREE.Mesh(cone, mat())
    len.rotation.z = -Math.PI / 2
    len.position.set(L / 2 + 0.14, BELT_Y, 0)
    len.userData.pick = { kind: 'handle', id: 'length' }
    const wid = new THREE.Mesh(cone.clone(), mat())
    wid.rotation.x = Math.PI / 2
    wid.position.set(0, BELT_Y, W / 2 + 0.2)
    wid.userData.pick = { kind: 'handle', id: 'width' }
    this.handles.add(len, wid)
    this.handles.visible = this.editMode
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
  private hitPick(): THREE.Object3D | null {
    const targets = this.editMode ? [...this.handles.children, ...this.pickables] : []
    const hits = this.ray.intersectObjects(targets, false)
    return hits.length ? hits[0].object : null
  }
  private planeHit(): THREE.Vector3 | null {
    const p = new THREE.Vector3()
    return this.ray.ray.intersectPlane(this.dragPlane, p) ? p : null
  }
  private showDragLabel(text: string, x: number, y: number, z: number) {
    if (this.dragLabel) { this.scene.remove(this.dragLabel); this.dragLabel.material.map?.dispose(); this.dragLabel.material.dispose() }
    this.dragLabel = labelSprite(text)
    this.dragLabel.position.set(x, y, z)
    this.scene.add(this.dragLabel)
  }
  private hideDragLabel() {
    if (this.dragLabel) { this.scene.remove(this.dragLabel); this.dragLabel.material.map?.dispose(); this.dragLabel.material.dispose(); this.dragLabel = null }
  }
  private onMove = (e: PointerEvent) => {
    this.setPointer(e)
    this.hoverMm = this.beltHitMm()
    const d = this.drag
    if (!d) {
      if (this.editMode) {
        const o = this.hitPick()
        const k = (o?.userData.pick as Pick | undefined)?.kind
        this.renderer.domElement.style.cursor = this.armed ? 'crosshair' : k === 'handle' || (k === 'sensor' && o?.userData.posMm != null) ? 'grab' : k ? 'pointer' : ''
      }
      return
    }
    const p = this.planeHit()
    if (!p) return
    const r10 = (v: number) => Math.round(v / 10) * 10
    if (d.pick.kind === 'sensor') {
      const mm = Math.max(0, Math.min(this.L * 1000, r10((p.x + this.L / 2) * 1000)))
      const x = mm / 1000 - this.L / 2
      this.staticGroup.children.forEach((o) => {
        const q = o.userData.pick as Pick | undefined
        if (q?.kind === 'sensor' && q.id === d.pick.id) o.position.x = x
      })
      d.moved ||= mm !== d.mm
      d.mm = mm
      this.showDragLabel(`${d.pick.id} · ${mm} mm`, x, BELT_Y + 0.3, -this.W / 2 - 0.05)
    } else if (d.pick.id === 'length') {
      const mm = Math.max(300, Math.min(12000, r10((p.x - 0.14 + this.L / 2) * 1000)))
      const end = -this.L / 2 + mm / 1000
      this.handles.children[0].position.x = end + 0.14
      this.ghostFrame.visible = true
      this.ghostFrame.scale.set(mm / 1000, 0.02, this.W)
      this.ghostFrame.position.set(-this.L / 2 + mm / 2000, BELT_Y + 0.01, 0)
      d.moved ||= mm !== d.mm
      d.mm = mm
      this.showDragLabel(`L ${mm} mm`, end, BELT_Y + 0.25, 0)
    } else {
      const mm = Math.max(200, Math.min(2000, r10(Math.abs(p.z - 0.2) * 2000)))
      this.handles.children[1].position.z = mm / 2000 + 0.2
      this.ghostFrame.visible = true
      this.ghostFrame.scale.set(this.L, 0.02, mm / 1000)
      this.ghostFrame.position.set(0, BELT_Y + 0.01, 0)
      d.moved ||= mm !== d.mm
      d.mm = mm
      this.showDragLabel(`W ${mm} mm`, 0, BELT_Y + 0.25, mm / 2000 + 0.2)
    }
    this.onDrag(d.pick, d.mm, false)
  }
  private onDown = (e: PointerEvent) => {
    this.down = { x: e.clientX, y: e.clientY }
    if (!this.editMode || this.armed || e.button !== 0) return
    this.setPointer(e)
    const o = this.hitPick()
    const pick = o?.userData.pick as Pick | undefined
    if (!pick) return
    const draggable = pick.kind === 'handle' || (pick.kind === 'sensor' && o!.userData.posMm != null)
    if (!draggable) return
    const mm = pick.kind === 'sensor' ? o!.userData.posMm : pick.id === 'length' ? Math.round(this.L * 1000) : Math.round(this.W * 1000)
    this.drag = { pick, mm, moved: false }
    this.controls.enabled = false
    this.renderer.domElement.setPointerCapture(e.pointerId)
    this.renderer.domElement.style.cursor = 'grabbing'
  }
  private onUp = (e: PointerEvent) => {
    const d = this.drag
    if (d) {
      this.drag = null
      this.controls.enabled = true
      this.ghostFrame.visible = false
      this.hideDragLabel()
      this.renderer.domElement.style.cursor = ''
      if (d.moved) { this.down = null; this.onDrag(d.pick, d.mm, true); return }
    }
    if (!this.down || Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) > 6) { this.down = null; return }
    this.down = null
    this.setPointer(e)
    if (this.editMode) {
      if (this.armed) {
        const mm = this.beltHitMm()
        if (mm != null) this.onPlace(Math.round(Math.max(0, Math.min(this.L * 1000, mm)) / 10) * 10)
        return
      }
      const o = this.hitPick()
      const pick = (o?.userData.pick as Pick | undefined) ?? null
      this.onSelect(pick && pick.kind !== 'handle' ? pick : pick ? { kind: 'module', id: 'module' } : null)
      return
    }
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
    if (this.editMode && this.armed && this.hoverMm != null) {
      this.ghostMesh.visible = true
      this.ghostMesh.scale.set(0.03, 0.15, this.W + 0.1)
      this.ghostMesh.position.set(Math.round(this.hoverMm / 10) * 10 / 1000 - this.L / 2, BELT_Y + 0.06, 0)
      ;(this.ghostMesh.material as THREE.MeshStandardMaterial).color.set(SEL_COLOR)
    } else if (this.ghost && this.hoverMm != null && !this.editMode) {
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
