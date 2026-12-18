<script setup lang="ts">
// Gemeinsame 3D-Darstellung (Three.js). Lokale Koordinaten aus der Szene:
// x = Ost, y = Nord, z = Höhe -> Three.js: X = x, Y = z, Z = -y.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { decodeF32 } from '../geo'
import type { Scene, SceneBuilding } from '../stores/umgebung'

const props = defineProps<{
  scene: Scene | null
  hidden: string[]
  layers: { gelaende: boolean; gebaeude: boolean; flurstuecke: boolean; hoehenlinien: boolean }
}>()
const emit = defineEmits<{ (e: 'pick', id: string): void }>()

const COL = { gelaende: 0x9ccc65, dach: 0xc62828, pruefen: 0xf08c00, wand: 0xe6e6e6, grenze: 0xd0021b,
  eigen: 0x000000, hl: 0x7a8f63, hlHaupt: 0x4e5f3d }

const el = ref<HTMLDivElement>()
const hover = ref<{ x: number; y: number; b: SceneBuilding } | null>(null)
let renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, controls: OrbitControls
const scene3 = new THREE.Scene()
const groups = { gelaende: new THREE.Group(), gebaeude: new THREE.Group(), flurstuecke: new THREE.Group(), hoehenlinien: new THREE.Group() }
const byId = new Map<string, THREE.Group>()
const raycaster = new THREE.Raycaster()
let frame = 0, ro: ResizeObserver

function toThree(arr: Float32Array): Float32Array {
  const out = new Float32Array(arr.length)
  for (let i = 0; i < arr.length; i += 3) { out[i] = arr[i]; out[i + 1] = arr[i + 2]; out[i + 2] = -arr[i + 1] }
  return out
}
function clear(g: THREE.Group) {
  g.traverse(o => { const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose?.() })
  g.clear()
}

function buildTerrain(s: Scene) {
  const t = s.gelaende, h = decodeF32(t.heights)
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
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  g.setIndex(idx); g.computeVertexNormals()
  groups.gelaende.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: COL.gelaende, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })))
}

function buildBuildings(s: Scene) {
  byId.clear()
  for (const b of s.gebaeude) {
    const grp = new THREE.Group(); grp.userData.id = b.id
    for (const [key, color] of [['dach', b.pruefen ? COL.pruefen : COL.dach], ['wand', COL.wand]] as const) {
      const arr = decodeF32(b[key])
      if (!arr.length) continue
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(toThree(arr), 3))
      g.computeVertexNormals()
      const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide, transparent: true }))
      m.userData.id = b.id
      grp.add(m)
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(g, 20), new THREE.LineBasicMaterial({ color: 0x555555, transparent: true, opacity: 0.6 }))
      grp.add(edges)
    }
    byId.set(b.id, grp)
    groups.gebaeude.add(grp)
  }
  applyHidden()
}

function lines(pts: number[], color: number, opacity = 1) {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(toThree(new Float32Array(pts)), 3))
  return new THREE.Line(g, new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }))
}

function build() {
  Object.values(groups).forEach(clear)
  const s = props.scene
  if (!s) return
  buildTerrain(s)
  buildBuildings(s)
  for (const p of s.flurstuecke) groups.flurstuecke.add(lines(p.linie, p.eigen ? COL.eigen : COL.grenze))
  for (const hl of s.hoehenlinien) for (const l of hl.linien) groups.hoehenlinien.add(lines(l, hl.haupt ? COL.hlHaupt : COL.hl, hl.haupt ? 0.9 : 0.5))
  applyLayers()
  fit()
}

function applyHidden() {
  for (const [id, grp] of byId) {
    const off = props.hidden.includes(id)
    grp.traverse(o => {
      const mat = (o as THREE.Mesh).material as THREE.Material & { opacity: number } | undefined
      if (mat) { mat.opacity = off ? 0.15 : (o.type === 'LineSegments' ? 0.6 : 1); mat.depthWrite = !off }
    })
  }
}
function applyLayers() { for (const k of Object.keys(groups) as (keyof typeof groups)[]) groups[k].visible = props.layers[k] }

function fit() {
  const s = props.scene
  if (!s) return
  const w = s.bbox[2] - s.bbox[0], hgt = s.statistik.gelaende_max - s.nullpunkt.H
  const cx = (s.bbox[0] + s.bbox[2]) / 2 - s.nullpunkt.E, cy = (s.bbox[1] + s.bbox[3]) / 2 - s.nullpunkt.N
  controls.target.set(cx, hgt / 2, -cy)
  camera.position.set(cx - w * 0.7, hgt + w * 0.85, -cy + w * 1.0)
  camera.near = 0.5; camera.far = w * 20; camera.updateProjectionMatrix()
  controls.update()
}
function top() {
  const s = props.scene
  if (!s) return
  const w = s.bbox[2] - s.bbox[0]
  camera.position.set(controls.target.x, w * 1.3, controls.target.z + 0.01)
  controls.update()
}
defineExpose({ fit, top })

function pickAt(ev: MouseEvent): SceneBuilding | null {
  const r = renderer.domElement.getBoundingClientRect()
  const p = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1)
  raycaster.setFromCamera(p, camera)
  const hit = raycaster.intersectObjects(groups.gebaeude.children, true).find(h => h.object.type === 'Mesh')
  const id = hit?.object.userData.id as string | undefined
  return id ? props.scene!.gebaeude.find(b => b.id === id) ?? null : null
}
let downAt = { x: 0, y: 0 }
function onDown(ev: PointerEvent) { downAt = { x: ev.clientX, y: ev.clientY } }
function onUp(ev: PointerEvent) {
  if (Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y) > 4 || !props.layers.gebaeude) return
  const b = pickAt(ev)
  if (b) emit('pick', b.id)
}
function onMove(ev: PointerEvent) {
  if (ev.buttons || !props.scene || !props.layers.gebaeude) { hover.value = null; return }
  const b = pickAt(ev)
  const r = renderer.domElement.getBoundingClientRect()
  hover.value = b ? { x: ev.clientX - r.left, y: ev.clientY - r.top, b } : null
}

onMounted(() => {
  const host = el.value!
  renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true })
  renderer.setPixelRatio(window.devicePixelRatio)
  renderer.setClearColor(0xffffff)
  host.appendChild(renderer.domElement)
  camera = new THREE.PerspectiveCamera(40, 1, 0.5, 10000)
  controls = new OrbitControls(camera, renderer.domElement)
  controls.maxPolarAngle = Math.PI * 0.49
  scene3.add(new THREE.HemisphereLight(0xffffff, 0x8a8a8a, 1.6))
  const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(-200, 400, 150); scene3.add(sun)
  Object.values(groups).forEach(g => scene3.add(g))
  ro = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = host
    renderer.setSize(w, h); camera.aspect = w / Math.max(h, 1); camera.updateProjectionMatrix()
  })
  ro.observe(host)
  renderer.domElement.addEventListener('pointerdown', onDown)
  renderer.domElement.addEventListener('pointerup', onUp)
  renderer.domElement.addEventListener('pointermove', onMove)
  renderer.domElement.addEventListener('pointerleave', () => (hover.value = null))
  const loop = () => { frame = requestAnimationFrame(loop); controls.update(); renderer.render(scene3, camera) }
  loop()
  build()
})
onBeforeUnmount(() => { cancelAnimationFrame(frame); ro?.disconnect(); Object.values(groups).forEach(clear); renderer?.dispose() })

watch(() => props.scene, build)
watch(() => props.hidden, applyHidden)
watch(() => ({ ...props.layers }), applyLayers)
</script>

<template>
  <div ref="el" class="view">
    <div v-if="hover" class="tip" :style="{ left: hover.x + 14 + 'px', top: hover.y + 10 + 'px' }">
      <strong>{{ hover.b.adresse || hover.b.funktion || 'Gebäude' }}</strong><br />
      First {{ hover.b.first.toLocaleString('de-DE', { minimumFractionDigits: 2 }) }} · Traufe
      {{ hover.b.traufe.toLocaleString('de-DE', { minimumFractionDigits: 2 }) }} m ü. NHN<br />
      Höhe über Gelände {{ hover.b.hoehe_ueber_gelaende.toLocaleString('de-DE', { minimumFractionDigits: 2 }) }} m<br />
      <span v-if="hover.b.pruefen" class="warn">Dachhöhe: {{ hover.b.dachquelle }} – vor Verwendung prüfen</span>
      <span v-else class="muted">Dachhöhe: {{ hover.b.dachquelle }}</span><br />
      <span class="muted">{{ hidden.includes(hover.b.id) ? 'Klick: einblenden' : 'Klick: ausblenden' }}</span>
    </div>
  </div>
</template>

<style scoped>
.view { position: relative; width: 100%; height: 100%; overflow: hidden; }
.tip { position: absolute; pointer-events: none; background: #fff; border: 1px solid #000; padding: 5px 8px; font-size: 11px;
  line-height: 1.45; white-space: nowrap; z-index: 2; }
.warn { color: var(--check); font-weight: 600; }
</style>
