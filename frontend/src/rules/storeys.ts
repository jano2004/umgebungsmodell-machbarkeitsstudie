// Geschossliste eines Baukörpers: Untergeschosse, Vollgeschosse (EG, OGs),
// höchstens ein Staffel- oder Dachgeschoss oben. Höhen in m, Flächen in m².
// Lokale Koordinaten wie im Regelmodul (x Ost, y Nord).
import type { Body, RuleConfig } from './engine'

export type StoreyKind = 'unter' | 'voll' | 'staffel' | 'dach'

export interface Storey {
  id: string
  name: string                   // leer = automatisch (EG, 1. OG, SG, DG …)
  art: StoreyKind
  hoehe: number                  // Rohbauhöhe (OK FFB bis OK FFB); Dachgeschoss: ohne Bedeutung
  lichte: number                 // lichte Höhe; Dachgeschoss: aus dem Dach berechnet
  ruecksprung?: [number, number, number, number]  // nur Staffelgeschoss, je Wand 1–4 (Wand i wie corners)
  aufbau?: number                // nur Dachgeschoss: Fußboden- und Dachaufbau, von der Rohdachfläche abgezogen
  kniestock?: number             // nur Dachgeschoss: Wandhöhe über OK Rohdecke des Geschosses darunter bis zum Dachansatz
  erweiterung?: [number, number, number, number]  // nur Untergeschoss: Grundriss je Wand größer (+) oder kleiner (−) als das Haus
}

export const KIND_LABEL: Record<StoreyKind, string> = { unter: 'Untergeschoss', voll: 'Vollgeschoss', staffel: 'Staffelgeschoss', dach: 'Dachgeschoss' }
const RANK: Record<StoreyKind, number> = { unter: 0, voll: 1, staffel: 2, dach: 2 }
export const DG_AUFBAU = 0.4

export const sid = () => Math.random().toString(36).slice(2, 9)

/** Alte Daten (nur `geschosse`, `geschosshoehen`, `lichte_eg/og`) in eine Geschossliste umwandeln. */
export function migrateBody(b: Body): Body {
  const o = b as Body & { geschosse?: number; geschosshoehen?: number[]; lichte_eg?: number; lichte_og?: number }
  if (!Array.isArray(o.geschossliste) || !o.geschossliste.length) {
    const n = Math.max(1, Math.round(o.geschosse ?? 1))
    const gh = o.geschosshoehen?.length ? o.geschosshoehen : [2.75]
    o.geschossliste = Array.from({ length: n }, (_, i) => ({
      id: sid(), name: '', art: 'voll' as StoreyKind,
      hoehe: gh[i] ?? gh[gh.length - 1],
      lichte: (i === 0 ? o.lichte_eg : o.lichte_og) ?? 2.5,
    }))
  }
  delete o.geschosse; delete o.geschosshoehen; delete o.lichte_eg; delete o.lichte_og
  o.geschossliste = sortStoreys(o.geschossliste)
  return o
}

/** Reihenfolge von unten nach oben erzwingen: UG, Vollgeschosse, Staffel/Dach. Stabil innerhalb einer Art. */
export function sortStoreys(list: Storey[]): Storey[] {
  return list.map((s, i) => ({ s, i })).sort((a, b) => RANK[a.s.art] - RANK[b.s.art] || a.i - b.i).map(x => x.s)
}

/** Automatische Bezeichnung des Geschosses an Position i */
export function autoName(list: Storey[], i: number): string {
  const s = list[i]
  switch (s.art) {
    case 'staffel': return 'SG'
    case 'dach': return 'DG'
    case 'unter': {
      const k = list.slice(i).filter(x => x.art === 'unter').length   // von oben gezählt: 1. UG direkt unter EG
      return k === 1 ? 'UG' : `${k}. UG`
    }
    default: {
      const k = list.slice(0, i).filter(x => x.art === 'voll').length
      return k === 0 ? 'EG' : `${k}. OG`
    }
  }
}
export const storeyName = (list: Storey[], i: number) => list[i].name.trim() || autoName(list, i)

export const storeysOf = (b: Body): Storey[] => b.geschossliste ?? []
export const unterStoreys = (b: Body) => storeysOf(b).filter(s => s.art === 'unter')
export const vollStoreys = (b: Body) => storeysOf(b).filter(s => s.art === 'voll')
export const staffelOf = (b: Body): Storey | null => storeysOf(b).find(s => s.art === 'staffel') ?? null
export const dachgeschossOf = (b: Body): Storey | null => storeysOf(b).find(s => s.art === 'dach') ?? null

/** Höhe der Außenwände des ganzen Grundrisses über ±0,00 aus den Vollgeschossen */
export const baseFromStoreys = (b: Body) => vollStoreys(b).reduce((s, x) => s + x.hoehe, 0)
/** Kniestock des Dachgeschosses aus der Geschossliste (0 ohne Dachgeschoss) */
export const kniestockOf = (b: Body) => Math.max(0, dachgeschossOf(b)?.kniestock ?? 0)
/** Tiefe der Untergeschosse unter ±0,00 */
export const underDepth = (b: Body) => unterStoreys(b).reduce((s, x) => s + x.hoehe, 0)

export interface Rect { x: number; y: number; laenge: number; breite: number }

/** Grundriss des Hauses, je Wand nach innen versetzt (r > 0 kleiner, r < 0 größer); Wand 0: lokal −y, 1: +x, 2: +y, 3: −x */
export function insetRect(b: Body, r: [number, number, number, number]): Rect {
  const [r0, r1, r2, r3] = r.map(v => v || 0)
  const laenge = Math.max(0.5, b.laenge - r1 - r3), breite = Math.max(0.5, b.breite - r0 - r2)
  const du = (r3 - r1) / 2, dv = (r0 - r2) / 2
  const a = (b.drehung * Math.PI) / 180
  return { x: b.x + Math.cos(a) * du - Math.sin(a) * dv, y: b.y + Math.sin(a) * du + Math.cos(a) * dv, laenge, breite }
}

/** Grundriss des Staffelgeschosses nach den Rücksprüngen */
export function staffelRect(b: Body): Rect | null {
  const s = staffelOf(b); if (!s) return null
  return insetRect(b, (s.ruecksprung ?? [0, 0, 0, 0]).map(v => Math.max(0, v || 0)) as [number, number, number, number])
}

/** Grundriss eines Untergeschosses (Erweiterung je Wand) */
export function kellerRect(b: Body, s: Storey): Rect {
  const e = s.erweiterung ?? [0, 0, 0, 0]
  return insetRect(b, e.map(v => -(v || 0)) as [number, number, number, number])
}
/** Größter Untergeschoss-Grundriss oder null */
export function largestKeller(b: Body): Rect | null {
  let best: Rect | null = null
  for (const s of unterStoreys(b)) { const r = kellerRect(b, s); if (!best || r.laenge * r.breite > best.laenge * best.breite) best = r }
  return best
}
/** Ecken eines Rechtecks gegen den Uhrzeigersinn, Drehung wie der Körper */
export function rectCorners(r: Rect, drehung: number): [number, number][] {
  const a = (drehung * Math.PI) / 180, ux = [Math.cos(a), Math.sin(a)], uy = [-Math.sin(a), Math.cos(a)]
  const hx = r.laenge / 2, hy = r.breite / 2
  return ([[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]] as const).map(([u, v]) => [r.x + ux[0] * u + uy[0] * v, r.y + ux[1] * u + uy[1] * v])
}

/** Rücksprung der Staffel an Wand i (0, wenn kein Staffelgeschoss) */
export const setback = (b: Body, i: number) => Math.max(0, staffelOf(b)?.ruecksprung?.[i] ?? 0)

// ------------------------------------------------------------------ Dachraum

/** Fläche des Dachgeschosses, auf der die lichte Höhe mindestens k erreicht (Rohdach minus Aufbau). */
export function roofAreaAbove(form: Body['dach']['form'], neigung: number, first: Body['dach']['first'], r: Rect, k: number, aufbau: number, kniestock = 0): number {
  const t = Math.tan((neigung * Math.PI) / 180)
  if (form === 'flach' || t <= 0) return 0
  const span = first === 'laengs' ? r.breite : r.laenge, run = first === 'laengs' ? r.laenge : r.breite
  const need = Math.max(0, (k + aufbau - kniestock) / t)   // waagerechter Abstand von der Traufe, ab dem k erreicht ist
  switch (form) {
    case 'sattel': return Math.max(0, span - 2 * need) * run
    case 'pult': return Math.max(0, span - need) * run
    case 'walm': return Math.max(0, r.laenge - 2 * need) * Math.max(0, r.breite - 2 * need)
  }
  return 0
}
/** Größte lichte Höhe im Dachgeschoss */
export function roofMaxClear(form: Body['dach']['form'], neigung: number, first: Body['dach']['first'], r: Rect, aufbau: number, kniestock = 0): number {
  const t = Math.tan((neigung * Math.PI) / 180)
  const span = first === 'laengs' ? r.breite : r.laenge
  if (form === 'flach') return 0
  const h = form === 'pult' ? span * t : (Math.min(span, form === 'walm' ? Math.min(r.laenge, r.breite) : span) / 2) * t
  return Math.max(0, h + kniestock - aufbau)
}

// ------------------------------------------------------------------ Geschosse mit Höhen, Flächen, Vollgeschoss

export interface StoreyMetrics {
  id: string; name: string; art: StoreyKind
  ffb: number              // OK FFB relativ zu ±0,00
  hoehe: number            // Rohbauhöhe (DG: Dachhöhe)
  lichte: number           // lichte Höhe (DG: größte)
  flaeche: number          // Brutto-Grundfläche des Geschosses
  flaeche_lichte: number   // Fläche mit lichter Höhe ≥ Mindestmaß
  bezug: number | null     // Staffel/DG: Grundfläche des Geschosses darunter
  grenze: number | null    // Staffel/DG: höchste Fläche mit Mindesthöhe, damit es kein Vollgeschoss ist
  kniestock: number | null       // DG: wirksamer Kniestock
  kniestock_max: number | null   // DG: größter Kniestock bei dieser Neigung, damit es kein Vollgeschoss ist
  vollgeschoss: boolean | null   // null = nicht geprüft
  keller: boolean | null         // nur Untergeschoss: Kellergeschoss nach Landesrecht (null = nicht geprüft)
  ueber_gelaende: number | null  // nur Untergeschoss: Deckenoberkante über mittlerem Gelände
  rechenweg: string[]
}

export type VgConfig = NonNullable<RuleConfig['vollgeschoss']>

const fm = (x: number, d = 2) => x.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })

/**
 * Geschosse eines Hauptgebäudes mit Vollgeschoss-Prüfung.
 * terrainMean: mittleres Gelände unter dem Baukörper (m ü. NHN) oder null.
 */
export function storeyMetrics(b: Body, base: number, cfg: RuleConfig, terrainMean: number | null): StoreyMetrics[] {
  const list = storeysOf(b), vg = cfg.vollgeschoss ?? null
  const footprint = b.laenge * b.breite
  const out: StoreyMetrics[] = []
  const lmin = vg?.lichte_min ?? 2.3
  // OK FFB: EG = ±0,00, UG darunter, Geschosse darüber
  let z = -underDepth(b)
  let below = 0   // Fläche des darunterliegenden Geschosses
  for (let i = 0; i < list.length; i++) {
    const s = list[i], name = storeyName(list, i), rech: string[] = []
    let flaeche = footprint, fl = 0, voll: boolean | null = null, hoehe = s.hoehe, lichte = s.lichte
    let keller: boolean | null = null, ueberG: number | null = null
    let bezug: number | null = null, grenzeF: number | null = null, knie: number | null = null, knieMax: number | null = null
    // DG-Fußboden auf der Decke des obersten Vollgeschosses, Staffel auf der Oberkante der Wände
    const ffb = s.art === 'staffel' ? base : z
    if (s.art === 'unter' || s.art === 'voll') {
      if (s.art === 'unter') { const kr = kellerRect(b, s); flaeche = kr.laenge * kr.breite }
      fl = s.lichte + 1e-9 >= lmin ? flaeche : 0
      if (s.art === 'unter' && terrainMean !== null) ueberG = b.nullhoehe + z + s.hoehe - terrainMean
      if (s.art === 'unter') keller = ueberG === null ? null : ueberG <= (vg?.oberirdisch_min ?? 1.6) + 1e-9
      if (!vg) { voll = s.art === 'voll' ? true : null; if (s.art === 'unter') rech.push('Regel für Vollgeschosse nicht hinterlegt: nicht geprüft.') }
      else {
        let oberirdisch: boolean | null = true
        if (s.art === 'unter') {
          const decke = b.nullhoehe + z + s.hoehe
          if (terrainMean === null) { oberirdisch = null; rech.push('Gelände unter dem Baukörper unbekannt: nicht geprüft.') }
          else {
            const ueber = decke - terrainMean
            oberirdisch = ueber > vg.oberirdisch_min + 1e-9
            rech.push(`Deckenoberkante ${fm(decke)} − mittleres Gelände ${fm(terrainMean)} = ${fm(ueber)} m ${oberirdisch ? '>' : '≤'} ${fm(vg.oberirdisch_min)} m: ${oberirdisch ? 'oberirdisches Geschoss' : 'Kellergeschoss'} (${vg.paragraf_geschoss})`)
          }
        }
        if (oberirdisch === null) voll = null
        else if (!oberirdisch) voll = false
        else {
          voll = s.lichte + 1e-9 >= lmin
          rech.push(`Lichte Höhe ${fm(s.lichte)} m ${voll ? '≥' : '<'} ${fm(lmin)} m (${vg.paragraf}): ${voll ? 'Vollgeschoss' : 'kein Vollgeschoss'}`)
        }
      }
      z += s.hoehe
    } else if (s.art === 'staffel') {
      const r = staffelRect(b)!
      flaeche = r.laenge * r.breite
      fl = s.lichte + 1e-9 >= lmin ? flaeche : 0
      if (!vg) { voll = null; rech.push('Regel für Vollgeschosse nicht hinterlegt: nicht geprüft.') }
      else if (below <= 0) { voll = null; rech.push('Kein Geschoss darunter: nicht geprüft.') }
      else {
        const grenze = vg.anteil * below
        bezug = below; grenzeF = grenze
        voll = fl > grenze + 1e-9
        rech.push(`Fläche mit lichter Höhe ≥ ${fm(lmin)} m: ${fm(fl)} m² ${voll ? '>' : '≤'} ${vg.anteil_text} × ${fm(below)} m² = ${fm(grenze)} m² (${vg.paragraf}): ${voll ? 'Vollgeschoss' : 'kein Vollgeschoss'}`)
      }
    } else {
      // Dachgeschoss im Dachraum über dem obersten Geschoss mit Wänden
      const r: Rect = staffelRect(b) ?? { x: b.x, y: b.y, laenge: b.laenge, breite: b.breite }
      const auf = s.aufbau ?? DG_AUFBAU
      // wirksamer Kniestock: Wandhöhe über der Decke des obersten Vollgeschosses (auch bei fest eingegebener Wandhöhe)
      const kn = Math.max(0, base - z)
      knie = kn
      flaeche = r.laenge * r.breite
      hoehe = roofMaxClear(b.dach.form, b.dach.neigung, b.dach.first, r, 0, kn)
      lichte = roofMaxClear(b.dach.form, b.dach.neigung, b.dach.first, r, auf, kn)
      fl = roofAreaAbove(b.dach.form, b.dach.neigung, b.dach.first, r, lmin, auf, kn)
      if (b.dach.form === 'flach') { voll = false; rech.push('Flachdach: kein Dachraum, Dachgeschoss ohne Fläche.') }
      else if (!vg) { voll = null; rech.push('Regel für Vollgeschosse nicht hinterlegt: nicht geprüft.') }
      else if (below <= 0) { voll = null; rech.push('Kein Geschoss darunter: nicht geprüft.') }
      else {
        const grenze = vg.anteil * below
        bezug = below; grenzeF = grenze
        knieMax = maxKniestock(b.dach.form, b.dach.neigung, b.dach.first, r, lmin, auf, grenze)
        voll = fl > grenze + 1e-9
        rech.push(`Dach ${fm(b.dach.neigung, 1)}°, Kniestock ${fm(kn)} m, Aufbau ${fm(auf)} m: Fläche mit lichter Höhe ≥ ${fm(lmin)} m = ${fm(fl)} m² ${voll ? '>' : '≤'} ${vg.anteil_text} × ${fm(below)} m² = ${fm(grenze)} m² (${vg.paragraf}): ${voll ? 'Vollgeschoss' : 'kein Vollgeschoss'}`)
      }
    }
    if (s.art !== 'unter' || voll) below = flaeche
    out.push({ id: s.id, name, art: s.art, ffb, hoehe, lichte, flaeche, flaeche_lichte: fl, bezug, grenze: grenzeF, kniestock: knie, kniestock_max: knieMax,
      vollgeschoss: voll, keller, ueber_gelaende: ueberG, rechenweg: rech })
  }
  return out
}

/** Größter Kniestock, bei dem die Fläche mit Mindesthöhe die Grenze nicht überschreitet (null = auch bei 0 m zu groß) */
export function maxKniestock(form: Body['dach']['form'], neigung: number, first: Body['dach']['first'], r: Rect, lmin: number, aufbau: number, grenze: number): number | null {
  const f = (k: number) => roofAreaAbove(form, neigung, first, r, lmin, aufbau, k)
  if (f(0) > grenze + 1e-9) return null
  let lo = 0, hi = lmin + aufbau + 0.001
  if (f(hi) <= grenze + 1e-9) return hi   // auch mit Kniestock in voller Höhe noch kein Vollgeschoss
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (f(m) > grenze + 1e-9) hi = m; else lo = m }
  return Math.floor(lo * 100) / 100
}

/** Rücksprung an einer Seite, ab dem das Staffelgeschoss höchstens `grenze` m² hat (null = nicht erreichbar) */
export function staffelRuecksprungFuer(b: Body, wall: number, grenze: number): number | null {
  const st = staffelOf(b); if (!st) return null
  const r0 = [...(st.ruecksprung ?? [0, 0, 0, 0])] as [number, number, number, number]
  const area = (v: number) => { const r = [...r0] as typeof r0; r[wall] = v; const q = insetRect(b, r); return q.laenge * q.breite }
  if (area(r0[wall]) <= grenze + 1e-9) return r0[wall]
  const dim = wall % 2 === 0 ? b.breite : b.laenge
  let lo = r0[wall], hi = dim
  if (area(hi - 0.01) > grenze + 1e-9) return null
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (area(m) > grenze + 1e-9) lo = m; else hi = m }
  return Math.ceil(hi * 100) / 100
}

/** Neues Geschoss einer Art, mit Vorgaben */
export function newStorey(art: StoreyKind, d: { eg: number; og: number; lichte: number }): Storey {
  const s: Storey = { id: sid(), name: '', art, hoehe: art === 'voll' ? d.og : d.og, lichte: d.lichte }
  if (art === 'staffel') s.ruecksprung = [1.5, 0, 0, 0]
  if (art === 'dach') s.aufbau = DG_AUFBAU
  if (art === 'unter') { s.hoehe = 2.75; s.lichte = 2.4 }
  return s
}
