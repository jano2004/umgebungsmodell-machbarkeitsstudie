<script setup lang="ts">
// Schnitt als SVG: Gelände schraffiert, Nachbargebäude blass, Baukörper mit
// Geschossen (Rohbau- und lichte Höhe), ±0,00, Oberkante Wand, Wandhöhe H,
// Abstandsflächentiefe, Grundstücksgrenzen und Maßstabsleiste.
// Körper lassen sich waagerecht verschieben, der grüne Griff hebt ±0,00.
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, toRaw } from 'vue'
import type { Scene } from '../../stores/umgebung'
import type { Body, Result } from '../../rules/engine'
import { roofHeight, topBody, totalWallHeight, wallHeight } from '../../rules/engine'
import { kellerRect, largestKeller, staffelOf, storeyName, underDepth } from '../../rules/storeys'
import type { P } from '../../rules/geometry'
import type { Terrain } from './site'
import { at, bodyProfile, cutInterval, cutRing, type Frame, MODE_LABEL, sectionFrame, type SectionMode } from './section'

const props = withDefaults(defineProps<{
  scene: Scene
  terrain: Terrain
  hidden: string[]
  bodies: Body[]
  selected: string | null
  result: Result | null
  mode: SectionMode
  readonly?: boolean
  popout?: boolean
}>(), { readonly: false, popout: false })
const emit = defineEmits<{
  (e: 'update:mode', m: SectionMode): void
  (e: 'select', id: string | null): void
  (e: 'dragstart'): void
  (e: 'drag', id: string, patch: Partial<Body>): void
  (e: 'dragend'): void
  (e: 'popout'): void
}>()

const host = ref<HTMLDivElement>()
const svgEl = ref<SVGSVGElement>()
const size = ref({ w: 400, h: 300 })
let ro: ResizeObserver | null = null
const frozen = shallowRef<Frame | null>(null)

const sel = computed(() => props.bodies.find(b => b.id === props.selected) ?? null)
const center = computed<P>(() => props.scene.flurstuecke.find(f => f.eigen)?.label ?? [0, 0])
const frame = computed<Frame>(() => frozen.value ?? sectionFrame(props.mode, sel.value ?? props.bodies[0] ?? null, center.value))

const de = (x: number, d = 2) => x.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })
const C = { ok: '#4f9a42', v: '#d0021b', p: '#f08c00', null: '#2e7d32' }

const model = computed(() => {
  const f = frame.value
  const violBodies = new Set(props.result?.findings.filter(x => x.status === 'verstoss').flatMap(x => x.bodies ?? []) ?? [])
  const cuts = props.bodies.map(b => ({ b, p: bodyProfile(b, f) })).filter(x => x.p) as { b: Body; p: NonNullable<ReturnType<typeof bodyProfile>> }[]
  let s0 = -14, s1 = 14
  for (const c of cuts) { s0 = Math.min(s0, c.p.s0 - 7); s1 = Math.max(s1, c.p.s1 + 7) }
  // Gelände
  const ter: [number, number][] = []
  for (let s = s0; s <= s1 + 1e-6; s += 0.5) { const z = props.terrain(...at(f, s)); if (z !== null) ter.push([s, z]) }
  // Nachbarn
  const nb: { s0: number; s1: number; zg: number; tr: number; fi: number }[] = []
  for (const g of toRaw(props.scene).gebaeude) {
    if (!g.umring || props.hidden.includes(g.id)) continue
    for (const [a, b] of cutRing(g.umring, f)) if (b > s0 && a < s1) nb.push({ s0: Math.max(a, s0), s1: Math.min(b, s1), zg: g.hoehe_gelaende, tr: g.traufe, fi: g.first })
  }
  // Grundstücksgrenzen auf der Linie
  const grenzen: number[] = []
  const own = toRaw(props.scene).flurstuecke.find(x => x.eigen)
  if (own) for (const r of own.ring) for (const [a, b] of cutRing(r, f)) grenzen.push(a, b)
  const zs = [...ter.map(t => t[1]), ...cuts.flatMap(c => [...c.p.top.map(t => t[1]), c.b.nullhoehe - underDepth(c.b)]), ...nb.map(n => n.fi)]
  const zmin = (zs.length ? Math.min(...zs) : 0) - 2, zmax = (zs.length ? Math.max(...zs) : 10) + 3
  return { f, cuts, ter, nb, grenzen: grenzen.filter(s => s > s0 && s < s1), s0, s1, zmin, zmax, violBodies }
})

const view = computed(() => {
  const m = model.value, pad = 36, top = props.readonly ? 8 : 8
  const W = size.value.w, H = size.value.h
  const k = Math.max(0.5, Math.min((W - 2 * pad) / (m.s1 - m.s0), (H - pad - top - 28) / (m.zmax - m.zmin)))
  const ox = (W - (m.s1 - m.s0) * k) / 2, oy = top + ((H - pad - top) - (m.zmax - m.zmin) * k) / 2
  const X = (s: number) => ox + (s - m.s0) * k
  const Y = (z: number) => oy + (m.zmax - z) * k
  return { k, X, Y, W, H }
})

const paths = computed(() => {
  const m = model.value, { X, Y, k } = view.value
  const terLine = m.ter.map(([s, z], i) => `${i ? 'L' : 'M'}${X(s).toFixed(1)},${Y(z).toFixed(1)}`).join('')
  const terFill = m.ter.length ? `${terLine}L${X(m.ter[m.ter.length - 1][0]).toFixed(1)},${Y(m.zmin).toFixed(1)}L${X(m.ter[0][0]).toFixed(1)},${Y(m.zmin).toFixed(1)}Z` : ''
  const nb = m.nb.map(n => {
    const mid = (n.s0 + n.s1) / 2
    const roof = n.fi > n.tr + 0.3 ? `L${X(n.s1)},${Y(n.tr)}L${X(mid)},${Y(n.fi)}L${X(n.s0)},${Y(n.tr)}` : `L${X(n.s1)},${Y(n.tr)}L${X(n.s0)},${Y(n.tr)}`
    return `M${X(n.s0)},${Y(n.zg)}L${X(n.s1)},${Y(n.zg)}${roof}Z`
  })
  const bodies = m.cuts.map(({ b, p }) => {
    const tz = (s: number) => props.terrain(...at(m.f, s)) ?? b.nullhoehe
    const zb = b.nullhoehe, zu = zb - underDepth(b)
    // Keller mit eigenem Grundriss
    const kr = largestKeller(b), ki = kr ? cutInterval({ ...b, ...kr }, m.f) : null
    const keller = ki && zu < zb ? `M${X(ki[0])},${Y(zu)}L${X(ki[1])},${Y(zu)}L${X(ki[1])},${Y(zb)}L${X(ki[0])},${Y(zb)}Z` : ''
    const d = `M${X(p.s0)},${Y(keller ? zb : zu)}` + p.top.map(([s, z]) => `L${X(s).toFixed(1)},${Y(z).toFixed(1)}`).join('') + `L${X(p.s1)},${Y(keller ? zb : zu)}Z`
    // Sockel bzw. Keller bis zum Gelände
    const sockel = [p.s0, p.s1].map(s => ({ x: X(s), y1: Y(zb), y2: Y(tz(s)) }))
    // Geschosse mit Bezeichnung und OK FFB
    const floors: { y: number; lichte: number | null; label: string; ly: number; x0: number; x1: number; line: boolean }[] = []
    if (b.typ === 'haupt') {
      const list = b.geschossliste, ti = staffelOf(b) ? cutInterval(topBody(b), m.f) : null
      let z = zu
      const base = zb + wallHeight(b)
      const kote = (v: number) => (Math.abs(v) < 0.005 ? '±0,00' : (v > 0 ? '+' : '−') + de(Math.abs(v)))
      list.forEach((g, i) => {
        const nm = storeyName(list, i)
        if (g.art === 'dach') {
          const dh = roofHeight(b)
          if (dh > 0.3) floors.push({ y: Y(base), lichte: null, label: `${nm} OK FFB ${kote(base - zb)}`, ly: Y(base + Math.min(1.2, dh / 3)), x0: X(p.s0), x1: X(p.s1), line: false })
          return
        }
        const fz = g.art === 'staffel' ? base : z
        const gi = g.art === 'staffel' ? ti : g.art === 'unter' ? cutInterval({ ...b, ...kellerRect(b, g) }, m.f) : [p.s0, p.s1] as [number, number]
        if (!gi) { if (g.art === 'unter') z += g.hoehe; return }
        const x0 = X(gi[0]), x1 = X(gi[1])
        if (g.art === 'staffel' && !ti) return
        floors.push({ y: Y(fz + g.hoehe), lichte: Y(fz + g.lichte), label: `${nm} OK FFB ${kote(fz - zb)} · ${de(g.hoehe)} · l. ${de(g.lichte)}`,
          ly: Y(fz + g.hoehe / 2), x0, x1, line: b.wandhoehe === null })
        if (g.art !== 'staffel') z += g.hoehe
      })
      // oberste Linie ist die Kontur des Körpers
      const lastWall = [...floors].reverse().find(f => f.lichte !== null)
      if (lastWall) lastWall.line = false
      // ±0,00 über einem Untergeschoss als Decke zeigen
      if (zu < zb) floors.push({ y: Y(zb), lichte: null, label: '', ly: 0, x0: X(p.s0), x1: X(p.s1), line: true })
    }
    const isSel = b.id === props.selected
    return { b, p, d, keller, sockel, floors, isSel, viol: m.violBodies.has(b.id), x0: X(p.s0), x1: X(p.s1), yNull: Y(zb),
      yTop: Y(zb + totalWallHeight(b)), yFirst: Math.min(...p.top.map(t => Y(t[1]))), k,
      ok: zb + totalWallHeight(b), first: Math.max(...p.top.map(t => t[1])) }
  })
  return { terLine, terFill, nb, bodies }
})

/** Wandhöhe H und Abstandsflächentiefe an den geschnittenen Wänden des gewählten Körpers */
const dims = computed(() => {
  const out: { x: number; y1: number; y2: number; hx: number; tx: number; ty: number; label: string; tlabel: string; color: string; side: number }[] = []
  const m = model.value, { X, Y } = view.value
  const cut = m.cuts.find(c => c.b.id === props.selected); if (!cut || !props.result) return out
  const b = cut.b, ti = staffelOf(b) ? cutInterval(topBody(b), m.f) : null
  for (const w of props.result.walls.filter(x => x.body === b.id)) {
    const dd = w.normal[0] * m.f.d[0] + w.normal[1] * m.f.d[1]
    if (Math.abs(dd) < 0.7) continue
    if (w.staffel && !ti) continue
    const side = Math.sign(dd)
    const s = w.staffel ? (side > 0 ? ti![1] : ti![0]) : side > 0 ? cut.p.s1 : cut.p.s0
    const top = w.oberkante
    const zt = props.terrain(...at(m.f, s)) ?? b.nullhoehe
    const color = w.status === 'verstoss' ? C.v : w.status === 'nicht_geprueft' ? C.p : C.ok
    const base = top - w.hw
    out.push({ x: X(s), side, hx: X(s + side * (w.staffel ? 0.6 : 1.2)), y1: Y(base), y2: Y(base + w.h), label: w.privilegiert ? `H ${de(w.h)} · Grenzbebauung` : `H${w.staffel ? ' SG' : ''} ${de(w.h)}`,
      tx: X(s + side * (w.noetig / Math.abs(dd))), ty: Y(zt), tlabel: w.noetig > 0 ? `T ${de(w.noetig)}` : '', color })
  }
  return out
})

const scale = computed(() => {
  const k = view.value.k, target = view.value.W / 6 / k
  const len = [1, 2, 5, 10, 20, 50].find(v => v >= target) ?? 50
  return { len, px: len * k }
})

// ------------------------------------------------------------------ Ziehen

let drag: { id: string; kind: 'move' | 'null'; x0: number; y0: number; body: Body } | null = null
function down(ev: PointerEvent, b: Body, kind: 'move' | 'null') {
  if (props.readonly) return
  ev.stopPropagation()
  emit('select', b.id)
  frozen.value = frame.value
  drag = { id: b.id, kind, x0: ev.clientX, y0: ev.clientY, body: JSON.parse(JSON.stringify(b)) }
  svgEl.value?.setPointerCapture(ev.pointerId)
  emit('dragstart')
}
function move(ev: PointerEvent) {
  if (!drag) return
  const k = view.value.k, f = frame.value
  if (drag.kind === 'move') {
    const ds = Math.round(((ev.clientX - drag.x0) / k) / 0.05) * 0.05
    emit('drag', drag.id, { x: Math.round((drag.body.x + f.d[0] * ds) * 100) / 100, y: Math.round((drag.body.y + f.d[1] * ds) * 100) / 100 })
  } else {
    const dz = Math.round(((drag.y0 - ev.clientY) / k) * 100) / 100
    emit('drag', drag.id, { nullhoehe: Math.round((drag.body.nullhoehe + dz) * 100) / 100 })
  }
}
function up(ev: PointerEvent) {
  if (!drag) return
  svgEl.value?.releasePointerCapture(ev.pointerId)
  drag = null; frozen.value = null
  emit('dragend')
}

onMounted(() => {
  const el = host.value!
  const RO = (el.ownerDocument.defaultView as (Window & typeof globalThis) | null)?.ResizeObserver ?? ResizeObserver
  ro = new RO(() => { size.value = { w: el.clientWidth, h: el.clientHeight } })
  ro.observe(el)
  size.value = { w: el.clientWidth, h: el.clientHeight }
})
onBeforeUnmount(() => ro?.disconnect())

/** SVG als PNG (für die Auswertung) */
async function toPng(scaleF = 2): Promise<string> {
  const svg = svgEl.value!
  const xml = new XMLSerializer().serializeToString(svg)
  const img = new Image()
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml)
  await img.decode()
  const c = document.createElement('canvas')
  c.width = size.value.w * scaleF; c.height = size.value.h * scaleF
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height)
  ctx.drawImage(img, 0, 0, c.width, c.height)
  return c.toDataURL('image/png')
}
defineExpose({ toPng, frame })
const MODES: SectionMode[] = ['quer', 'laengs', 'N', 'O', 'S', 'W']
</script>

<template>
  <div class="sv">
    <div v-if="!readonly" class="modes">
      <button v-for="md in MODES" :key="md" :class="{ on: md === mode }" @click="emit('update:mode', md)">{{ MODE_LABEL[md] }}</button>
      <span class="grow" />
      <button v-if="!popout" title="Schnitt in eigenem Fenster öffnen" @click="emit('popout')">Eigenes Fenster</button>
    </div>
    <div ref="host" class="area">
      <svg ref="svgEl" :width="view.W" :height="view.H" xmlns="http://www.w3.org/2000/svg" font-family="Helvetica, Arial, sans-serif"
           @pointermove="move" @pointerup="up" @pointercancel="up">
        <defs>
          <pattern id="schraffur" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="#8a8a8a" stroke-width="0.7" />
          </pattern>
        </defs>
        <rect x="0" y="0" :width="view.W" :height="view.H" fill="#fff" />
        <!-- Nachbargebäude blass -->
        <path v-for="(d, i) in paths.nb" :key="'n' + i" :d="d" fill="#f3f3f3" stroke="#a5a5a5" stroke-width="0.8" />
        <!-- Gelände -->
        <path :d="paths.terFill" fill="url(#schraffur)" stroke="none" />
        <path :d="paths.terLine" fill="none" stroke="#000" stroke-width="1.6" />
        <!-- Grundstücksgrenzen -->
        <g v-for="(s, i) in model.grenzen" :key="'g' + i">
          <line :x1="view.X(s)" :x2="view.X(s)" :y1="view.Y(model.zmax) + 4" :y2="view.Y(model.zmin)" stroke="#000" stroke-width="0.8" stroke-dasharray="8 3 2 3" />
          <text :x="view.X(s) + 3" :y="view.Y(model.zmax) + 14" font-size="9">Grenze</text>
        </g>
        <!-- Baukörper -->
        <g v-for="c in paths.bodies" :key="c.b.id">
          <line v-for="(sk, i) in c.sockel" :key="i" :x1="sk.x" :x2="sk.x" :y1="sk.y1" :y2="sk.y2" stroke="#000" stroke-width="1" stroke-dasharray="3 2" />
          <path v-if="c.keller" :d="c.keller" fill="#f1f1f1" stroke="#000" stroke-width="1.2" pointer-events="none" />
          <path :d="c.d" :fill="c.isSel ? '#fff' : '#fafafa'" :stroke="c.viol ? C.v : '#000'" :stroke-width="c.isSel ? 2.4 : 1.6"
                :style="{ cursor: readonly ? 'default' : 'ew-resize' }" @pointerdown="down($event, c.b, 'move')" />
          <template v-for="(fl, i) in c.floors" :key="i">
            <line v-if="fl.line" :x1="fl.x0" :x2="fl.x1" :y1="fl.y" :y2="fl.y" stroke="#000" stroke-width="0.9" pointer-events="none" />
            <line v-if="fl.lichte !== null" :x1="fl.x0 + 2" :x2="fl.x1 - 2" :y1="fl.lichte" :y2="fl.lichte" stroke="#888" stroke-width="0.7" stroke-dasharray="4 3" pointer-events="none" />
            <text v-if="fl.label && c.isSel && fl.x1 - fl.x0 > 90" :x="fl.x0 + 5" :y="fl.ly + 3" font-size="9" fill="#333" pointer-events="none">{{ fl.label }}</text>
          </template>
          <g v-if="c.isSel">
            <!-- ±0,00 -->
            <line :x1="c.x0 - 34" :x2="c.x0" :y1="c.yNull" :y2="c.yNull" :stroke="C.null" stroke-width="1" />
            <path :d="`M${c.x0 - 34},${c.yNull}l-6,-9h12z`" :fill="C.null" :style="{ cursor: readonly ? 'default' : 'ns-resize' }"
                  @pointerdown="down($event, c.b, 'null')" />
            <text :x="c.x0 - 6" :y="c.yNull + 12" font-size="9" :fill="C.null" text-anchor="end">±0,00 = {{ de(c.b.nullhoehe) }}</text>
            <!-- Oberkante Wand, First -->
            <line :x1="c.x1" :x2="c.x1 + 34" :y1="c.yTop" :y2="c.yTop" stroke="#000" stroke-width="0.8" />
            <text :x="c.x1 + 36" :y="c.yTop + 3" font-size="9">OK Wand {{ de(c.ok) }}</text>
            <text v-if="c.yFirst < c.yTop - 2" :x="(c.x0 + c.x1) / 2" :y="c.yFirst - 5" font-size="9" text-anchor="middle">First {{ de(c.first) }}</text>
          </g>
        </g>
        <!-- H und Abstandsflächentiefe -->
        <g v-for="(d, i) in dims" :key="'d' + i" pointer-events="none">
          <line :x1="d.hx" :x2="d.hx" :y1="d.y1" :y2="d.y2" stroke="#000" stroke-width="0.8" />
          <line :x1="d.hx - 3" :x2="d.hx + 3" :y1="d.y1" :y2="d.y1" stroke="#000" stroke-width="0.8" />
          <line :x1="d.hx - 3" :x2="d.hx + 3" :y1="d.y2" :y2="d.y2" stroke="#000" stroke-width="0.8" />
          <text :x="d.hx + d.side * 4" :y="(d.y1 + d.y2) / 2" font-size="9" :text-anchor="d.side > 0 ? 'start' : 'end'">{{ d.label }}</text>
          <template v-if="d.tlabel">
            <line :x1="d.x" :x2="d.tx" :y1="d.ty - 3" :y2="d.ty - 3" :stroke="d.color" stroke-width="3" />
            <line :x1="d.tx" :x2="d.tx" :y1="d.ty - 9" :y2="d.ty + 3" :stroke="d.color" stroke-width="1.2" />
            <text :x="(d.x + d.tx) / 2" :y="d.ty - 8" font-size="9" :fill="d.color === C.ok ? '#2f6b27' : d.color" text-anchor="middle" font-weight="600">{{ d.tlabel }}</text>
          </template>
        </g>
        <!-- Maßstabsleiste, Titel -->
        <g :transform="`translate(14, ${view.H - 16})`">
          <rect x="0" y="-5" :width="scale.px / 2" height="5" fill="#000" />
          <rect :x="scale.px / 2" y="-5" :width="scale.px / 2" height="5" fill="#fff" stroke="#000" stroke-width="0.8" />
          <text x="0" y="9" font-size="9">0</text>
          <text :x="scale.px" y="9" font-size="9" text-anchor="end">{{ scale.len }} m</text>
        </g>
        <text :x="view.W - 10" :y="view.H - 8" font-size="9" text-anchor="end" fill="#555">{{ model.f.titel }} · Höhen m ü. NHN</text>
        <text v-if="!model.cuts.length" :x="view.W / 2" :y="20" font-size="10" text-anchor="middle" fill="#777">Die Schnittlinie trifft keinen Baukörper.</text>
      </svg>
    </div>
  </div>
</template>

<style scoped>
.sv { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.modes { display: flex; gap: 0; border-bottom: 1px solid var(--line, #c8c8c8); padding: 4px 6px; align-items: center; flex-wrap: wrap; }
.modes button { padding: 2px 7px; font-size: 11px; margin-right: -1px; }
.modes button.on { background: #000; color: #fff; }
.grow { flex: 1; }
.area { flex: 1; min-height: 0; position: relative; overflow: hidden; }
svg { display: block; touch-action: none; user-select: none; }
</style>
