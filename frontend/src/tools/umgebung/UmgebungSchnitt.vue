<script setup lang="ts">
// Schnitt entlang einer gezeichneten Linie oder Ansicht von N/O/S/W für das Umgebungsmodell.
// Nutzt die Geometrie der Studie (elevation.ts, section.ts): Geschnittenes kräftig, Hintergrund blass.
// Verschieben mit der Maus, Zoomen mit dem Mausrad, Export als DXF.
import { computed, onBeforeUnmount, onMounted, ref, toRaw } from 'vue'
import type { Scene } from '../../stores/umgebung'
import type { P } from '../../rules/geometry'
import { terrainSampler } from '../studie/site'
import { at, cutRing, type Frame, sectionFrame } from '../studie/section'
import { cutMesh, neighbourMeshes, projectNeighbours, terrainStrips, viewDir, viewSvg, visibleEdges, type VTri } from '../studie/elevation'

export type Quelle = { art: 'linie'; a: P; b: P } | { art: 'ansicht'; richtung: 'N' | 'O' | 'S' | 'W' }

const props = defineProps<{ scene: Scene; hidden: string[]; quelle: Quelle; gross: boolean }>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'gross'): void }>()

const store = (k: string, d: string) => localStorage.getItem('umg.zeichnung.' + k) ?? d
const tiefe = ref(Number(store('tiefe', '60')))
const umkehren = ref(false)
const verdeckt = ref(store('verdeckt', '1') === '1')         // verdeckte Kanten ausblenden
const hintergrund = ref(store('hintergrund', '1') === '1')   // Gebäude im Hintergrund zeigen
function save() {
  localStorage.setItem('umg.zeichnung.tiefe', String(tiefe.value))
  localStorage.setItem('umg.zeichnung.verdeckt', verdeckt.value ? '1' : '0')
  localStorage.setItem('umg.zeichnung.hintergrund', hintergrund.value ? '1' : '0')
}
const TIEFEN = [15, 30, 60, 100, 200]
const GEGEN = { N: 'S', S: 'N', O: 'W', W: 'O' } as const

const terrain = computed(() => terrainSampler(props.scene))
const meshes = computed(() => neighbourMeshes(toRaw(props.scene)))
const own = computed(() => toRaw(props.scene).flurstuecke.find(f => f.eigen) ?? null)
const de = (x: number, d = 2) => x.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })

const frame = computed<{ f: Frame; s0: number; s1: number; ansicht: boolean }>(() => {
  const q = props.quelle
  if (q.art === 'linie') {
    const [a, b] = umkehren.value ? [q.b, q.a] : [q.a, q.b]
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
    return { f: { o: a, d: [(b[0] - a[0]) / L, (b[1] - a[1]) / L], mode: 'quer', titel: umkehren.value ? 'Schnitt A′–A' : 'Schnitt A–A′' }, s0: 0, s1: L, ansicht: false }
  }
  // Ansicht: Ebene 1 m vor die Grundstücksgrenze auf der Blickseite
  const r = umkehren.value ? GEGEN[q.richtung] : q.richtung
  const c: P = own.value?.label ?? [0, 0]
  const f0 = sectionFrame(r, null, c), v = viewDir(f0)
  const pts = own.value ? own.value.ring.flat() : [c]
  const dmin = Math.min(...pts.map(p => (p[0] - c[0]) * v[0] + (p[1] - c[1]) * v[1])) - 1
  const ss = pts.map(p => (p[0] - c[0]) * f0.d[0] + (p[1] - c[1]) * f0.d[1])
  const titel = f0.titel.replace(/^Schnitt, /, 'Ansicht, ')
  return { f: { ...f0, o: [c[0] + v[0] * dmin, c[1] + v[1] * dmin], titel }, s0: Math.min(...ss) - 40, s1: Math.max(...ss) + 40, ansicht: true }
})

const model = computed(() => {
  const { f, s0, s1, ansicht } = frame.value, T = terrain.value
  const ter: [number, number][] = []
  for (let s = s0; s <= s1 + 1e-6; s += 0.5) { const z = T(...at(f, s)); if (z !== null) ter.push([s, z]) }
  // geschnittene Gebäude: LoD2 exakt, sonst Block aus Umring, Traufe und First
  const v = viewDir(f)
  const cut: [number, number][][] = [], cutIds = new Set<string>()
  if (!ansicht) {
    const withMesh = new Set(meshes.value.map(m => m.id))
    for (const m of meshes.value) {
      if (props.hidden.includes(m.id)) continue
      const ds = [[m.bb[0], m.bb[1]], [m.bb[2], m.bb[1]], [m.bb[2], m.bb[3]], [m.bb[0], m.bb[3]]].map(c => (c[0] - f.o[0]) * v[0] + (c[1] - f.o[1]) * v[1])
      if (Math.min(...ds) > 0 || Math.max(...ds) < 0) continue
      for (const poly of cutMesh(m, f)) if (poly.some(q => q[0] > s0 && q[0] < s1)) { cut.push(poly); cutIds.add(m.id) }
    }
    for (const g of toRaw(props.scene).gebaeude) {
      if (!g.umring || props.hidden.includes(g.id) || withMesh.has(g.id)) continue
      for (const [a, b] of cutRing(g.umring, f)) {
        if (b < s0 || a > s1) continue
        const mid = (a + b) / 2, roof: [number, number][] = g.first > g.traufe + 0.3 ? [[b, g.traufe], [mid, g.first], [a, g.traufe]] : [[b, g.traufe], [a, g.traufe]]
        cut.push([[a, g.hoehe_gelaende], [b, g.hoehe_gelaende], ...roof]); cutIds.add(g.id)
      }
    }
  }
  const zeigen = ansicht || hintergrund.value
  const behind: VTri[] = zeigen ? projectNeighbours(meshes.value, f, tiefe.value, s0, s1, props.hidden) : []
  // Beschriftung: geschnittene Gebäude und die nächsten dahinter
  const labels = toRaw(props.scene).gebaeude.filter(g => !props.hidden.includes(g.id)).map(g => {
    const x = g.mitte[0] - f.o[0], y = g.mitte[1] - f.o[1]
    return { g, s: x * f.d[0] + y * f.d[1], depth: x * v[0] + y * v[1], cut: cutIds.has(g.id) }
  }).filter(l => l.s > s0 + 1 && l.s < s1 - 1 && (l.cut || (zeigen && l.depth > 0 && l.depth < tiefe.value)))
    .sort((a, b) => Number(b.cut) - Number(a.cut) || a.depth - b.depth).slice(0, 14)
  let zmin = Infinity, zmax = -Infinity
  const z = (q: number) => { if (q < zmin) zmin = q; if (q > zmax) zmax = q }
  ter.forEach(t => z(t[1])); cut.forEach(p => p.forEach(q => z(q[1])))
  for (const t of behind) if (t.s.some(x => x > s0 && x < s1)) t.z.forEach(z)
  if (!Number.isFinite(zmin)) { zmin = 0; zmax = 10 }
  zmin -= 2; zmax += 4
  const strips = zeigen ? terrainStrips(T, f, tiefe.value, s0, s1, zmin, tiefe.value > 60 ? 10 : tiefe.value > 30 ? 8 : 4) : []
  // Geländehöhen alle 10 m
  const koten: { s: number; z: number }[] = []
  for (let s = s0; s <= s1 + 1e-6; s += 10) { const q = T(...at(f, s)); if (q !== null) koten.push({ s, z: q }) }
  return { f, s0, s1, ansicht, ter, cut, behind: [...behind, ...strips], labels, koten, zmin, zmax }
})

// ------------------------------------------------------------------ Darstellung, Verschieben, Zoomen

const host = ref<HTMLDivElement>()
const svgEl = ref<SVGSVGElement>()
const size = ref({ w: 600, h: 300 })
const zoom = ref(1), pan = ref({ x: 0, y: 0 })
const LEISTE = 40   // Höhenleiste unten
const view = computed(() => {
  const m = model.value, pad = 30, W = size.value.w, H = size.value.h
  const k0 = Math.max(0.3, Math.min((W - 2 * pad) / (m.s1 - m.s0), (H - LEISTE - 2 * pad) / (m.zmax - m.zmin)))
  const k = k0 * zoom.value
  const ox = (W - (m.s1 - m.s0) * k0) / 2 + pan.value.x - (zoom.value - 1) * ((m.s1 - m.s0) * k0) / 2
  // unten an die Höhenleiste setzen, darüber bleibt Platz für die Beschriftung
  const oy = (H - LEISTE - 6) - (m.zmax - m.zmin) * k0 + pan.value.y - (zoom.value - 1) * ((m.zmax - m.zmin) * k0) / 2
  const X = (s: number) => ox + (s - m.s0) * k, Y = (z: number) => oy + (m.zmax - z) * k
  return { k, X, Y, W, H, tx: ox - m.s0 * k, ty: oy + m.zmax * k }
})
function wheel(e: WheelEvent) {
  e.preventDefault()
  const r = svgEl.value!.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top
  const f = Math.exp(-e.deltaY * 0.0015), z1 = Math.min(40, Math.max(0.5, zoom.value * f)), q = z1 / zoom.value
  // Punkt unter dem Zeiger bleibt stehen
  const { X, Y } = view.value, m = model.value
  const sx = X(m.s0), sy = Y(m.zmax)
  zoom.value = z1
  const { X: X2, Y: Y2 } = view.value
  pan.value = { x: pan.value.x + (mx - (mx - sx) * q) - X2(m.s0), y: pan.value.y + (my - (my - sy) * q) - Y2(m.zmax) }
}
let drag: { x: number; y: number; px: number; py: number } | null = null
function down(e: PointerEvent) { drag = { x: e.clientX, y: e.clientY, px: pan.value.x, py: pan.value.y }; svgEl.value?.setPointerCapture(e.pointerId) }
function move(e: PointerEvent) { if (drag) pan.value = { x: drag.px + e.clientX - drag.x, y: drag.py + e.clientY - drag.y } }
function up(e: PointerEvent) { drag = null; svgEl.value?.releasePointerCapture(e.pointerId) }
function fit() { zoom.value = 1; pan.value = { x: 0, y: 0 } }

// Hintergrund in Weltkoordinaten (cm), Verschieben und Zoomen nur über die Transformation
const behindSvg = computed(() => {
  const m = model.value
  return m.behind.length ? viewSvg(m.behind, s => s * 100, z => -z * 100, tiefe.value, !verdeckt.value) : ''
})
const paths = computed(() => {
  const m = model.value, { X, Y } = view.value
  const line = m.ter.map(([s, z], i) => `${i ? 'L' : 'M'}${X(s).toFixed(1)},${Y(z).toFixed(1)}`).join('')
  const fill = m.ter.length ? `${line}L${X(m.ter[m.ter.length - 1][0]).toFixed(1)},${Y(m.zmin).toFixed(1)}L${X(m.ter[0][0]).toFixed(1)},${Y(m.zmin).toFixed(1)}Z` : ''
  const cut = m.cut.map(p => p.map(([s, z], i) => `${i ? 'L' : 'M'}${X(s).toFixed(1)},${Y(z).toFixed(1)}`).join('') + 'Z')
  return { line, fill, cut }
})
const labelPos = computed(() => {
  const m = model.value, { X, Y } = view.value
  const placed: { x: number; y: number; w: number }[] = [], out: { x: number; y: number; lines: string[]; cut: boolean }[] = []
  for (const l of m.labels) {
    const g = l.g, flach = g.first <= g.traufe + 0.3
    const lines = [flach ? `OK ${de(g.first)}` : `F ${de(g.first)} · T ${de(g.traufe)}`, `H ${de(g.hoehe_ueber_gelaende, 1)} über Gelände`]
    const w = Math.max(...lines.map(t => t.length)) * 4.7, x = X(l.s)
    let y = Y(g.first) - 16
    const hit = () => placed.some(p => Math.abs(p.x - x) < (p.w + w) / 2 + 4 && Math.abs(p.y - y) < 22)
    for (let k = 0; k < 5 && hit(); k++) y -= 22
    if (hit()) continue
    placed.push({ x, y, w }); out.push({ x, y, lines, cut: l.cut })
  }
  return out
})
const kotenPos = computed(() => {
  const { X, Y } = view.value
  return model.value.koten.map(k => ({ x: X(k.s), yt: Y(k.z), text: de(k.z), st: de(k.s - model.value.s0, 0) })).filter(k => k.x > 56 && k.x < size.value.w + 20)
})
const scale = computed(() => {
  const k = view.value.k, target = view.value.W / 6 / k
  const len = [1, 2, 5, 10, 20, 50, 100].find(v => v >= target) ?? 100
  return { len, px: len * k }
})

let ro: ResizeObserver | null = null
onMounted(() => {
  const el = host.value!
  ro = new ResizeObserver(() => { size.value = { w: el.clientWidth, h: el.clientHeight } })
  ro.observe(el); size.value = { w: el.clientWidth, h: el.clientHeight }
  svgEl.value!.addEventListener('wheel', wheel, { passive: false })
})
onBeforeUnmount(() => ro?.disconnect())

// ------------------------------------------------------------------ DXF

const busy = ref(false), fehler = ref('')
async function dxf() {
  busy.value = true; fehler.value = ''
  try {
    const m = model.value
    const r2 = (v: number) => Math.round(v * 1000) / 1000
    const linien: { layer: string; pts: number[][]; closed?: boolean }[] = []
    linien.push({ layer: 'GELAENDE', pts: m.ter.map(([s, z]) => [r2(s), r2(z)]) })
    for (const p of m.cut) linien.push({ layer: 'SCHNITT', pts: p.map(([s, z]) => [r2(s), r2(z)]), closed: true })
    const tris = m.behind.filter(t => t.s.some(x => x > m.s0 && x < m.s1))
    // Gelände in der Ebene verdeckt alles darunter; im Schnitt auch die geschnittenen Gebäude
    const vorn: [number, number][][] = [[...m.ter, [m.ter[m.ter.length - 1]?.[0] ?? m.s1, m.zmin - 50], [m.ter[0]?.[0] ?? m.s0, m.zmin - 50]], ...m.cut]
    const segs = verdeckt.value ? visibleEdges(tris, m.ter.length ? vorn : m.cut)
      : tris.filter(t => t.kind !== 4).flatMap(t => [0, 1, 2].filter(e => t.fe & (1 << e)).map(e => [t.s[e], t.z[e], t.s[(e + 1) % 3], t.z[(e + 1) % 3]]))
    for (const s of segs) if (Math.max(s[0], s[2]) > m.s0 && Math.min(s[0], s[2]) < m.s1) linien.push({ layer: 'ANSICHT', pts: [[r2(s[0]), r2(s[1])], [r2(s[2]), r2(s[3])]] })
    const texte: { layer: string; x: number; y: number; h: number; text: string; mitte?: boolean }[] = []
    const yk = m.zmin - 1.5
    for (const k of m.koten) {
      linien.push({ layer: 'HOEHENTEXTE', pts: [[k.s, r2(k.z)], [k.s, yk + 0.8]] })
      texte.push({ layer: 'HOEHENTEXTE', x: k.s, y: yk, h: 0.35, text: de(k.z), mitte: true })
    }
    for (const l of m.labels) {
      const g = l.g, flach = g.first <= g.traufe + 0.3
      texte.push({ layer: 'BESCHRIFTUNG', x: r2(l.s), y: r2(g.first + 1.2), h: 0.35, text: flach ? `OK ${de(g.first)}` : `F ${de(g.first)} / T ${de(g.traufe)}`, mitte: true })
      texte.push({ layer: 'BESCHRIFTUNG', x: r2(l.s), y: r2(g.first + 0.6), h: 0.35, text: `H ${de(g.hoehe_ueber_gelaende, 1)} über Gelände`, mitte: true })
    }
    const r = await fetch('/api/zeichnung.dxf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ titel: m.f.titel, linien, texte }) })
    if (!r.ok) throw new Error(`Fehler ${r.status}`)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(await r.blob())
    a.download = (m.ansicht ? m.f.titel : 'Schnitt').replace(/[^\wäöüÄÖÜß-]+/g, '_') + '.dxf'
    a.click(); URL.revokeObjectURL(a.href)
  } catch (e) { fehler.value = String(e) } finally { busy.value = false }
}
</script>

<template>
  <div class="zs">
    <div class="bar">
      <strong>{{ model.f.titel }}</strong>
      <label v-if="!model.ansicht" class="check"><input v-model="hintergrund" type="checkbox" @change="save" /> Gebäude im Hintergrund</label>
      <label class="check" title="Wie weit hinter der Ebene Gebäude gezeigt werden">Bildtiefe
        <select v-model.number="tiefe" :disabled="!model.ansicht && !hintergrund" @change="save">
          <option v-for="t in TIEFEN" :key="t" :value="t">{{ t }} m</option>
        </select></label>
      <label class="check"><input v-model="umkehren" type="checkbox" /> Blickrichtung umkehren</label>
      <label class="check"><input v-model="verdeckt" type="checkbox" @change="save" /> Verdeckte Kanten ausblenden</label>
      <span class="grow" />
      <button @click="fit">Einpassen</button>
      <button @click="emit('gross')">{{ gross ? 'Verkleinern' : 'Vergrößern' }}</button>
      <button :disabled="busy" @click="dxf">{{ busy ? 'DXF …' : 'Export DXF' }}</button>
      <button title="Zeichnung schließen" @click="emit('close')">Schließen</button>
    </div>
    <p v-if="fehler" class="error small">{{ fehler }}</p>
    <div ref="host" class="area">
      <svg ref="svgEl" :width="view.W" :height="view.H" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica, Arial, sans-serif"
           @pointerdown="down" @pointermove="move" @pointerup="up" @pointercancel="up" @dblclick="fit">
        <defs>
          <pattern id="umg-schraffur" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="#8a8a8a" stroke-width="0.7" />
          </pattern>
          <clipPath id="umg-clip"><rect :x="view.X(model.s0)" y="0" :width="view.X(model.s1) - view.X(model.s0)" :height="view.H - LEISTE" /></clipPath>
        </defs>
        <rect x="0" y="0" :width="view.W" :height="view.H" fill="#fff" />
        <g clip-path="url(#umg-clip)">
          <g class="world" :transform="`translate(${view.tx},${view.ty}) scale(${view.k / 100})`" v-html="behindSvg" />
          <path :d="paths.fill" fill="url(#umg-schraffur)" stroke="none" />
          <path v-for="(d, i) in paths.cut" :key="i" :d="d" fill="#cfcfcf" stroke="#000" stroke-width="1.8" stroke-linejoin="round" />
          <path :d="paths.line" fill="none" stroke="#000" stroke-width="1.8" />
          <g v-for="(l, i) in labelPos" :key="'l' + i" font-size="9" :fill="l.cut ? '#000' : '#666'" text-anchor="middle">
            <text :x="l.x" :y="l.y">{{ l.lines[0] }}</text>
            <text :x="l.x" :y="l.y + 10">{{ l.lines[1] }}</text>
          </g>
        </g>
        <!-- Geländehöhen alle 10 m -->
        <g font-size="8.5" fill="#333">
          <line x1="0" :x2="view.W" :y1="view.H - LEISTE" :y2="view.H - LEISTE" stroke="#000" stroke-width="0.8" />
          <text x="6" :y="view.H - LEISTE + 12" fill="#777">Gelände</text>
          <text x="6" :y="view.H - LEISTE + 24" fill="#777">Station</text>
          <g v-for="k in kotenPos" :key="k.st">
            <line :x1="k.x" :x2="k.x" :y1="Math.min(k.yt, view.H - LEISTE)" :y2="view.H - LEISTE + 3" stroke="#bbb" stroke-width="0.6" stroke-dasharray="2 2" />
            <text :x="k.x" :y="view.H - LEISTE + 12" text-anchor="middle">{{ k.text }}</text>
            <text :x="k.x" :y="view.H - LEISTE + 24" text-anchor="middle" fill="#777">{{ k.st }}</text>
          </g>
        </g>
        <g :transform="`translate(${view.W - 14 - scale.px}, 22)`">
          <rect x="0" y="-5" :width="scale.px / 2" height="5" fill="#000" />
          <rect :x="scale.px / 2" y="-5" :width="scale.px / 2" height="5" fill="#fff" stroke="#000" stroke-width="0.8" />
          <text x="0" y="-8" font-size="9">0</text>
          <text :x="scale.px" y="-8" font-size="9" text-anchor="end">{{ scale.len }} m</text>
        </g>
        <text x="8" y="14" font-size="9" fill="#555">Höhen m ü. NHN · Mausrad zoomt, Ziehen verschiebt, Doppelklick passt ein</text>
        <text v-if="!model.ansicht && !model.cut.length" :x="view.W / 2" y="30" font-size="10" text-anchor="middle" fill="#777">Die Schnittlinie trifft kein Gebäude.</text>
      </svg>
    </div>
  </div>
</template>

<style scoped>
.zs { display: flex; flex-direction: column; height: 100%; min-height: 0; border-top: 1px solid #000; }
.bar { display: flex; align-items: center; gap: 10px; padding: 4px 8px; border-bottom: 1px solid var(--line); flex-wrap: wrap; font-size: 11px; }
.bar button { padding: 2px 8px; font-size: 11px; }
.bar select { font-size: 11px; padding: 1px 2px; width: auto; }
.check { display: flex; align-items: center; gap: 4px; }
.grow { flex: 1; }
.small { font-size: 11px; margin: 0 8px; }
.area { flex: 1; min-height: 0; position: relative; overflow: hidden; }
svg { display: block; touch-action: none; user-select: none; cursor: grab; }
.world :deep(*) { vector-effect: non-scaling-stroke; }
</style>
