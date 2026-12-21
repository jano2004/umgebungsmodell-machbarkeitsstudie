// Nachbarbebauung für Schnitte und Ansichten aus den LoD2-Flächen der Szene.
// Schnitt: Dreiecke mit der senkrechten Schnittebene schneiden, Ansicht: Dreiecke
// hinter der Ebene auf sie projizieren und von hinten nach vorn zeichnen (Maleralgorithmus).
// Lokale Koordinaten x Ost, y Nord in m, Höhen absolut in m ü. NHN.
import { decodeF32 } from '../../geo'
import type { Scene } from '../../stores/umgebung'
import type { Body } from '../../rules/engine'
import { roofHeight, topBody, totalWallHeight, wallHeight } from '../../rules/engine'
import { staffelOf } from '../../rules/storeys'
import type { P } from '../../rules/geometry'
import { bodyTriangles, type Terrain } from './site'
import type { Frame } from './section'

export interface Mesh3 {
  id: string
  pos: Float32Array          // Dreiecke x, y, z (z absolut)
  dach: number               // Anzahl Werte der Dachdreiecke am Anfang von pos
  fe: Uint8Array             // je Dreieck: Bit 0..2 = Kante ab, bc, ca ist Körperkante
  bb: [number, number, number, number]
  traufe: number; first: number; mitte: P
}

const cache = new WeakMap<object, Mesh3[]>()

/** LoD2-Flächen aller Nachbargebäude, einmal je Szene entschlüsselt */
export function neighbourMeshes(scene: Scene): Mesh3[] {
  const hit = cache.get(scene); if (hit) return hit
  const H = scene.nullpunkt.H
  const out: Mesh3[] = []
  for (const g of scene.gebaeude) {
    const d = decodeF32(g.dach), w = decodeF32(g.wand)
    if (!d.length && !w.length) continue
    const pos = new Float32Array(d.length + w.length)
    pos.set(d, 0); pos.set(w, d.length)
    const bb: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity]
    for (let i = 0; i < pos.length; i += 3) {
      pos[i + 2] += H
      bb[0] = Math.min(bb[0], pos[i]); bb[1] = Math.min(bb[1], pos[i + 1]); bb[2] = Math.max(bb[2], pos[i]); bb[3] = Math.max(bb[3], pos[i + 1])
    }
    out.push({ id: g.id, pos, dach: d.length, fe: featureEdges(pos), bb, traufe: g.traufe, first: g.first, mitte: g.mitte })
  }
  cache.set(scene, out)
  return out
}

/** Kanten, die eine Körperkante sind (Rand oder Knick > ~25°), keine Kanten der Dreiecksteilung */
export function featureEdges(pos: Float32Array | number[]): Uint8Array {
  const n = pos.length / 9, fe = new Uint8Array(n)
  const nrm: [number, number, number][] = []
  for (let t = 0; t < n; t++) {
    const o = t * 9
    const ux = pos[o + 3] - pos[o], uy = pos[o + 4] - pos[o + 1], uz = pos[o + 5] - pos[o + 2]
    const vx = pos[o + 6] - pos[o], vy = pos[o + 7] - pos[o + 1], vz = pos[o + 8] - pos[o + 2]
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx
    const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l
    nrm.push([x, y, z])
  }
  const key = (o: number) => `${Math.round(pos[o] * 50)},${Math.round(pos[o + 1] * 50)},${Math.round(pos[o + 2] * 50)}`
  const edges = new Map<string, [number, number][]>()
  for (let t = 0; t < n; t++) for (let e = 0; e < 3; e++) {
    const a = key(t * 9 + e * 3), b = key(t * 9 + ((e + 1) % 3) * 3)
    const k = a < b ? a + '|' + b : b + '|' + a
    const l = edges.get(k); if (l) l.push([t, e]); else edges.set(k, [[t, e]])
  }
  for (const l of edges.values()) {
    let feature = l.length === 1
    if (!feature) {
      const [t0] = l[0]
      feature = l.some(([t]) => Math.abs(nrm[t][0] * nrm[t0][0] + nrm[t][1] * nrm[t0][1] + nrm[t][2] * nrm[t0][2]) < 0.9)
    }
    if (feature) for (const [t, e] of l) fe[t] |= 1 << e
  }
  return fe
}

/** Blickrichtung der Zeichnung (in die Tiefe): rechts = d, Blick = d um 90° gedreht */
export const viewDir = (f: Frame): P => [-f.d[1], f.d[0]]

// ------------------------------------------------------------------ Schnitt

/** Schnittlinien eines Gebäudes mit der Ebene: geschlossene Polygone in (s, z) */
export function cutMesh(m: Mesh3, f: Frame): [number, number][][] {
  const v = viewDir(f)
  const segs: [[number, number], [number, number]][] = []
  const p = m.pos
  for (let o = 0; o < p.length; o += 9) {
    const dd = [0, 1, 2].map(k => (p[o + k * 3] - f.o[0]) * v[0] + (p[o + k * 3 + 1] - f.o[1]) * v[1])
    const pts: [number, number][] = []
    for (let k = 0; k < 3; k++) {
      const k2 = (k + 1) % 3, a = dd[k], b = dd[k2]
      if ((a > 0) === (b > 0) || a === b) continue
      const t = a / (a - b)
      const x = p[o + k * 3] + (p[o + k2 * 3] - p[o + k * 3]) * t, y = p[o + k * 3 + 1] + (p[o + k2 * 3 + 1] - p[o + k * 3 + 1]) * t
      const z = p[o + k * 3 + 2] + (p[o + k2 * 3 + 2] - p[o + k * 3 + 2]) * t
      pts.push([(x - f.o[0]) * f.d[0] + (y - f.o[1]) * f.d[1], z])
    }
    if (pts.length === 2) segs.push([pts[0], pts[1]])
  }
  return chain(segs)
}

/** Strecken zu Linienzügen verketten (Endpunkte auf 2 cm gerundet) */
function chain(segs: [[number, number], [number, number]][]): [number, number][][] {
  const key = (q: [number, number]) => `${Math.round(q[0] * 50)},${Math.round(q[1] * 50)}`
  const at = new Map<string, number[]>()
  segs.forEach((s, i) => { for (const q of s) { const k = key(q); const l = at.get(k); if (l) l.push(i); else at.set(k, [i]) } })
  const used = new Uint8Array(segs.length)
  const out: [number, number][][] = []
  const next = (q: [number, number]): [number, number] | null => {
    for (const i of at.get(key(q)) ?? []) if (!used[i]) {
      used[i] = 1
      const [a, b] = segs[i]
      return key(a) === key(q) ? b : a
    }
    return null
  }
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue
    used[i] = 1
    const line: [number, number][] = [segs[i][0], segs[i][1]]
    for (let q = next(line[line.length - 1]); q; q = next(line[line.length - 1])) line.push(q)
    for (let q = next(line[0]); q; q = next(line[0])) line.unshift(q)
    if (line.length > 2) out.push(line)
  }
  return out
}

// ------------------------------------------------------------------ Ansicht

export type Kind = 0 | 1 | 2 | 3 | 4   // 0 Wand Nachbar, 1 Dach Nachbar, 2 Wand eigen, 3 Dach eigen, 4 Gelände
export interface VTri { s: number[]; z: number[]; depth: number; fe: number; kind: Kind }

/** Nachbardreiecke hinter der Ebene (Tiefe 0 … tiefe) in Zeichnungskoordinaten */
export function projectNeighbours(ms: Mesh3[], f: Frame, tiefe: number, s0: number, s1: number, hidden: string[]): VTri[] {
  const v = viewDir(f), out: VTri[] = []
  for (const m of ms) {
    if (hidden.includes(m.id)) continue
    // Grobtest über die Ecken der Umgrenzung
    const cs: P[] = [[m.bb[0], m.bb[1]], [m.bb[2], m.bb[1]], [m.bb[2], m.bb[3]], [m.bb[0], m.bb[3]]]
    const dps = cs.map(c => (c[0] - f.o[0]) * v[0] + (c[1] - f.o[1]) * v[1]), sps = cs.map(c => (c[0] - f.o[0]) * f.d[0] + (c[1] - f.o[1]) * f.d[1])
    if (Math.max(...dps) < 0 || Math.min(...dps) > tiefe || Math.max(...sps) < s0 || Math.min(...sps) > s1) continue
    pushTris(out, m.pos, m.fe, m.dach, f, v, tiefe, 0)
  }
  return out
}

function pushTris(out: VTri[], p: ArrayLike<number>, fe: Uint8Array, dachLen: number, f: Frame, v: P, tiefe: number, base: 0 | 2) {
  for (let o = 0, t = 0; o < p.length; o += 9, t++) {
    const s: number[] = [], z: number[] = []
    let dmin = Infinity, dmax = -Infinity, dsum = 0
    for (let k = 0; k < 3; k++) {
      const x = p[o + k * 3] - f.o[0], y = p[o + k * 3 + 1] - f.o[1]
      const d = x * v[0] + y * v[1]
      dmin = Math.min(dmin, d); dmax = Math.max(dmax, d); dsum += d
      s.push(x * f.d[0] + y * f.d[1]); z.push(p[o + k * 3 + 2])
    }
    if (dmax < 0 || dmin > tiefe) continue
    // senkrecht zur Blickrichtung stehende Flächen ohne Ausdehnung weglassen
    if (Math.abs((s[1] - s[0]) * (z[2] - z[0]) - (s[2] - s[0]) * (z[1] - z[0])) < 1e-4 && !fe[t]) continue
    out.push({ s, z, depth: dsum / 3, fe: fe[t], kind: (base + (o < dachLen ? 1 : 0)) as Kind })
  }
}

/** Eigene Baukörper als Dreiecke (ohne Keller, ab Gelände) */
export function projectBodies(bodies: Body[], f: Frame, tiefe: number, terrain: Terrain): VTri[] {
  const v = viewDir(f), out: VTri[] = []
  for (const b of bodies) {
    const bottom = b.nullhoehe - 0.3
    const parts = staffelOf(b)
      ? [bodyTriangles({ ...b, dach: { ...b.dach, form: 'flach' } }, bottom, wallHeight(b), 0), bodyTriangles(topBody(b), b.nullhoehe + wallHeight(b), totalWallHeight(b), roofHeight(b))]
      : [bodyTriangles(b, bottom, wallHeight(b), roofHeight(b))]
    for (const { wand, dach } of parts) {
      const all = [...dach, ...wand].flat()
      const fe = featureEdges(all)
      pushTris(out, all, fe, dach.length * 3, f, v, tiefe, 2)
    }
    void terrain
  }
  return out
}

/** Geländestreifen hinter der Ebene alle `step` m als Profile */
export function terrainStrips(terrain: Terrain, f: Frame, tiefe: number, s0: number, s1: number, zmin: number, step = 4): VTri[] {
  const v = viewDir(f), out: VTri[] = []
  for (let k = step; k <= tiefe + 1e-6; k += step) {
    const s: number[] = [], z: number[] = []
    for (let x = s0; x <= s1 + 1e-6; x += 1) {
      const q = terrain(f.o[0] + f.d[0] * x + v[0] * k, f.o[1] + f.d[1] * x + v[1] * k)
      if (q !== null) { s.push(x); z.push(q) }
    }
    if (s.length < 2) continue
    s.push(s[s.length - 1], s[0]); z.push(zmin, zmin)
    out.push({ s, z, depth: k, fe: 0, kind: 4 })
  }
  return out
}

/** Höhenkoten der nächsten Nachbargebäude in der Zeichnung */
export function neighbourLabels(ms: Mesh3[], f: Frame, tiefe: number, s0: number, s1: number, hidden: string[], max = 6) {
  const v = viewDir(f)
  return ms.filter(m => !hidden.includes(m.id)).map(m => {
    const x = m.mitte[0] - f.o[0], y = m.mitte[1] - f.o[1]
    return { s: x * f.d[0] + y * f.d[1], depth: x * v[0] + y * v[1], traufe: m.traufe, first: m.first }
  }).filter(l => l.depth > -6 && l.depth < tiefe && l.s > s0 + 2 && l.s < s1 - 2).sort((a, b) => a.depth - b.depth).slice(0, max)
}

const STROKE = (t: number) => { const g = Math.round(80 + 140 * Math.min(1, Math.max(0, t))); return `rgb(${g},${g},${g})` }
const FILL: Record<Kind, string> = { 0: '#ffffff', 1: '#efefef', 2: '#ffffff', 3: '#e6e6e6', 4: '#f4f4ef' }

/** SVG-Text der Ansicht: von hinten nach vorn, je Dreieck Fläche und Körperkanten */
export function viewSvg(tris: VTri[], X: (s: number) => number, Y: (z: number) => number, tiefe: number, verdeckt = false): string {
  const sorted = [...tris].sort((a, b) => b.depth - a.depth)
  const out: string[] = []
  for (const t of sorted) {
    const own = t.kind === 2 || t.kind === 3
    const stroke = own ? '#000' : STROKE(t.depth / Math.max(1, tiefe))
    const pts = t.s.map((s, i) => `${X(s).toFixed(1)},${Y(t.z[i]).toFixed(1)}`)
    if (t.kind === 4) {
      out.push(`<polygon points="${pts.join(' ')}" fill="${verdeckt ? 'none' : FILL[4]}" stroke="${stroke}" stroke-width="0.5"/>`)
      continue
    }
    // Fläche ohne Rand, mit hauchdünnem Rand in Flächenfarbe gegen Haarrisse; verdeckt = nur Kanten
    if (!verdeckt) out.push(`<polygon points="${pts.join(' ')}" fill="${FILL[t.kind]}" stroke="${FILL[t.kind]}" stroke-width="0.4"/>`)
    let d = ''
    for (let e = 0; e < 3; e++) if (t.fe & (1 << e)) d += `M${pts[e]}L${pts[(e + 1) % 3]}`
    if (d) out.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${own ? 1.1 : 0.7}" stroke-linecap="round"/>`)
  }
  return out.join('')
}

/** Sichtbare Körperkanten der Ansicht als Strecken [s0, z0, s1, z1] (für DXF).
 *  Ein Punkt gilt als verdeckt, wenn er in einer Fläche liegt, die näher liegt (wie der Maleralgorithmus).
 *  vorn: Flächen in der Ebene selbst (Schnittflächen, Gelände vor der Ansicht), verdecken alles dahinter. */
export function visibleEdges(tris: VTri[], vorn: [number, number][][] = [], step = 0.25): number[][] {
  const occ = [...tris.map(t => ({ s: t.s, z: t.z, depth: t.depth })), ...vorn.map(p => ({ s: p.map(q => q[0]), z: p.map(q => q[1]), depth: -1e9 }))]
  const G = 2, grid = new Map<string, number[]>()
  const bbs = occ.map((o, i) => {
    const b = [Math.min(...o.s), Math.min(...o.z), Math.max(...o.s), Math.max(...o.z)]
    for (let a = Math.floor(b[0] / G); a <= Math.floor(b[2] / G); a++) for (let c = Math.floor(b[1] / G); c <= Math.floor(b[3] / G); c++) {
      const k = a + ',' + c, l = grid.get(k); if (l) l.push(i); else grid.set(k, [i])
    }
    return b
  })
  const inside = (o: { s: number[]; z: number[] }, x: number, y: number) => {
    let c = false
    for (let i = 0, j = o.s.length - 1; i < o.s.length; j = i++) {
      if ((o.z[i] > y) !== (o.z[j] > y) && x < ((o.s[j] - o.s[i]) * (y - o.z[i])) / (o.z[j] - o.z[i]) + o.s[i]) c = !c
    }
    return c
  }
  const hidden = (x: number, y: number, depth: number) => {
    for (const i of grid.get(Math.floor(x / G) + ',' + Math.floor(y / G)) ?? []) {
      const o = occ[i], b = bbs[i]
      if (o.depth >= depth - 0.05 || x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue
      if (inside(o, x, y)) return true
    }
    return false
  }
  // Kanten einmal (gerundet), mit der kleinsten Tiefe
  const edges = new Map<string, { a: [number, number]; b: [number, number]; depth: number }>()
  for (const t of tris) {
    if (t.kind === 4) continue
    for (let e = 0; e < 3; e++) {
      if (!(t.fe & (1 << e))) continue
      const a: [number, number] = [t.s[e], t.z[e]], b: [number, number] = [t.s[(e + 1) % 3], t.z[(e + 1) % 3]]
      const ka = `${Math.round(a[0] * 50)},${Math.round(a[1] * 50)}`, kb = `${Math.round(b[0] * 50)},${Math.round(b[1] * 50)}`
      const k = ka < kb ? ka + '|' + kb : kb + '|' + ka
      const old = edges.get(k)
      if (!old || old.depth > t.depth) edges.set(k, { a, b, depth: t.depth })
    }
  }
  const out: number[][] = []
  for (const { a, b, depth } of edges.values()) {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step))
    let run: number | null = null
    for (let i = 0; i <= n; i++) {
      const vis = i < n && !hidden(a[0] + (b[0] - a[0]) * (i + 0.5) / n, a[1] + (b[1] - a[1]) * (i + 0.5) / n, depth)
      if (vis && run === null) run = i
      if (!vis && run !== null) {
        out.push([a[0] + (b[0] - a[0]) * run / n, a[1] + (b[1] - a[1]) * run / n, a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n])
        run = null
      }
    }
  }
  return out
}
