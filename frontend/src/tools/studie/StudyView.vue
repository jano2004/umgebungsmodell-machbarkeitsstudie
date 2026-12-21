<script setup lang="ts">
// 3D-Ansicht der Machbarkeitsstudie. Umgebung weiß auf dem Gelände, eigenes
// Grundstück kräftig umrandet, Baukörper mit Griffen, Abstandsflächen auf das
// Gelände gelegt. Lokale Koordinaten: x Ost, y Nord, z m ü. NHN
// -> Three.js: X = x, Y = z - H, Z = -y.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { decodeF32 } from '../../geo'
import type { Scene } from '../../stores/umgebung'
import type { Baurecht, Body, Result } from '../../rules/engine'
import { corners, roofHeight, topBody, totalWallHeight, wallHeight } from '../../rules/engine'
import { largestKeller, staffelOf, underDepth, vollStoreys } from '../../rules/storeys'
import type { P } from '../../rules/geometry'
import { bodyTriangles, type GrenzKante, type Terrain, terrainUnder } from './site'

export type DrawMode = null | 'baugrenzen' | 'baulinien' | 'sperrflaechen'
export interface StudyLayers { af: boolean; nachbarn: boolean; flurstuecke: boolean; hoehenlinien: boolean; luftbild: boolean; schatten: boolean }
const props = withDefaults(defineProps<{
  scene: Scene
  hidden: string[]
  terrain: Terrain
  bodies: Body[]
  selected: string | null
  result: Result | null
  baurecht: Baurecht
  drawMode: DrawMode
  drawPts: P[]
  layers?: StudyLayers
  sectionLine?: [P, P] | null
  luftbildUrl?: string | null
  readonly?: boolean
  grenzen?: GrenzKante[]
}>(), {
  layers: () => ({ af: true, nachbarn: true, flurstuecke: true, hoehenlinien: false, luftbild: false, schatten: false }),
  sectionLine: null, luftbildUrl: null, readonly: false,
})
const emit = defineEmits<{
  (e: 'select', id: string | null): void
  (e: 'dragstart'): void
  (e: 'drag', id: string, patch: Partial<Body>): void
  (e: 'dragend'): void
  (e: 'point', p: P): void
  (e: 'finish'): void
  (e: 'luftbild', ok: boolean): void
}>()

const COL = {
  gelaende: 0xeceee8, nachbar: 0xffffff, nachbarKante: 0x8a8a8a, grenze: 0xa0a0a0, eigen: 0x000000,
  wand: 0xf4f4f4, dach: 0xb9b9b9, kante: 0x555555, gewaehlt: 0x000000,
  af: 0x8bd17c, afVerstoss: 0xd0021b, afPruefen: 0xf08c00, afBestand: 0x8fb3d9,
  baugrenze: 0x1565c0, sperr: 0x444444, zeichnen: 0x1565c0, null: 0x2e7d32,
}
const H = () => props.scene.nullpunkt.H
const T = (x: number, y: number, z: number) => new THREE.Vector3(x, z - H(), -y)

const el = ref<HTMLDivElement>()
const labelsEl = ref<HTMLDivElement>()
let renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, controls: OrbitControls
const scene3 = new THREE.Scene()
const g = { gelaende: new THREE.Group(), umgebung: new THREE.Group(), flurstuecke: new THREE.Group(), hoehenlinien: new THREE.Group(),
  koerper: new THREE.Group(), af: new THREE.Group(), griffe: new THREE.Group(), recht: new THREE.Group(), schnitt: new THREE.Group(), hoehe: new THREE.Group() }
const northEl = ref<HTMLDivElement>()
let sun: THREE.DirectionalLight
let terrainMat: THREE.MeshLambertMaterial | null = null
let luftTex: THREE.Texture | null = null
const raycaster = new THREE.Raycaster()
let frame = 0, ro: ResizeObserver
let labels: { el: HTMLDivElement; p: THREE.Vector3 }[] = []

/**
 * Gruppe leeren. Bei den Gruppen, die beim Ziehen in jedem Bild neu entstehen, werden die
 * Materialien nicht freigegeben: sonst verwirft Three.js die Shader und übersetzt sie im
 * nächsten Bild neu, das kostet je Bild spürbar Zeit. Die Materialien räumt der Browser weg.
 */
function clear(grp: THREE.Group, materials = true) {
  grp.traverse(o => { const m = o as THREE.Mesh; m.geometry?.dispose(); if (materials) (m.material as THREE.Material | undefined)?.dispose?.() })
  grp.clear()
}
function tz(x: number, y: number, fallback: number) { return props.terrain(x, y) ?? fallback }

// ------------------------------------------------------------------ Umgebung (statisch)

function buildStatic() {
  clear(g.gelaende); clear(g.umgebung); clear(g.flurstuecke); clear(g.hoehenlinien)
  const s = props.scene, t = s.gelaende, h = decodeF32(t.heights)
  const pos = new Float32Array(t.cols * t.rows * 3)
  for (let r = 0; r < t.rows; r++) for (let c = 0; c < t.cols; c++) {
    const i = (r * t.cols + c) * 3
    pos[i] = t.x0 + c * t.cell; pos[i + 1] = h[r * t.cols + c]; pos[i + 2] = -(t.y0 - r * t.cell)
  }
  const idx: number[] = []
  for (let r = 0; r < t.rows - 1; r++) for (let c = 0; c < t.cols - 1; c++) {
    const a = r * t.cols + c, b = a + 1, d = a + t.cols, e = d + 1
    idx.push(a, d, b, b, d, e)
  }
  const uv = new Float32Array(t.cols * t.rows * 2)
  const [bx0, by0, bx1, by1] = s.bbox, E = s.nullpunkt.E, N = s.nullpunkt.N
  for (let r = 0; r < t.rows; r++) for (let c = 0; c < t.cols; c++) {
    const i = r * t.cols + c
    uv[i * 2] = (t.x0 + c * t.cell + E - bx0) / (bx1 - bx0); uv[i * 2 + 1] = (t.y0 - r * t.cell + N - by0) / (by1 - by0)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  geo.setIndex(idx); geo.computeVertexNormals()
  terrainMat = new THREE.MeshLambertMaterial({ color: COL.gelaende, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 })
  const ter = new THREE.Mesh(geo, terrainMat)
  ter.userData.terrain = true; ter.receiveShadow = true
  g.gelaende.add(ter)

  for (const b of s.gebaeude) {
    if (props.hidden.includes(b.id)) continue
    for (const key of ['dach', 'wand'] as const) {
      const arr = decodeF32(b[key]); if (!arr.length) continue
      const p = new Float32Array(arr.length)
      for (let i = 0; i < arr.length; i += 3) { p[i] = arr[i]; p[i + 1] = arr[i + 2]; p[i + 2] = -arr[i + 1] }
      const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(p, 3)); bg.computeVertexNormals()
      const nm = new THREE.Mesh(bg, new THREE.MeshLambertMaterial({ color: COL.nachbar, side: THREE.DoubleSide }))
      nm.castShadow = true; nm.receiveShadow = true
      g.umgebung.add(nm)
      g.umgebung.add(new THREE.LineSegments(new THREE.EdgesGeometry(bg, 20), new THREE.LineBasicMaterial({ color: COL.nachbarKante, transparent: true, opacity: 0.7 })))
    }
  }
  for (const f of s.flurstuecke) {
    const p = new Float32Array(f.linie.length)
    for (let i = 0; i < p.length; i += 3) { p[i] = f.linie[i]; p[i + 1] = f.linie[i + 2] + (f.eigen ? 0.12 : 0.05); p[i + 2] = -f.linie[i + 1] }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(p, 3))
    const ln = new THREE.Line(lg, new THREE.LineBasicMaterial({ color: f.eigen ? COL.eigen : COL.grenze }))
    if (f.eigen) { g.umgebung.add(ln); for (const ring of f.ring) g.umgebung.add(ribbon(ring, 0.25, COL.eigen, 0.1)) }
    else g.flurstuecke.add(ln)
  }
  for (const hl of s.hoehenlinien) for (const l of hl.linien) {
    const p = new Float32Array(l.length)
    for (let i = 0; i < p.length; i += 3) { p[i] = l[i]; p[i + 1] = l[i + 2] + 0.05; p[i + 2] = -l[i + 1] }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(p, 3))
    g.hoehenlinien.add(new THREE.Line(lg, new THREE.LineBasicMaterial({ color: hl.haupt ? 0x6f7a62 : 0x9aa38f, transparent: true, opacity: hl.haupt ? 0.9 : 0.6 })))
  }
  applyLayers()
}

/** Flaches Band entlang eines Rings auf dem Gelände (kräftige Grundstücksgrenze) */
function ribbon(ring: P[], w: number, color: number, lift: number) {
  const pos: number[] = []
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i], b = ring[i + 1], d = Math.hypot(b[0] - a[0], b[1] - a[1]); if (d < 1e-6) continue
    const n: P = [-(b[1] - a[1]) / d * w / 2, (b[0] - a[0]) / d * w / 2]
    const steps = Math.max(1, Math.ceil(d / 2))
    for (let k = 0; k < steps; k++) {
      const p0: P = [a[0] + (b[0] - a[0]) * k / steps, a[1] + (b[1] - a[1]) * k / steps]
      const p1: P = [a[0] + (b[0] - a[0]) * (k + 1) / steps, a[1] + (b[1] - a[1]) * (k + 1) / steps]
      const q = [[p0[0] - n[0], p0[1] - n[1]], [p1[0] - n[0], p1[1] - n[1]], [p1[0] + n[0], p1[1] + n[1]], [p0[0] + n[0], p0[1] + n[1]]]
      const v = q.map(([x, y]) => T(x, y, tz(x, y, H()) + lift))
      for (const j of [0, 1, 2, 0, 2, 3]) pos.push(v[j].x, v[j].y, v[j].z)
    }
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  return new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }))
}

function drapedLine(pts: P[], color: number, closed: boolean, dashed = false) {
  const out: THREE.Vector3[] = []
  const list = closed ? [...pts, pts[0]] : pts
  for (let i = 0; i < list.length - 1; i++) {
    const a = list[i], b = list[i + 1], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1])))
    for (let k = 0; k < n; k++) { const x = a[0] + (b[0] - a[0]) * k / n, y = a[1] + (b[1] - a[1]) * k / n; out.push(T(x, y, tz(x, y, H()) + 0.2)) }
  }
  const last = list[list.length - 1]; out.push(T(last[0], last[1], tz(last[0], last[1], H()) + 0.2))
  const geo = new THREE.BufferGeometry().setFromPoints(out)
  const line = new THREE.Line(geo, dashed ? new THREE.LineDashedMaterial({ color, dashSize: 1, gapSize: 0.6 }) : new THREE.LineBasicMaterial({ color }))
  if (dashed) line.computeLineDistances()
  return line
}

// ------------------------------------------------------------------ Baukörper, Abstandsflächen, Griffe

function mesh(tris: [number, number, number][], color: number, userData: Record<string, unknown>, transparent = false) {
  const pos = new Float32Array(tris.length * 3)
  tris.forEach(([x, y, z], i) => { const v = T(x, y, z); pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z })
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.computeVertexNormals()
  const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, transparent, opacity: transparent ? 0.5 : 1,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }))
  m.userData = userData
  return m
}

function addLabel(text: string, p: THREE.Vector3, cls = '') {
  const d = document.createElement('div')
  d.className = 'lbl ' + cls; d.textContent = text
  labelsEl.value!.appendChild(d)
  labels.push({ el: d, p })
}
const de = (x: number, d = 2) => x.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })

function buildDynamic() {
  clear(g.koerper, false); clear(g.af, false); clear(g.griffe, false)
  labels.forEach(l => l.el.remove()); labels = []
  buildHoehe()
  const res = props.result
  const violBodies = new Set(res?.findings.filter(f => f.status === 'verstoss').flatMap(f => f.bodies ?? []) ?? [])
  for (const b of props.bodies) {
    const wh = wallHeight(b), dh = roofHeight(b)
    const tu = terrainUnder(b, props.terrain)
    const bottom = Math.min(b.nullhoehe, tu?.min ?? b.nullhoehe) - 0.3
    // mit Staffelgeschoss: Sockelkörper mit Flachdach, darauf der kleinere Staffelkörper mit dem Dach
    const st = staffelOf(b)
    const parts = st
      ? [bodyTriangles({ ...b, dach: { ...b.dach, form: 'flach' } }, bottom, wh, 0), bodyTriangles(topBody(b), b.nullhoehe + wh, totalWallHeight(b), dh)]
      : [bodyTriangles(b, bottom, wh, dh)]
    const ud = { body: b.id, handle: 'move' }
    const sel = b.id === props.selected
    const edgeCol = violBodies.has(b.id) ? COL.afVerstoss : sel ? COL.gewaehlt : COL.kante
    for (const { wand, dach } of parts) {
      const mw = mesh(wand, COL.wand, ud), md = mesh(dach, COL.dach, ud)
      mw.castShadow = md.castShadow = true
      g.koerper.add(mw, md)
      for (const m of [mw, md]) g.koerper.add(new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry, 20), new THREE.LineBasicMaterial({ color: edgeCol })))
    }
    // Keller halbtransparent, durch das Gelände sichtbar
    const kr = largestKeller(b)
    if (kr) {
      const kb: Body = { ...b, ...kr, dach: { ...b.dach, form: 'flach' } }
      const { wand, dach } = bodyTriangles(kb, b.nullhoehe - underDepth(b), 0, 0)
      for (const t of [wand, dach]) {
        const km = mesh(t, 0x6d6d6d, ud) as THREE.Mesh
        km.material = new THREE.MeshBasicMaterial({ color: 0x6d6d6d, transparent: true, opacity: 0.16, depthTest: false, depthWrite: false, side: THREE.DoubleSide })
        km.renderOrder = 4
        g.koerper.add(km)
        const kl = new THREE.LineSegments(new THREE.EdgesGeometry(km.geometry, 20), new THREE.LineBasicMaterial({ color: 0x555555, transparent: true, opacity: 0.6, depthTest: false }))
        kl.renderOrder = 4
        g.koerper.add(kl)
      }
    }
    const c = corners(b)
    // feine Geschosslinien zwischen den Vollgeschossen (nur wenn die Wandhöhe aus den Geschossen kommt)
    if (b.wandhoehe === null) {
      const vs = vollStoreys(b)
      let z = b.nullhoehe
      const ctr: P = [b.x, b.y]
      const cc = c.map(p => [p[0] + (p[0] - ctr[0]) * 0.004, p[1] + (p[1] - ctr[1]) * 0.004] as P)
      for (let i = 0; i < vs.length - 1; i++) {
        z += vs[i].hoehe
        const ln = cc.map(p => T(p[0], p[1], z)); ln.push(ln[0])
        g.koerper.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ln), new THREE.LineBasicMaterial({ color: 0x9a9a9a })))
      }
    }
    // ±0,00 als Linie um den Körper
    const zl = c.map(p => T(p[0], p[1], b.nullhoehe)); zl.push(zl[0])
    g.koerper.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(zl), new THREE.LineBasicMaterial({ color: COL.null })))
  }
  // Abstandsflächen auf dem Gelände
  if (res) for (const w of res.walls) {
    if (w.noetig <= 0) continue
    const b = props.bodies.find(x => x.id === w.body)
    const fb = b?.nullhoehe ?? H()
    const color = w.status === 'verstoss' ? COL.afVerstoss : w.status === 'nicht_geprueft' ? COL.afPruefen : w.bestand ? COL.afBestand : COL.af
    const [a, e] = [w.a, w.b], n = w.normal, d = w.noetig
    const nu = Math.min(40, Math.max(2, Math.ceil(w.laenge))), nv = Math.min(20, Math.max(2, Math.ceil(d)))
    const pos: number[] = [], idx: number[] = []
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const x = a[0] + (e[0] - a[0]) * i / nu + n[0] * d * j / nv, y = a[1] + (e[1] - a[1]) * i / nu + n[1] * d * j / nv
      const v = T(x, y, tz(x, y, fb) + 0.06); pos.push(v.x, v.y, v.z)
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const k = j * (nu + 1) + i
      idx.push(k, k + 1, k + nu + 1, k + 1, k + nu + 2, k + nu + 1)
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setIndex(idx)
    g.af.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: w.status === 'ok' ? 0.45 : 0.55, side: THREE.DoubleSide, depthWrite: false })))
    const far: P[] = [[a[0] + n[0] * d, a[1] + n[1] * d], [e[0] + n[0] * d, e[1] + n[1] * d]]
    g.af.add(drapedLine([a, e, far[1], far[0]], color === COL.af ? 0x4f9a42 : color === COL.afBestand ? 0x4a78a8 : color, true))
    const mx = (far[0][0] + far[1][0]) / 2, my = (far[0][1] + far[1][1]) / 2
    addLabel(`${de(d)} m`, T(mx, my, tz(mx, my, fb) + 0.3), w.status === 'verstoss' ? 'v' : w.status === 'nicht_geprueft' ? 'p' : '')
  }
  // Nummern der Grundstücksgrenzen zum Ausrichten, nur mit gewähltem Körper
  if (!props.readonly && props.selected) for (const k of props.grenzen ?? []) {
    const mx = (k.a[0] + k.b[0]) / 2, my = (k.a[1] + k.b[1]) / 2
    addLabel(`G${k.nr}`, T(mx, my, tz(mx, my, H()) + 0.8), 'grenze')
  }
  // Griffe am gewählten Körper
  const b = props.readonly ? null : props.bodies.find(x => x.id === props.selected)
  if (b) {
    const wh = wallHeight(b), dh = roofHeight(b), top = b.nullhoehe + wh, okTop = b.nullhoehe + totalWallHeight(b)
    const c = corners(b)
    const box = (s: number, color: number) => new THREE.Mesh(new THREE.BoxGeometry(s, s, s), new THREE.MeshBasicMaterial({ color, depthTest: false }))
    for (let i = 0; i < 4; i++) {
      const a = c[i], e = c[(i + 1) % 4], mid: P = [(a[0] + e[0]) / 2, (a[1] + e[1]) / 2]
      const h = box(0.7, 0x000000); h.position.copy(T(mid[0], mid[1], top)); h.userData = { body: b.id, handle: `side${i}` }; h.renderOrder = 10
      g.griffe.add(h)
      addLabel(de(i % 2 === 0 ? b.laenge : b.breite), T(mid[0], mid[1], top + 1.2), 'dim')
    }
    // Drehen: Kugel vor der Mitte von Wand 1 (lokal +x)
    const a = (b.drehung * Math.PI) / 180, off = b.laenge / 2 + 2.5
    const rot = new THREE.Mesh(new THREE.SphereGeometry(0.55, 16, 12), new THREE.MeshBasicMaterial({ color: 0x000000, depthTest: false }))
    rot.position.copy(T(b.x + Math.cos(a) * off, b.y + Math.sin(a) * off, top)); rot.userData = { body: b.id, handle: 'rot' }; rot.renderOrder = 10
    g.griffe.add(rot)
    const ring = new THREE.Mesh(new THREE.TorusGeometry(off, 0.05, 6, 96), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthTest: false }))
    ring.rotation.x = Math.PI / 2; ring.position.copy(T(b.x, b.y, top)); g.griffe.add(ring)
    // Wandhöhe: Kegel über der Mitte
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.1, 16), new THREE.MeshBasicMaterial({ color: 0x000000, depthTest: false }))
    cone.position.copy(T(b.x, b.y, okTop + dh + 1.2)); cone.userData = { body: b.id, handle: 'height' }; cone.renderOrder = 10
    g.griffe.add(cone)
    addLabel(`OK Wand ${de(okTop)}`, T(b.x, b.y, okTop + dh + 2.4), 'dim')
    // ±0,00: grüner Würfel an Ecke 0
    const nz = box(0.7, COL.null); nz.position.copy(T(c[0][0], c[0][1], b.nullhoehe)); nz.userData = { body: b.id, handle: 'null' }; nz.renderOrder = 10
    g.griffe.add(nz)
    addLabel(`±0,00 = ${de(b.nullhoehe)}`, T(c[0][0], c[0][1], b.nullhoehe - 1.0), 'null')
  }
}

// maximale Bebauungshöhe: durchscheinende Fläche über dem Grundstück, rot sobald ein Körper durchstößt
const hoeheMat = new THREE.MeshBasicMaterial({ color: 0xd0021b, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false })
const hoeheMatV = new THREE.MeshBasicMaterial({ color: 0xd0021b, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false })
const hoeheLine = new THREE.LineDashedMaterial({ color: 0xb0001a, dashSize: 0.8, gapSize: 0.4 })
const umgMat = new THREE.MeshBasicMaterial({ color: 0xf08c00, transparent: true, opacity: 0.08, side: THREE.DoubleSide, depthWrite: false })
const umgMatV = new THREE.MeshBasicMaterial({ color: 0xf08c00, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false })
const umgLine = new THREE.LineDashedMaterial({ color: 0xc06a00, dashSize: 0.8, gapSize: 0.4 })
function buildHoehe() {
  clear(g.hoehe, false)
  const res = props.result, own = props.scene.flurstuecke.find(f => f.eigen)
  if (!res || !own?.ring.length) return
  const ref = res.bodies.find(x => x.id === props.selected) ?? res.bodies.find(x => props.bodies.find(b => b.id === x.id)?.typ === 'haupt')
  // ohne eingetragenen Wert: höchstes Nachbarhaus (§ 34 BauGB) in Orange
  const u = ref?.gh_max_nhn == null && ref?.th_max_nhn == null ? res.umgebung : null
  const z = u ? u.first : ref?.gh_max_nhn ?? ref?.th_max_nhn
  if (z == null) return
  const over = u ? res.bodies.some(x => x.first > u.first + 0.005)
    : res.bodies.some(x => (x.gh_max_nhn !== null && x.first > x.gh_max_nhn + 0.005) || (x.th_max_nhn !== null && x.oberkante_wand > x.th_max_nhn + 0.005))
  if (u && !over) return   // Umgebungshöhe nur zeigen, wenn ein Körper darüber liegt
  const ring = own.ring[0]
  const shape = new THREE.Shape(ring.map(p => new THREE.Vector2(p[0], p[1])))
  const geo = new THREE.ShapeGeometry(shape)
  geo.rotateX(-Math.PI / 2)   // (x, y) -> (x, 0, -y)
  const m = new THREE.Mesh(geo, u ? (over ? umgMatV : umgMat) : over ? hoeheMatV : hoeheMat)
  m.position.y = z - H(); m.renderOrder = 5
  const pts = [...ring, ring[0]].map(p => T(p[0], p[1], z))
  const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), u ? umgLine : hoeheLine); ln.computeLineDistances()
  g.hoehe.add(m, ln)
  const top = own.label ?? ring[0]
  if (u) addLabel(`Umgebung: höchster First ${de(z)}${over ? ' überschritten' : ''}`, T(top[0], top[1], z + 0.6), over ? (u.verstoss ? 'v' : 'p') : 'dim')
  else addLabel(`${ref?.gh_max_nhn != null ? 'max. Gebäudehöhe' : 'max. Wandhöhe'} ${de(z)}${over ? ' überschritten' : ''}`, T(top[0], top[1], z + 0.6), over ? 'v' : 'dim')
}

function buildRecht() {
  clear(g.recht, false)
  const br = props.baurecht
  for (const r of br.baugrenzen) g.recht.add(drapedLine(r, COL.baugrenze, true, true))
  for (const l of br.baulinien) g.recht.add(drapedLine(l, COL.baugrenze, false))
  for (const r of br.sperrflaechen) g.recht.add(drapedLine(r, COL.sperr, true, true))
  if (props.drawMode && props.drawPts.length) {
    g.recht.add(drapedLine(props.drawPts, COL.zeichnen, false))
    for (const p of props.drawPts) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), new THREE.MeshBasicMaterial({ color: COL.zeichnen }))
      s.position.copy(T(p[0], p[1], tz(p[0], p[1], H()) + 0.2)); g.recht.add(s)
    }
  }
}

function buildSchnitt() {
  clear(g.schnitt, false)
  const l = props.sectionLine; if (!l) return
  g.schnitt.add(drapedLine(l, 0x000000, false, true))
  for (const [i, p] of l.entries()) {
    const m = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.4, 3), new THREE.MeshBasicMaterial({ color: 0x000000 }))
    m.position.copy(T(p[0], p[1], tz(p[0], p[1], H()) + 1)); m.rotation.x = Math.PI; g.schnitt.add(m)
    void i
  }
}

function applyLayers() {
  const L = props.layers
  g.af.visible = L.af; g.umgebung.visible = L.nachbarn; g.flurstuecke.visible = L.flurstuecke; g.hoehenlinien.visible = L.hoehenlinien
  if (sun) sun.castShadow = L.schatten
  if (terrainMat) {
    if (L.luftbild && props.luftbildUrl) {
      if (!luftTex) {
        luftTex = new THREE.TextureLoader().load(props.luftbildUrl, () => emit('luftbild', true), undefined, () => { luftTex = null; emit('luftbild', false) })
        luftTex.colorSpace = THREE.SRGBColorSpace
      }
      terrainMat.map = luftTex; terrainMat.color.set(0xffffff)
    } else { terrainMat.map = null; terrainMat.color.set(COL.gelaende) }
    terrainMat.needsUpdate = true
  }
}

/** Bild der Ansicht als PNG (für die Auswertung) */
function snapshot(): string { renderer.render(scene3, camera); return renderer.domElement.toDataURL('image/png') }

// ------------------------------------------------------------------ Kamera

function fit() {
  const own = props.scene.flurstuecke.find(f => f.eigen)
  const pts = own ? own.ring.flat() : [[-30, -30], [30, 30]] as P[]
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2
  const w = Math.max(60, (Math.max(...xs) - Math.min(...xs)) * 2.2, (Math.max(...ys) - Math.min(...ys)) * 2.2)
  const z = tz(cx, cy, H()) - H()
  controls.target.set(cx, z, -cy)
  camera.position.set(cx - w * 0.45, z + w * 0.7, -cy + w * 0.75)
  camera.near = 0.3; camera.far = 5000; camera.updateProjectionMatrix(); controls.update()
}
function top() {
  const d = camera.position.distanceTo(controls.target)
  camera.position.set(controls.target.x, controls.target.y + d, controls.target.z + 0.01); controls.update()
}
defineExpose({ fit, top, snapshot })

// ------------------------------------------------------------------ Interaktion

interface Drag {
  kind: string; id: string; plane: THREE.Plane; start: THREE.Vector3; body: Body; startAngle: number; moved: boolean
}
let drag: Drag | null = null
let downAt = { x: 0, y: 0 }

function ray(ev: PointerEvent | MouseEvent) {
  const r = renderer.domElement.getBoundingClientRect()
  raycaster.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), camera)
}
function hitHandle(): THREE.Intersection | null {
  const h = raycaster.intersectObjects(g.griffe.children, false).find(i => i.object.userData.handle)
  if (h) return h
  return raycaster.intersectObjects(g.koerper.children, false).find(i => i.object.type === 'Mesh' && i.object.userData.body) ?? null
}
const cursorFor: Record<string, string> = { move: 'move', rot: 'grab', height: 'ns-resize', null: 'ns-resize' }

function onDown(ev: PointerEvent) {
  downAt = { x: ev.clientX, y: ev.clientY }
  if (ev.button !== 0 || props.drawMode || props.readonly) return
  ray(ev)
  const hit = hitHandle()
  if (!hit) return
  const id = hit.object.userData.body as string, kind = hit.object.userData.handle as string
  const body = props.bodies.find(b => b.id === id); if (!body) return
  if (id !== props.selected) emit('select', id)
  let plane: THREE.Plane
  if (kind === 'height' || kind === 'null') {
    const n = new THREE.Vector3().subVectors(camera.position, hit.point); n.y = 0
    if (n.lengthSq() < 1e-6) n.set(0, 0, 1)
    plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n.normalize(), hit.point)
  } else plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -hit.point.y)
  const start = hit.point.clone()
  drag = { kind, id, plane, start, body: JSON.parse(JSON.stringify(body)), moved: false,
    startAngle: Math.atan2(-start.z - body.y, start.x - body.x) }
  controls.enabled = false
  renderer.domElement.setPointerCapture(ev.pointerId)
  emit('dragstart')
}

const snap = (v: number, s: number) => Math.round(v / s) * s
const r2 = (v: number) => Math.round(v * 100) / 100

function onMove(ev: PointerEvent) {
  ray(ev)
  if (!drag) {
    if (props.drawMode) { renderer.domElement.style.cursor = 'crosshair'; return }
    if (ev.buttons || props.readonly) return
    const h = hitHandle()
    const k = h?.object.userData.handle as string | undefined
    renderer.domElement.style.cursor = k ? (k.startsWith('side') ? 'ew-resize' : cursorFor[k] ?? 'pointer') : ''
    return
  }
  const p = new THREE.Vector3()
  if (!raycaster.ray.intersectPlane(drag.plane, p)) return
  drag.moved = true
  const b0 = drag.body
  const dx = p.x - drag.start.x, dy = -(p.z - drag.start.z), dz = p.y - drag.start.y
  const a = (b0.drehung * Math.PI) / 180, ux: P = [Math.cos(a), Math.sin(a)], uy: P = [-Math.sin(a), Math.cos(a)]
  let patch: Partial<Body> = {}
  if (drag.kind === 'move') {
    let mx = dx, my = dy
    if (ev.shiftKey) {   // Achsensperre entlang der Körperachsen
      const du = mx * ux[0] + my * ux[1], dv = mx * uy[0] + my * uy[1]
      if (Math.abs(du) >= Math.abs(dv)) { mx = ux[0] * du; my = ux[1] * du } else { mx = uy[0] * dv; my = uy[1] * dv }
    }
    patch = { x: r2(snap(b0.x + mx, 0.05)), y: r2(snap(b0.y + my, 0.05)) }
  } else if (drag.kind.startsWith('side')) {
    const i = Number(drag.kind.slice(4))
    const n: P = i === 0 ? [-uy[0], -uy[1]] : i === 1 ? ux : i === 2 ? uy : [-ux[0], -ux[1]]
    const delta = dx * n[0] + dy * n[1]
    const key = i % 2 === 0 ? 'breite' : 'laenge'
    const v = r2(Math.max(1, snap(b0[key] + delta, 0.05)))
    const real = v - b0[key]
    patch = { [key]: v, x: r2(b0.x + n[0] * real / 2), y: r2(b0.y + n[1] * real / 2) }
  } else if (drag.kind === 'rot') {
    const ang = Math.atan2(-p.z - b0.y, p.x - b0.x)
    let deg = b0.drehung + ((ang - drag.startAngle) * 180) / Math.PI
    deg = snap(deg, ev.shiftKey ? 15 : 1)
    patch = { drehung: ((deg % 360) + 360) % 360 }
  } else if (drag.kind === 'height') {
    patch = { wandhoehe: r2(Math.max(1, snap(wallHeight(b0) + dz, 0.05))) }
  } else if (drag.kind === 'null') {
    patch = { nullhoehe: r2(b0.nullhoehe + dz) }
  }
  emit('drag', drag.id, patch)
}
function onUp(ev: PointerEvent) {
  if (drag) {
    renderer.domElement.releasePointerCapture(ev.pointerId)
    controls.enabled = true
    drag = null
    emit('dragend')
    return
  }
  if (Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y) > 4 || ev.button !== 0) return
  ray(ev)
  if (props.drawMode) {
    const hit = raycaster.intersectObjects(g.gelaende.children, false)[0]
    if (hit) emit('point', [r2(hit.point.x), r2(-hit.point.z)])
    return
  }
  if (!props.readonly && !hitHandle()) emit('select', null)
}
function onDbl() { if (props.drawMode) emit('finish') }

function updateLabels() {
  if (!labels.length) return
  const w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight
  const v = new THREE.Vector3()
  for (const l of labels) {
    v.copy(l.p).project(camera)
    const off = v.z > 1 || v.x < -1.1 || v.x > 1.1 || v.y < -1.1 || v.y > 1.1
    l.el.style.display = off ? 'none' : ''
    if (!off) l.el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -50%)`
  }
}

onMounted(() => {
  const host = el.value!
  renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(window.devicePixelRatio)
  renderer.setClearColor(0xffffff)
  host.appendChild(renderer.domElement)
  camera = new THREE.PerspectiveCamera(40, 1, 0.3, 5000)
  controls = new OrbitControls(camera, renderer.domElement)
  controls.maxPolarAngle = Math.PI * 0.49
  scene3.add(new THREE.HemisphereLight(0xffffff, 0x9a9a9a, 1.7))
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap
  // Sonne schematisch aus Südwesten, kein Datum
  sun = new THREE.DirectionalLight(0xffffff, 1.3); sun.position.set(-160, 220, 160)
  const sc = sun.shadow.camera as THREE.OrthographicCamera
  sc.left = -180; sc.right = 180; sc.top = 180; sc.bottom = -180; sc.near = 1; sc.far = 800
  sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0005
  scene3.add(sun, sun.target)
  Object.values(g).forEach(x => scene3.add(x))
  ro = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = host
    renderer.setSize(w, h); camera.aspect = w / Math.max(h, 1); camera.updateProjectionMatrix()
  })
  ro.observe(host)
  const c = renderer.domElement
  c.addEventListener('pointerdown', onDown)
  c.addEventListener('pointermove', onMove)
  c.addEventListener('pointerup', onUp)
  c.addEventListener('dblclick', onDbl)
  const loop = () => {
    frame = requestAnimationFrame(loop); controls.update(); renderer.render(scene3, camera); updateLabels()
    if (northEl.value) northEl.value.style.transform = `rotate(${controls.getAzimuthalAngle()}rad)`
  }
  loop()
  buildStatic(); buildDynamic(); buildRecht(); buildSchnitt(); fit()
})
onBeforeUnmount(() => { cancelAnimationFrame(frame); ro?.disconnect(); Object.values(g).forEach(x => clear(x)); renderer?.dispose() })

watch(() => props.scene, () => { buildStatic(); buildDynamic(); buildRecht(); fit() })
watch(() => props.hidden, buildStatic)
watch(() => [props.result, props.selected, props.bodies], buildDynamic)
watch(() => [props.baurecht, props.drawPts, props.drawMode], buildRecht, { deep: true })
watch(() => props.sectionLine, buildSchnitt)
watch(() => ({ ...props.layers }), applyLayers)
</script>

<template>
  <div ref="el" class="view"><div ref="labelsEl" class="labels" />
    <div class="north" title="Norden"><div ref="northEl" class="arrow"><span>N</span></div></div>
  </div>
</template>

<style scoped>
.view { position: relative; width: 100%; height: 100%; overflow: hidden; }
.north { position: absolute; right: 10px; top: 10px; width: 34px; height: 34px; border: 1px solid #000; border-radius: 50%;
  background: rgba(255,255,255,.9); z-index: 3; pointer-events: none; }
.arrow { position: relative; width: 100%; height: 100%; display: flex; justify-content: center; }
.arrow span { font-size: 10px; font-weight: 700; margin-top: 1px; }
.arrow::after { content: ''; position: absolute; left: 50%; top: 13px; margin-left: -4px; border: 4px solid transparent; border-bottom: 13px solid #000; }
.labels { position: absolute; inset: 0; pointer-events: none; z-index: 2; }
.labels :deep(.lbl) { position: absolute; left: 0; top: 0; background: rgba(255, 255, 255, .9); border: 1px solid #4f9a42;
  padding: 0 4px; font-size: 10px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.labels :deep(.lbl.v) { border-color: var(--violation); color: var(--violation); font-weight: 600; }
.labels :deep(.lbl.p) { border-color: var(--check); }
.labels :deep(.lbl.dim) { border-color: #000; }
.labels :deep(.lbl.grenze) { border-color: #000; background: #000; color: #fff; font-weight: 600; }
.labels :deep(.lbl.null) { border-color: var(--ok); color: var(--ok); }
</style>
