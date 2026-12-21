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
import { cutMesh, neighbourLabels, neighbourMeshes, projectBodies, projectNeighbours, terrainStrips, viewDir, viewSvg } from './elevation'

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
  art?: 'schnitt' | 'ansicht' | null    // fest vorgeben (Auswertung), sonst Auswahl in der Leiste
  tiefe?: number | null
}>(), { readonly: false, popout: false, art: null, tiefe: null })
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
// Schnitt oder Ansicht, Blicktiefe für die Bebauung dahinter
const artSel = ref<'schnitt' | 'ansicht'>((localStorage.getItem('umg.schnitt.art') as 'schnitt' | 'ansicht') || 'schnitt')
const tiefeSel = ref(Number(localStorage.getItem('umg.schnitt.tiefe') ?? 30))
const art = computed(() => props.art ?? artSel.value)
const tiefe = computed(() => props.tiefe ?? tiefeSel.value)
function setArt(a: 'schnitt' | 'ansicht') { artSel.value = a; localStorage.setItem('umg.schnitt.art', a) }
function setTiefe(t: number) { tiefeSel.value = t; localStorage.setItem('umg.schnitt.tiefe', String(t)) }
const TIEFEN = [0, 15, 30, 60, 100]
const clipId = 'svc' + Math.random().toString(36).slice(2, 8)

const frame = computed<Frame>(() => {
  if (frozen.value) return frozen.value
  const f = sectionFrame(props.mode, sel.value ?? props.bodies[0] ?? null, center.value)
  if (art.value !== 'ansicht') return f
  // Ansicht: Ebene 1 m vor die vordere Grundstücksgrenze legen, alles dahinter wird gezeigt
  const own = toRaw(props.scene).flurstuecke.find(x => x.eigen)
  const v = viewDir(f)
  const pts = own ? own.ring.flat() : props.bodies.map(b => [b.x, b.y] as P)
  const dmin = Math.min(0, ...pts.map(q => (q[0] - f.o[0]) * v[0] + (q[1] - f.o[1]) * v[1])) - 1
  const titel = f.titel.replace(/^Schnitt, /, 'Ansicht, ').replace(/^(Quer|Längs)schnitt/, (_m, a) => `Ansicht ${a.toLowerCase()}`)
  return { ...f, o: [f.o[0] + v[0] * dmin, f.o[1] + v[1] * dmin] as P, titel }
})
const meshes = computed(() => neighbourMeshes(toRaw(props.scene)))

const de = (x: number, d = 2) => x.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })
const C = { ok: '#4f9a42', v: '#d0021b', p: '#f08c00', null: '#2e7d32' }

const model = computed(() => {
  const f = frame.value
  const violBodies = new Set(props.result?.findings.filter(x => x.status === 'verstoss').flatMap(x => x.bodies ?? []) ?? [])
  const ansicht = art.value === 'ansicht'
  const cuts = (ansicht ? [] : props.bodies.map(b => ({ b, p: bodyProfile(b, f) })).filter(x => x.p)) as { b: Body; p: NonNullable<ReturnType<typeof bodyProfile>> }[]
  let s0 = -14, s1 = 14
  for (const c of cuts) { s0 = Math.min(s0, c.p.s0 - 7); s1 = Math.max(s1, c.p.s1 + 7) }
  if (ansicht) {
    // Ansicht: ganzes Grundstück und eigene Körper mit Rand
    const own = toRaw(props.scene).flurstuecke.find(x => x.eigen)
    const pts = [...(own ? own.ring.flat() : []), ...props.bodies.map(b => [b.x, b.y] as P)]
    const ss = pts.map(q => (q[0] - f.o[0]) * f.d[0] + (q[1] - f.o[1]) * f.d[1])
    if (ss.length) { s0 = Math.min(...ss) - 10; s1 = Math.max(...ss) + 10 }
  }
  // Gelände
  const ter: [number, number][] = []
  for (let s = s0; s <= s1 + 1e-6; s += 0.5) { const z = props.terrain(...at(f, s)); if (z !== null) ter.push([s, z]) }
  // Nachbarn: im Schnitt exakt aus LoD2 geschnitten, ohne LoD2 als Block aus Traufe und First
  const nb: { s0: number; s1: number; zg: number; tr: number; fi: number }[] = []
  const nbCut: [number, number][][] = []
  const withMesh = new Set(meshes.value.map(m => m.id))
  const v = viewDir(f)
  if (!ansicht) {
    for (const g of toRaw(props.scene).gebaeude) {
      if (!g.umring || props.hidden.includes(g.id) || withMesh.has(g.id)) continue
      for (const [a, b] of cutRing(g.umring, f)) if (b > s0 && a < s1) nb.push({ s0: Math.max(a, s0), s1: Math.min(b, s1), zg: g.hoehe_gelaende, tr: g.traufe, fi: g.first })
    }
    for (const m of meshes.value) {
      if (props.hidden.includes(m.id)) continue
      const ds = [[m.bb[0], m.bb[1]], [m.bb[2], m.bb[1]], [m.bb[2], m.bb[3]], [m.bb[0], m.bb[3]]].map(c => (c[0] - f.o[0]) * v[0] + (c[1] - f.o[1]) * v[1])
      if (Math.min(...ds) > 0 || Math.max(...ds) < 0) continue
      for (const poly of cutMesh(m, f)) if (poly.some(q => q[0] > s0 && q[0] < s1)) nbCut.push(poly)
    }
  }
  // Bebauung dahinter (Ansicht): Nachbarn, eigene Körper, Geländestreifen
  const T = tiefe.value
  const behind = T > 0 || ansicht ? [...projectNeighbours(meshes.value, f, Math.max(T, 1), s0, s1, props.hidden), ...projectBodies(props.bodies, f, Math.max(T, 1), props.terrain)] : []
  const labels = T > 0 || ansicht ? neighbourLabels(meshes.value, f, Math.max(T, 1), s0, s1, props.hidden) : []
  // Grundstücksgrenzen auf der Linie
  const grenzen: number[] = []
  const own = toRaw(props.scene).flurstuecke.find(x => x.eigen)
  if (own && ansicht) {
    const ss = own.ring.flat().map(q => (q[0] - f.o[0]) * f.d[0] + (q[1] - f.o[1]) * f.d[1])
    grenzen.push(Math.min(...ss), Math.max(...ss))
  } else if (own) for (const r of own.ring) for (const [a, b] of cutRing(r, f)) grenzen.push(a, b)
  // Ansicht: Höhenkoten der eigenen Körper (OK Wand, First) an ihrer Ansichtskante
  const ownTags = ansicht ? props.bodies.filter(b => b.typ === 'haupt' || b.id === props.selected).map(b => {
    const ss = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => {
      const a = (b.drehung * Math.PI) / 180, x = b.x + (i * b.laenge / 2) * Math.cos(a) - (j * b.breite / 2) * Math.sin(a)
      const y = b.y + (i * b.laenge / 2) * Math.sin(a) + (j * b.breite / 2) * Math.cos(a)
      return (x - f.o[0]) * f.d[0] + (y - f.o[1]) * f.d[1]
    })
    const ok = b.nullhoehe + totalWallHeight(b)
    return { id: b.id, s0: Math.min(...ss), s1: Math.max(...ss), nullhoehe: b.nullhoehe, ok, first: ok + roofHeight(b) }
  }) : []
  // maximale Bebauungshöhe des Grundstücks für den gewählten Körper (bzw. das Hauptgebäude)
  const refB = props.result?.bodies.find(x => x.id === props.selected) ?? props.result?.bodies.find(x => props.bodies.find(b => b.id === x.id)?.typ === 'haupt')
  const limits = [
    ...(refB?.gh_max_nhn != null ? [{ z: refB.gh_max_nhn, label: 'max. Gebäudehöhe', over: Math.max(0, ...props.result!.bodies.map(x => x.first - (x.gh_max_nhn ?? Infinity))) > 0.005 }] : []),
    ...(refB?.th_max_nhn != null ? [{ z: refB.th_max_nhn, label: 'max. Wandhöhe', over: Math.max(0, ...props.result!.bodies.map(x => x.oberkante_wand - (x.th_max_nhn ?? Infinity))) > 0.005 }] : []),
  ].map(l => ({ ...l, umg: false }))
  // ohne eingetragenen Wert: höchstes Nachbarhaus im Umkreis (§ 34 BauGB)
  const um = props.result?.umgebung
  // nur zeigen, wenn ein Körper darüber liegt
  if (!limits.length && um && props.result!.bodies.some(x => x.first > um.first + 0.005)) limits.push({ z: um.first, label: 'Umgebung: höchster First', over: true, umg: true })
  const zs = [...limits.map(l => l.z), ...ter.map(t => t[1]), ...cuts.flatMap(c => [...c.p.top.map(t => t[1]), c.b.nullhoehe - underDepth(c.b)]), ...nb.map(n => n.fi),
    ...nbCut.flatMap(p => p.filter(q => q[0] > s0 && q[0] < s1).map(q => q[1])), ...behind.flatMap(t => t.s.some(x => x > s0 && x < s1) ? t.z : [])]
  let zmin = Infinity, zmax = -Infinity
  for (const z of zs) { if (z < zmin) zmin = z; if (z > zmax) zmax = z }
  if (!Number.isFinite(zmin)) { zmin = 0; zmax = 10 }
  zmin -= 2; zmax += 3
  const strips = T > 0 || ansicht ? terrainStrips(props.terrain, f, Math.max(T, 1), s0, s1, zmin, T > 40 ? 8 : 4) : []
  return { f, cuts, ter, nb, nbCut, behind: [...behind, ...strips], labels, ownTags, limits, ansicht, grenzen: grenzen.filter(s => s > s0 && s < s1), s0, s1, zmin, zmax, violBodies }
})

// beim Ziehen Maßstab und Ausschnitt festhalten, sonst wandert der Körper unter dem Zeiger weg
const frozenBox = shallowRef<{ s0: number; s1: number; zmin: number; zmax: number } | null>(null)
const view = computed(() => {
  const m = frozenBox.value ?? model.value, pad = 36, top = props.readonly ? 8 : 8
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
          // DG-Fußboden auf der Decke des obersten Vollgeschosses; darüber Kniestock und Dach
          const dh = roofHeight(b), kn = base - z
          if (dh > 0.3) floors.push({ y: Y(z), lichte: null, label: `${nm} OK FFB ${kote(z - zb)}${kn > 0.05 ? ` · Kniestock ${de(kn)}` : ''}`, ly: Y(z + Math.min(1.2, (dh + kn) / 3)), x0: X(p.s0), x1: X(p.s1), line: kn > 0.05 })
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
  const nbCut = m.nbCut.map(poly => poly.map(([s, z], i) => `${i ? 'L' : 'M'}${X(s).toFixed(1)},${Y(z).toFixed(1)}`).join('') + 'Z')
  return { terLine, terFill, nb, nbCut, bodies }
})

/** Bebauung hinter der Ebene als fertiger SVG-Text (viele Flächen, daher ohne Vue-Knoten je Fläche) */
const behindSvg = computed(() => {
  const m = model.value, { X, Y } = view.value
  return m.behind.length ? viewSvg(m.behind, X, Y, Math.max(tiefe.value, 1)) : ''
})
const limitLines = computed(() => {
  const m = model.value, { X, Y } = view.value
  const g = m.grenzen.length >= 2 ? [Math.min(...m.grenzen), Math.max(...m.grenzen)] : [m.s0, m.s1]
  const uv = props.result?.umgebung?.verstoss
  return m.limits.map(l => ({ x0: X(g[0]), x1: X(g[1]), y: Y(l.z), over: l.over, text: `${l.label} ${de(l.z)}${l.over ? ' überschritten' : ''}`,
    color: l.umg ? (l.over && uv ? C.v : '#c06a00') : l.over ? C.v : '#b0001a' }))
})
const ownTagPos = computed(() => {
  const m = model.value, { X, Y } = view.value
  return m.ownTags.map(t => ({ ...t, x: X(t.s1), x0: X(t.s0), yNull: Y(t.nullhoehe), yOk: Y(t.ok), yFirst: Y(t.first), hasFirst: t.first > t.ok + 0.3 }))
})
const labelPos = computed(() => {
  const m = model.value, { X, Y } = view.value
  const placed: { x: number; y: number; w: number }[] = []
  const out: { x: number; y: number; text: string }[] = []
  // eigene Koten zuerst belegen
  for (const t of ownTagPos.value) placed.push({ x: t.x + 40, y: t.yOk, w: 80 }, { x: t.x + 40, y: t.yFirst, w: 80 })
  for (const l of m.labels) {
    const text = l.first > l.traufe + 0.3 ? `F ${de(l.first)} · T ${de(l.traufe)}` : `OK ${de(l.first)}`
    const w = text.length * 4.6, x = X(l.s)
    let y = Y(l.first) - 4
    for (let k = 0; k < 4 && placed.some(p => Math.abs(p.x - x) < (p.w + w) / 2 + 4 && Math.abs(p.y - y) < 11); k++) y -= 11
    if (placed.some(p => Math.abs(p.x - x) < (p.w + w) / 2 + 4 && Math.abs(p.y - y) < 11)) continue
    placed.push({ x, y, w }); out.push({ x, y, text })
  }
  return out
})

/** ±0,00 gegenüber dem Gelände an den Außenkanten (Mittel) */
function gelaendeText(c: { b: Body; p: { s0: number; s1: number } }) {
  const f = model.value.f
  const zs = [c.p.s0, c.p.s1].map(s => props.terrain(...at(f, s))).filter((z): z is number => z !== null)
  if (!zs.length) return ''
  const d = c.b.nullhoehe - zs.reduce((a, b) => a + b, 0) / zs.length
  return `${d >= 0 ? '+' : '−'}${de(Math.abs(d))} m über Gelände (Mittel)`
}
const dragTag = computed(() => {
  const di = dragInfo.value; if (!di) return null
  const c = paths.value.bodies.find(x => x.b.id === di.id); if (!c) return null
  const sign = di.dz > 0.004 ? '+' : di.dz < -0.004 ? '−' : '±'
  return { x: (c.x0 + c.x1) / 2, y: Math.min(c.yFirst, c.yTop) - 6, text: `±0,00 = ${de(di.nullhoehe)}  (${sign}${de(Math.abs(di.dz))} m)` }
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

// Körper ziehen: waagerecht = entlang der Schnittlinie, senkrecht = Höhe (±0,00).
// Die ersten Pixel entscheiden die Richtung, mit Umschalttaste frei in beide Richtungen.
let drag: { id: string; kind: 'move' | 'null'; x0: number; y0: number; body: Body; axis: 'h' | 'v' | null } | null = null
const dragInfo = ref<{ id: string; dz: number; nullhoehe: number } | null>(null)
function down(ev: PointerEvent, b: Body, kind: 'move' | 'null') {
  if (props.readonly) return
  ev.stopPropagation()
  emit('select', b.id)
  frozen.value = frame.value
  const m = model.value
  frozenBox.value = { s0: m.s0, s1: m.s1, zmin: m.zmin, zmax: m.zmax }
  drag = { id: b.id, kind, x0: ev.clientX, y0: ev.clientY, body: JSON.parse(JSON.stringify(b)), axis: kind === 'null' ? 'v' : null }
  svgEl.value?.setPointerCapture(ev.pointerId)
  emit('dragstart')
}
function move(ev: PointerEvent) {
  if (!drag) return
  const k = view.value.k, f = frame.value
  const dx = ev.clientX - drag.x0, dy = drag.y0 - ev.clientY
  if (drag.kind === 'move' && !ev.shiftKey && !drag.axis) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 5) return
    drag.axis = Math.abs(dx) >= Math.abs(dy) ? 'h' : 'v'
  }
  const free = drag.kind === 'move' && ev.shiftKey
  const patch: Partial<Body> = {}
  if (free || drag.axis === 'h') {
    const ds = Math.round((dx / k) / 0.05) * 0.05
    patch.x = Math.round((drag.body.x + f.d[0] * ds) * 100) / 100
    patch.y = Math.round((drag.body.y + f.d[1] * ds) * 100) / 100
  }
  if (free || drag.axis === 'v') {
    // 1 cm, bei grobem Maßstab 5 cm
    const step = k < 12 ? 0.05 : 0.01
    const dz = Math.round((dy / k) / step) * step
    patch.nullhoehe = Math.round((drag.body.nullhoehe + dz) * 100) / 100
    dragInfo.value = { id: drag.id, dz: patch.nullhoehe - drag.body.nullhoehe, nullhoehe: patch.nullhoehe }
  } else dragInfo.value = null
  emit('drag', drag.id, patch)
}
function up(ev: PointerEvent) {
  if (!drag) return
  svgEl.value?.releasePointerCapture(ev.pointerId)
  drag = null; frozen.value = null; frozenBox.value = null; dragInfo.value = null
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
      <button :class="{ on: art === 'schnitt' }" @click="setArt('schnitt')">Schnitt</button>
      <button :class="{ on: art === 'ansicht' }" class="gap" @click="setArt('ansicht')">Ansicht</button>
      <button v-for="md in MODES" :key="md" :class="{ on: md === mode }" @click="emit('update:mode', md)">{{ MODE_LABEL[md] }}</button>
      <label class="tiefe" title="Wie weit die Bebauung hinter der Schnittebene gezeigt wird">Tiefe
        <select :value="tiefe" @change="setTiefe(Number(($event.target as HTMLSelectElement).value))">
          <option v-for="t in TIEFEN" :key="t" :value="t">{{ t === 0 ? 'aus' : `${t} m` }}</option>
        </select></label>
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
        <!-- Bebauung dahinter (Ansicht) -->
        <clipPath :id="clipId"><rect :x="view.X(model.s0)" y="0" :width="view.X(model.s1) - view.X(model.s0)" :height="view.H" /></clipPath>
        <g pointer-events="none" :clip-path="`url(#${clipId})`" v-html="behindSvg" />
        <!-- Gelände -->
        <path :d="paths.terFill" fill="url(#schraffur)" stroke="none" />
        <path :d="paths.terLine" fill="none" stroke="#000" stroke-width="1.6" />
        <!-- Nachbargebäude im Schnitt -->
        <path v-for="(d, i) in paths.nbCut" :key="'c' + i" :d="d" fill="#d4d4d4" stroke="#000" stroke-width="1.3" stroke-linejoin="round" pointer-events="none" />
        <path v-for="(d, i) in paths.nb" :key="'n' + i" :d="d" fill="#e6e6e6" stroke="#555" stroke-width="1" pointer-events="none" />
        <!-- Höhenkoten der Nachbarn -->
        <text v-for="(l, i) in labelPos" :key="'l' + i" :x="l.x" :y="l.y" font-size="8.5" fill="#555" text-anchor="middle" pointer-events="none">{{ l.text }}</text>
        <!-- Ansicht: Höhenkoten der eigenen Körper -->
        <g v-for="t in ownTagPos" :key="'o' + t.id" pointer-events="none" font-size="9">
          <line :x1="t.x" :x2="t.x + 34" :y1="t.yOk" :y2="t.yOk" stroke="#000" stroke-width="0.8" />
          <text :x="t.x + 36" :y="t.yOk + 3">OK Wand {{ de(t.ok) }}</text>
          <template v-if="t.hasFirst">
            <line :x1="t.x" :x2="t.x + 34" :y1="t.yFirst" :y2="t.yFirst" stroke="#000" stroke-width="0.8" />
            <text :x="t.x + 36" :y="t.yFirst + 3">First {{ de(t.first) }}</text>
          </template>
          <line :x1="t.x0 - 34" :x2="t.x0" :y1="t.yNull" :y2="t.yNull" :stroke="C.null" stroke-width="1" />
          <text :x="t.x0 - 6" :y="t.yNull - 4" :fill="C.null" text-anchor="end">±0,00 = {{ de(t.nullhoehe) }}</text>
        </g>
        <!-- maximale Bebauungshöhe -->
        <g v-for="(l, i) in limitLines" :key="'h' + i" pointer-events="none">
          <line :x1="l.x0" :x2="l.x1" :y1="l.y" :y2="l.y" :stroke="l.color" :stroke-width="l.over ? 1.6 : 1.1" :stroke-dasharray="i === 0 ? '10 4' : '4 3'" />
          <text :x="l.x0 + 4" :y="l.y - 4" font-size="9" :fill="l.color" text-anchor="start" :font-weight="l.over ? 700 : 400">{{ l.text }}</text>
        </g>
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
                :style="{ cursor: readonly ? 'default' : 'move' }" @pointerdown="down($event, c.b, 'move')">
            <title v-if="!readonly">Ziehen: waagerecht verschieben oder senkrecht die Höhe (±0,00) ändern. Umschalttaste: frei in beide Richtungen.</title>
          </path>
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
            <text v-if="!readonly" :x="c.x0 - 6" :y="c.yNull + 23" font-size="8" fill="#777" text-anchor="end">{{ gelaendeText(c) }}</text>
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
        <!-- Höhe beim Ziehen -->
        <g v-if="dragTag" pointer-events="none">
          <rect :x="dragTag.x - 92" :y="dragTag.y - 30" width="184" height="20" fill="#000" rx="2" />
          <text :x="dragTag.x" :y="dragTag.y - 16" font-size="10.5" fill="#fff" text-anchor="middle">{{ dragTag.text }}</text>
        </g>
        <!-- Maßstabsleiste, Titel -->
        <g :transform="`translate(14, ${view.H - 16})`">
          <rect x="0" y="-5" :width="scale.px / 2" height="5" fill="#000" />
          <rect :x="scale.px / 2" y="-5" :width="scale.px / 2" height="5" fill="#fff" stroke="#000" stroke-width="0.8" />
          <text x="0" y="9" font-size="9">0</text>
          <text :x="scale.px" y="9" font-size="9" text-anchor="end">{{ scale.len }} m</text>
        </g>
        <text :x="view.W - 10" :y="view.H - 8" font-size="9" text-anchor="end" fill="#555">{{ model.f.titel }} · Höhen m ü. NHN</text>
        <text v-if="!model.cuts.length && !model.ansicht" :x="view.W / 2" :y="20" font-size="10" text-anchor="middle" fill="#777">Die Schnittlinie trifft keinen Baukörper.</text>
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
.modes button.gap { margin-right: 8px; }
.tiefe { display: flex; align-items: center; gap: 4px; font-size: 11px; margin-left: 8px; }
.tiefe select { font-size: 11px; padding: 1px 2px; width: auto; }
.area { flex: 1; min-height: 0; position: relative; overflow: hidden; }
svg { display: block; touch-action: none; user-select: none; }
</style>
