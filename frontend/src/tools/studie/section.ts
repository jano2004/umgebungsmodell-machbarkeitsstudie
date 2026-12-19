// Geometrie für den Schnitt: Schnittlinie, Schnitt durch Baukörper, Nachbargebäude und Gelände.
// Lokale Koordinaten x Ost, y Nord in m, Höhen in m ü. NHN.
import type { P, Ring } from '../../rules/geometry'
import { type Body, roofHeight, topBody, wallHeight } from '../../rules/engine'
import { staffelOf } from '../../rules/storeys'

export type SectionMode = 'quer' | 'laengs' | 'N' | 'O' | 'S' | 'W'
export interface Frame { o: P; d: P; mode: SectionMode; titel: string }

export const MODE_LABEL: Record<SectionMode, string> = { quer: 'quer', laengs: 'längs', N: 'Nord', O: 'Ost', S: 'Süd', W: 'West' }

/** Schnittlinie durch die Mitte des Körpers (oder den Punkt c). d zeigt in der Zeichnung nach rechts. */
export function sectionFrame(mode: SectionMode, b: Body | null, c: P): Frame {
  const o: P = b ? [b.x, b.y] : c
  const a = b ? (b.drehung * Math.PI) / 180 : 0
  const ux: P = [Math.cos(a), Math.sin(a)], uy: P = [-Math.sin(a), Math.cos(a)]
  switch (mode) {
    case 'quer': return { o, d: b ? uy : [0, 1], mode, titel: 'Querschnitt' }
    case 'laengs': return { o, d: b ? ux : [1, 0], mode, titel: 'Längsschnitt' }
    case 'N': return { o, d: [-1, 0], mode, titel: 'Schnitt, Blick nach Süden (von Nord)' }
    case 'O': return { o, d: [0, 1], mode, titel: 'Schnitt, Blick nach Westen (von Ost)' }
    case 'S': return { o, d: [1, 0], mode, titel: 'Schnitt, Blick nach Norden (von Süd)' }
    case 'W': return { o, d: [0, -1], mode, titel: 'Schnitt, Blick nach Osten (von West)' }
  }
}

export const at = (f: Frame, s: number): P => [f.o[0] + f.d[0] * s, f.o[1] + f.d[1] * s]
export const along = (f: Frame, p: P) => (p[0] - f.o[0]) * f.d[0] + (p[1] - f.o[1]) * f.d[1]

function local(b: Body) {
  const a = (b.drehung * Math.PI) / 180
  return { ux: [Math.cos(a), Math.sin(a)] as P, uy: [-Math.sin(a), Math.cos(a)] as P, hx: b.laenge / 2, hy: b.breite / 2 }
}

/** Oberkante (Wand bzw. Dach) des Körpers an einem Punkt, null außerhalb; mit Staffelgeschoss gestuft */
export function roofZ(b: Body, p: P): number | null {
  if (!staffelOf(b)) return roofZRaw(b, p)
  return roofZRaw(topBody(b), p) ?? roofZRaw({ ...b, dach: { ...b.dach, form: 'flach' } }, p)
}
function roofZRaw(b: Body, p: P): number | null {
  const { ux, uy, hx, hy } = local(b)
  const dx = p[0] - b.x, dy = p[1] - b.y
  const u = dx * ux[0] + dy * ux[1], v = dx * uy[0] + dy * uy[1]
  if (Math.abs(u) > hx + 1e-6 || Math.abs(v) > hy + 1e-6) return null
  const top = b.nullhoehe + wallHeight(b)
  const t = Math.tan((b.dach.neigung * Math.PI) / 180)
  const laengs = b.dach.first === 'laengs'
  const A = laengs ? u : v, B = laengs ? v : u, ha = laengs ? hx : hy, hb = laengs ? hy : hx
  switch (b.dach.form) {
    case 'sattel': return top + t * Math.max(0, hb - Math.abs(B))
    case 'walm': return top + t * Math.max(0, Math.min(hb - Math.abs(B), ha - Math.abs(A)))
    case 'pult': return top + t * (laengs ? B + hb : hb - B)
    default: return top
  }
}

/** Abschnitt [s0, s1] der Schnittlinie im Körper, null wenn nicht geschnitten */
export function cutInterval(b: Body, f: Frame): [number, number] | null {
  const { ux, uy, hx, hy } = local(b)
  const ox = f.o[0] - b.x, oy = f.o[1] - b.y
  let s0 = -Infinity, s1 = Infinity
  for (const [ax, h] of [[ux, hx], [uy, hy]] as [P, number][]) {
    const p0 = ox * ax[0] + oy * ax[1], dd = f.d[0] * ax[0] + f.d[1] * ax[1]
    if (Math.abs(dd) < 1e-9) { if (Math.abs(p0) > h) return null; continue }
    let a = (-h - p0) / dd, c = (h - p0) / dd
    if (a > c) [a, c] = [c, a]
    s0 = Math.max(s0, a); s1 = Math.min(s1, c)
  }
  return s1 - s0 > 1e-6 ? [s0, s1] : null
}

/** Schnittprofil eines Körpers: Oberkante entlang der Linie */
export function bodyProfile(b: Body, f: Frame): { s0: number; s1: number; top: [number, number][] } | null {
  const iv = cutInterval(b, f); if (!iv) return null
  const [s0, s1] = iv
  const n = Math.max(2, Math.ceil((s1 - s0) / 0.25))
  const top: [number, number][] = []
  const eps = 1e-4
  const ss = Array.from({ length: n + 1 }, (_, i) => s0 + (s1 - s0) * i / n)
  // Kanten des Staffelgeschosses als senkrechte Stufe
  const ti = staffelOf(b) ? cutInterval(topBody(b), f) : null
  if (ti) for (const t of ti) ss.push(t - 2e-3, t + 2e-3)
  ss.sort((x, y) => x - y)
  for (const s of ss) {
    if (s < s0 || s > s1) continue
    const z = roofZ(b, at(f, Math.min(s1 - eps, Math.max(s0 + eps, s))))
    if (z !== null) top.push([s, z])
  }
  return { s0, s1, top }
}

/** Abschnitte der Linie in einem Polygon (gerade/ungerade Regel) */
export function cutRing(ring: Ring, f: Frame): [number, number][] {
  const ss: number[] = []
  const nx = -f.d[1], ny = f.d[0]
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length]
    const da = (a[0] - f.o[0]) * nx + (a[1] - f.o[1]) * ny, db = (b[0] - f.o[0]) * nx + (b[1] - f.o[1]) * ny
    if ((da > 0) === (db > 0) || da === db) continue
    const t = da / (da - db)
    ss.push(along(f, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]))
  }
  ss.sort((x, y) => x - y)
  const out: [number, number][] = []
  for (let i = 0; i + 1 < ss.length; i += 2) if (ss[i + 1] - ss[i] > 0.05) out.push([ss[i], ss[i + 1]])
  return out
}

export { roofHeight }
