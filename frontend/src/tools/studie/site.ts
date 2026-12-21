// Brücke zwischen der Umgebungsszene (Backend) und dem Regelmodul.
// Lokale Koordinaten in m relativ zum Projektnullpunkt (x Ost, y Nord),
// Höhen absolut in m ü. NHN.
import { toRaw } from 'vue'
import { decodeF32 } from '../../geo'
import type { Scene } from '../../stores/umgebung'
import type { Project } from '../../api/client'
import { area, distToRing, inside, type P, type Ring } from '../../rules/geometry'
import type { Baurecht, Bestandshaus, Body, BodyType, Hoehenbegrenzung, Site } from '../../rules/engine'
import { corners, hoehenOf } from '../../rules/engine'
import { sid } from '../../rules/storeys'

export type Terrain = (x: number, y: number) => number | null

/** Bilineare Abfrage des Geländerasters der Szene, Ergebnis in m ü. NHN */
export function terrainSampler(scene: Scene): Terrain {
  // ohne Vue-Proxy: die Prüfung fragt das Raster beim Ziehen tausendfach ab
  const s = toRaw(scene)
  const t = s.gelaende, h = decodeF32(t.heights), H = s.nullpunkt.H
  return (x, y) => {
    const c = (x - t.x0) / t.cell, r = (t.y0 - y) / t.cell
    if (c < 0 || r < 0 || c > t.cols - 1 || r > t.rows - 1) return null
    const c0 = Math.min(Math.floor(c), t.cols - 2), r0 = Math.min(Math.floor(r), t.rows - 2)
    const fc = c - c0, fr = r - r0
    const z00 = h[r0 * t.cols + c0], z01 = h[r0 * t.cols + c0 + 1]
    const z10 = h[(r0 + 1) * t.cols + c0], z11 = h[(r0 + 1) * t.cols + c0 + 1]
    if ([z00, z01, z10, z11].some(Number.isNaN)) return null
    return H + (z00 * (1 - fc) + z01 * fc) * (1 - fr) + (z10 * (1 - fc) + z11 * fc) * fr
  }
}

export function buildSite(scene: Scene, p: Project, terrain: Terrain, hidden: string[] = []): Site {
  // Szene ohne Vue-Proxy: die Grenzprüfung liest die Umringe beim Ziehen sehr oft
  const s = toRaw(scene)
  const own = s.flurstuecke.find(f => f.eigen)
  const parcel: Ring[] | null = own ? own.ring : null
  const geo = own ? own.ring.reduce((a, r) => a + Math.abs(area(r)), 0) : null
  return {
    terrain,
    parcel,
    parcelArea: p.data.grundstueck.flaeche_amtlich ?? geo,
    neighbours: s.flurstuecke.filter(f => !f.eigen).map(f => ({ id: f.id, nummer: f.nummer, ring: f.ring })),
    publicAreas: s.nutzung ? s.nutzung.filter(n => n.oeffentlich).flatMap(n => n.ring) : null,
    umgebung: umgebungsHaeuser(s, parcel, hidden),
    bestand: bestandHaeuser(s, parcel, hidden),
  }
}

/** Gebäude auf dem eigenen Grundstück, die nicht ausgeblendet (abgerissen) sind */
function bestandHaeuser(s: Scene, parcel: Ring[] | null, hidden: string[]): Bestandshaus[] {
  if (!parcel) return []
  return s.gebaeude.filter(g => !hidden.includes(g.id) && (g.umring?.length ?? 0) >= 3 && Number.isFinite(g.traufe) && g.traufe > 0
    && parcel.some(r => inside(g.mitte, r)))
    .map(g => ({ id: g.id, ring: g.umring as P[], first: g.first, traufe: g.traufe, adresse: g.adresse || undefined }))
}

/** Nachbarhäuser mit Trauf- und Firsthöhe und Abstand zum Grundstück (0 = auf dem Grundstück) */
function umgebungsHaeuser(s: Scene, parcel: Ring[] | null, hidden: string[]) {
  if (!parcel) return []
  return s.gebaeude.filter(g => !hidden.includes(g.id) && Number.isFinite(g.first) && g.first > 0).map(g => {
    const pts: P[] = g.umring?.length ? g.umring : [g.mitte]
    let d = Infinity
    for (const q of pts) for (const r of parcel) d = Math.min(d, inside(q, r) ? 0 : distToRing(q, r))
    return { id: g.id, first: g.first, traufe: g.traufe, abstand: d, adresse: g.adresse || undefined }
  })
}

export function parcelCenter(s: Scene): P {
  const own = s.flurstuecke.find(f => f.eigen)
  return own ? own.label : [0, 0]
}

/** Höchster Geländepunkt unter dem Baukörper (Ecken und Raster im Inneren) */
export function terrainUnder(b: Body, terrain: Terrain): { min: number; max: number } | null {
  const c = corners(b)
  const zs: number[] = []
  for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
    const u = i / 4, v = j / 4
    const x = c[0][0] + (c[1][0] - c[0][0]) * u + (c[3][0] - c[0][0]) * v
    const y = c[0][1] + (c[1][1] - c[0][1]) * u + (c[3][1] - c[0][1]) * v
    const z = terrain(x, y)
    if (z !== null) zs.push(z)
  }
  return zs.length ? { min: Math.min(...zs), max: Math.max(...zs) } : null
}

export const TYP_LABEL: Record<BodyType, string> = {
  haupt: 'Hauptgebäude', garage: 'Garage', carport: 'Carport', nebenanlage: 'Nebenanlage',
}

export interface Geschoss { eg: number; og: number; lichte: number }

export function newBody(typ: BodyType, at: P, existing: Body[], gs: Geschoss, terrain: Terrain, drehung = 0): Body {
  const n = existing.filter(b => b.typ === typ).length + 1
  const haupt = typ === 'haupt'
  const b: Body = {
    id: Math.random().toString(36).slice(2, 9),
    name: `${TYP_LABEL[typ]} ${n}`,
    typ, x: Math.round(at[0] * 10) / 10, y: Math.round(at[1] * 10) / 10,
    laenge: haupt ? 12 : typ === 'nebenanlage' ? 3 : 6, breite: haupt ? 10 : typ === 'nebenanlage' ? 3 : 3,
    drehung,
    geschossliste: haupt
      ? [{ id: sid(), name: '', art: 'voll', hoehe: gs.eg, lichte: gs.lichte }, { id: sid(), name: '', art: 'voll', hoehe: gs.og, lichte: gs.lichte }]
      : [{ id: sid(), name: '', art: 'voll', hoehe: 2.8, lichte: 2.5 }],
    wandhoehe: haupt ? null : typ === 'nebenanlage' ? 2.5 : 2.8,
    nullhoehe: 0,
    dach: { form: 'flach', neigung: haupt ? 35 : 0, first: 'laengs' },
  }
  const t = terrainUnder(b, terrain)
  b.nullhoehe = t ? Math.ceil(t.max * 100) / 100 : 0
  return b
}

export function defaultBaurecht(): Baurecht {
  return {
    gebietstyp: 'regel', gebaeudeklasse: null, wohngebaeude: true,
    grz_max: null, gfz_max: null, vollgeschosse_max: null,
    wandhoehe_max_nhn: null, firsthoehe_max_nhn: null, tiefe_satzung_faktor: null,
    baugrenzen: [], baulinien: [], sperrflaechen: [],
  }
}

// ------------------------------------------------------------------ Körpergeometrie

type V3 = [number, number, number]

/** Dreiecke für Wände und Dach eines Baukörpers in lokalen Koordinaten (x, y, z absolut). */
export function bodyTriangles(b: Body, bottom: number, wh: number, dh: number): { wand: V3[]; dach: V3[] } {
  const a = (b.drehung * Math.PI) / 180, ux: P = [Math.cos(a), Math.sin(a)], uy: P = [-Math.sin(a), Math.cos(a)]
  const L = (u: number, v: number, z: number): V3 => [b.x + ux[0] * u + uy[0] * v, b.y + ux[1] * u + uy[1] * v, z]
  const hx = b.laenge / 2, hy = b.breite / 2, top = b.nullhoehe + wh
  const wand: V3[] = [], dach: V3[] = []
  const quad = (o: V3[], p: V3, q: V3, r: V3, s: V3) => o.push(p, q, r, p, r, s)
  const cs: [number, number][] = [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]]
  for (let i = 0; i < 4; i++) {
    const [u0, v0] = cs[i], [u1, v1] = cs[(i + 1) % 4]
    quad(wand, L(u0, v0, bottom), L(u1, v1, bottom), L(u1, v1, top), L(u0, v0, top))
  }
  // Dach in Firstkoordinaten: A entlang des Firsts, B quer dazu
  const laengs = b.dach.first === 'laengs'
  const ha = laengs ? hx : hy, hb = laengs ? hy : hx
  const F = (A: number, B: number, z: number) => laengs ? L(A, B, z) : L(B, A, z)
  const R = top + dh
  switch (b.dach.form) {
    case 'flach': quad(dach, L(-hx, -hy, top), L(hx, -hy, top), L(hx, hy, top), L(-hx, hy, top)); break
    case 'sattel':
      quad(dach, F(-ha, -hb, top), F(ha, -hb, top), F(ha, 0, R), F(-ha, 0, R))
      quad(dach, F(ha, hb, top), F(-ha, hb, top), F(-ha, 0, R), F(ha, 0, R))
      wand.push(F(-ha, hb, top), F(-ha, -hb, top), F(-ha, 0, R), F(ha, -hb, top), F(ha, hb, top), F(ha, 0, R))
      break
    case 'walm': {
      const r = Math.max(0, ha - hb)
      quad(dach, F(-ha, -hb, top), F(ha, -hb, top), F(r, 0, R), F(-r, 0, R))
      quad(dach, F(ha, hb, top), F(-ha, hb, top), F(-r, 0, R), F(r, 0, R))
      dach.push(F(-ha, hb, top), F(-ha, -hb, top), F(-r, 0, R), F(ha, -hb, top), F(ha, hb, top), F(r, 0, R))
      break
    }
    case 'pult': {
      // laengs: Wand 0 (B = -hb) tief, Wand 2 hoch; quer: Wand 1 (B = +hb) tief, Wand 3 hoch
      const s = laengs ? 1 : -1
      const lo = -s * hb, hi = s * hb
      quad(dach, F(-ha, lo, top), F(ha, lo, top), F(ha, hi, R), F(-ha, hi, R))
      quad(wand, F(-ha, hi, top), F(ha, hi, top), F(ha, hi, R), F(-ha, hi, R))
      wand.push(F(-ha, lo, top), F(-ha, hi, top), F(-ha, hi, R), F(ha, lo, top), F(ha, hi, top), F(ha, hi, R))
      break
    }
  }
  return { wand, dach }
}

/** Wand zur Straße (öffentliche Fläche am nächsten), sonst Wand 0 */
export function streetWall(b: Body, pub: Ring[] | null): number {
  const c = corners(b)
  let best = 0, bd = Infinity
  for (let i = 0; i < 4; i++) {
    const a = c[i], e = c[(i + 1) % 4], m: P = [(a[0] + e[0]) / 2, (a[1] + e[1]) / 2]
    const dx = e[0] - a[0], dy = e[1] - a[1], l = Math.hypot(dx, dy), n: P = [dy / l, -dx / l]
    for (let d = 0.5; d <= 40 && d < bd; d += 0.5)
      if ((pub ?? []).some(r => inside([m[0] + n[0] * d, m[1] + n[1] * d], r))) { bd = d; best = i; break }
  }
  return best
}

/** Himmelsrichtung, von der aus die Straßenansicht gezeichnet wird (N, O, S, W) */
export function streetView(b: Body, pub: Ring[] | null): 'N' | 'O' | 'S' | 'W' {
  const c = corners(b), i = streetWall(b, pub), a = c[i], e = c[(i + 1) % 4]
  const dx = e[0] - a[0], dy = e[1] - a[1]
  const n: P = [dy, -dx]
  return Math.abs(n[0]) > Math.abs(n[1]) ? (n[0] > 0 ? 'O' : 'W') : (n[1] > 0 ? 'N' : 'S')
}

/** Höhenbegrenzung des Grundstücks: am Projekt gespeichert, sonst alte Einträge der Variante */
export function grundstueckHoehen(p: Project | null, br: Baurecht): Hoehenbegrenzung {
  return p?.data.hoehen ?? hoehenOf(br)
}

/** Baurecht der Variante mit der Höhenbegrenzung des Grundstücks */
export function mitGrundstueck(p: Project | null, br: Baurecht): Baurecht {
  return { ...br, hoehen: grundstueckHoehen(p, br) }
}

/**
 * Vorschlag für Traufe und First eines Dachgeschosses aus der Nachbarbebauung:
 * Häuser mit geneigtem Dach im Umkreis, Median von Traufe und First (m ü. NHN).
 */
export function dachVorschlag(site: Site | null, radius = 50): { traufe: number; first: number; n: number; radius: number } | null {
  const l = (site?.umgebung ?? []).filter(h => h.abstand <= radius && h.first > h.traufe + 0.5)
  if (!l.length) return null
  const med = (v: number[]) => { const a = [...v].sort((x, y) => x - y), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2 }
  return { traufe: med(l.map(h => h.traufe)), first: med(l.map(h => h.first)), n: l.length, radius }
}

/** Dachneigung aus Kniestock und Firsthöhe über dem DG-Fußboden (Grad) */
export function neigungAus(b: Body, kniestock: number, firstUeberFfb: number): number {
  const span = b.dach.first === 'laengs' ? b.breite : b.laenge
  const run = b.dach.form === 'pult' ? span : span / 2
  const h = Math.max(0.1, firstUeberFfb - kniestock)
  return Math.round((Math.atan(h / run) * 180) / Math.PI * 10) / 10
}

// ------------------------------------------------------------------ Grundstücksgrenzen zum Ausrichten

export interface GrenzKante { nr: number; a: P; b: P; laenge: number; winkel: number; richtung: string; strasse: boolean }

/**
 * Kanten des eigenen Grundstücks zum Ausrichten: fast gerade aufeinanderfolgende Kanten (< 4°) zusammengefasst,
 * nur Kanten ab 2 m. winkel = Drehung, bei der die Länge des Baukörpers parallel zur Kante liegt (0–180°).
 */
export function grenzKanten(site: Site | null): GrenzKante[] {
  const ring = site?.parcel?.[0]
  if (!ring || ring.length < 3) return []
  let pts = [...ring]
  if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop()
  if (area(pts) < 0) pts.reverse()
  const ang = (a: P, b: P) => Math.atan2(b[1] - a[1], b[0] - a[0])
  const diff = (x: number, y: number) => Math.abs(Math.atan2(Math.sin(x - y), Math.cos(x - y)))
  // Start an einer echten Ecke, damit eine zusammengefasste Kante nicht über den Ringanfang läuft
  const n = pts.length
  const corner = (i: number) => diff(ang(pts[(i - 1 + n) % n], pts[i]), ang(pts[i], pts[(i + 1) % n])) > (4 * Math.PI) / 180
  const s0 = pts.findIndex((_, i) => corner(i))
  if (s0 > 0) pts = [...pts.slice(s0), ...pts.slice(0, s0)]
  // Bögen (viele kurze Stücke, z. B. an der Straße) werden zu einer Sehne zusammengefasst
  const segs: [P, P][] = []
  const dist = (a: P, b: P) => Math.hypot(b[0] - a[0], b[1] - a[1])
  let prev: [P, P] | null = null
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n]
    const last = segs[segs.length - 1]
    const d = prev ? diff(ang(prev[0], prev[1]), ang(a, b)) : Math.PI
    const bogen = prev && dist(prev[0], prev[1]) < 8 && dist(a, b) < 8 && d < (25 * Math.PI) / 180
    if (last && (d < (4 * Math.PI) / 180 || bogen)) last[1] = b
    else segs.push([a, b])
    prev = [a, b]
  }
  const out: GrenzKante[] = []
  for (const [a, b] of segs) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (L < 2) continue
    const dx = (b[0] - a[0]) / L, dy = (b[1] - a[1]) / L, nrm: P = [dy, -dx]
    const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    const strasse = (site?.publicAreas ?? []).some(r => [1, 3].some(d => inside([m[0] + nrm[0] * d, m[1] + nrm[1] * d], r)))
    const w = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 180
    const richtung = ['Ost', 'Nordost', 'Nord', 'Nordwest', 'West', 'Südwest', 'Süd', 'Südost'][Math.round(((Math.atan2(nrm[1], nrm[0]) * 180) / Math.PI + 360) / 45) % 8]
    out.push({ nr: 0, a, b, laenge: L, winkel: Math.round(w * 10) / 10, richtung, strasse })
  }
  out.forEach((k, i) => (k.nr = i + 1))
  return out
}

/** Drehung parallel zur Straße (längste Kante an einer öffentlichen Fläche), sonst null */
export function strassenWinkel(site: Site | null): number | null {
  const s = grenzKanten(site).filter(k => k.strasse)
  return s.length ? s.reduce((x, k) => (k.laenge > x.laenge ? k : x)).winkel : null
}
