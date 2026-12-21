// Regelmodul Abstandsflächen und Maß der Nutzung.
// Reine Berechnung ohne UI-Abhängigkeit. Koordinaten lokal in m (x Ost, y Nord),
// Höhen absolut in m ü. NHN. Ein Ergebnis ist nur dann „ok“, wenn es sicher
// geprüft werden konnte; sonst „nicht_geprueft“.
import {
  add, area, convexIntersectionArea, cross, distToSeg, dot, inside, insideAny, len, mul, norm, open, type P,
  polygonInside, polygonsIntersect, rayHit, type Ring, sub,
} from './geometry'
import { baseFromStoreys, kellerRect, kniestockOf, largestKeller, rectCorners, setback, staffelOf, staffelRect, type Storey, type StoreyMetrics, storeyMetrics, storeysOf } from './storeys'
export type { Storey, StoreyKind, StoreyMetrics } from './storeys'

// ------------------------------------------------------------------ Typen

export type BodyType = 'haupt' | 'garage' | 'carport' | 'nebenanlage'
export type RoofForm = 'flach' | 'sattel' | 'walm' | 'pult'

export interface Body {
  id: string
  name: string
  typ: BodyType
  x: number; y: number            // Mittelpunkt
  laenge: number; breite: number  // laenge entlang der lokalen x-Achse
  drehung: number                 // Grad, gegen den Uhrzeigersinn ab Ost
  geschossliste: Storey[]         // von unten nach oben (UG, EG, OGs, Staffel- oder Dachgeschoss)
  wandhoehe: number | null        // Wandhöhe des ganzen Grundrisses über ±0,00; null = aus den Vollgeschossen
  nullhoehe: number               // ±0,00 in m ü. NHN
  dach: { form: RoofForm; neigung: number; first: 'laengs' | 'quer' }
}

export interface Baurecht {
  gebietstyp: 'regel' | 'gewerbe_industrie' | 'kerngebiet' | 'urbanes_gebiet'
  gebaeudeklasse: number | null
  wohngebaeude: boolean
  grz_max: number | null
  gfz_max: number | null
  vollgeschosse_max: number | null
  wandhoehe_max_nhn: number | null
  firsthoehe_max_nhn: number | null
  tiefe_satzung_faktor: number | null   // abweichende Tiefe aus Satzung (Faktor auf H)
  hoehen?: Hoehenbegrenzung | null      // je Grundstück (am Projekt gespeichert), ersetzt wandhoehe_/firsthoehe_max_nhn
  baugrenzen: Ring[]
  baulinien: P[][]
  sperrflaechen: Ring[]
}

/** Maximale Bebauungshöhe des Grundstücks (z. B. aus dem Bebauungsplan) */
export type HoehenBezug = 'nhn' | 'punkt' | 'gelaende'
export interface Hoehenbegrenzung {
  gh_max: number | null        // Gebäudehöhe: höchster Punkt (First, Attika, Staffelgeschoss)
  th_max: number | null        // Wand- bzw. Traufhöhe: Oberkante Wand
  bezug: HoehenBezug           // nhn = absolut, punkt = über Bezugshöhe, gelaende = über mittlerem Gelände am Gebäude
  bezugshoehe: number | null   // m ü. NHN, nur bei bezug 'punkt'
  bezug_text: string           // Bezugspunkt laut Plan, z. B. Straßenachse vor dem Grundstück
  // ohne eingetragenen Wert: höchstes Nachbarhaus im Umkreis als Orientierung (Einfügen nach § 34 BauGB)
  umgebung?: UmgebungsModus
  umgebung_radius?: number     // m um das Grundstück, Standard 50
}
export type UmgebungsModus = 'hinweis' | 'verstoss' | 'aus'
export const UMGEBUNG_LABEL: Record<UmgebungsModus, string> = { hinweis: 'als Hinweis', verstoss: 'als Verstoß', aus: 'nicht verwenden' }
export const UMGEBUNG_RADIUS = 50
export const leereHoehen = (): Hoehenbegrenzung => ({ gh_max: null, th_max: null, bezug: 'nhn', bezugshoehe: null, bezug_text: '', umgebung: 'hinweis', umgebung_radius: UMGEBUNG_RADIUS })
export const BEZUG_LABEL: Record<HoehenBezug, string> = { nhn: 'm ü. NHN', punkt: 'über Bezugspunkt', gelaende: 'über Gelände (Mittel am Gebäude)' }

/** Höhenbegrenzung aus dem Baurecht, alte Einträge (Wand-/Firsthöhe je Variante, m ü. NHN) umgewandelt */
export function hoehenOf(br: Baurecht): Hoehenbegrenzung {
  if (br.hoehen) return br.hoehen
  return { ...leereHoehen(), gh_max: br.firsthoehe_max_nhn ?? null, th_max: br.wandhoehe_max_nhn ?? null }
}

/** Bezugshöhe in m ü. NHN für einen Körper, null = unbekannt */
export function hoehenBezug(h: Hoehenbegrenzung, gelaendeMittel: number | null): number | null {
  return h.bezug === 'nhn' ? 0 : h.bezug === 'punkt' ? h.bezugshoehe : gelaendeMittel
}

export interface RuleConfig {
  land: string; name: string; paragraf: string; stand: string; quelle: string; abgeglichen: boolean
  mindesttiefe: number
  faktor: Record<string, { f: number | null; absatz: string; text?: string }>
  oeffentlich_kern_urban: { f: number; gebiete: string[]; absatz: string } | null
  sonderfall_wohngebaeude: { aktiv: boolean; gebaeudeklassen?: number[]; max_geschosse?: number; tiefe?: number; absatz?: string; text?: string }
  dach: { voll_ab_grad: number; drittel_ab_grad: number; giebel_anteil: number; giebel_dreieck_ausser_betracht: { breite: number; hoehe: number } | null; absatz: string }
  grenzbebauung: { max_mittlere_wandhoehe: number; max_laenge_je_grenze: number; max_laenge_gesamt: number; absatz: string; typen: string[] }
  vollgeschoss?: { lichte_min: number; anteil: number; anteil_text: string; oberirdisch_min: number; paragraf: string; paragraf_geschoss: string } | null
  ueberdeckung_winkel_grad: number
  oeffentliche_flaechen_bis_mitte: boolean
  hinweise: string[]
}

export interface Site {
  terrain: (x: number, y: number) => number | null     // m ü. NHN, null = keine Daten
  parcel: Ring[] | null                               // eigenes Grundstück
  parcelArea: number | null                           // amtliche Fläche, sonst Geometrie
  neighbours: { id: string; nummer: string; ring: Ring[] }[]
  publicAreas: Ring[] | null                          // null = Nutzung unbekannt
  umgebung?: Umgebungshaus[]                          // Nachbarhäuser mit Höhen (LoD2), ohne ausgeblendete
  bestand?: Bestandshaus[]                            // Gebäude auf dem eigenen Grundstück, die bleiben (nicht ausgeblendet)
}
/** Bestandsgebäude aus LoD2: Umring gegen den Uhrzeigersinn, Höhen in m ü. NHN */
export interface Bestandshaus { id: string; ring: P[]; first: number; traufe: number; adresse?: string }
export const BESTAND_GESCHOSSHOEHE = 2.8
export interface Umgebungshaus { id: string; first: number; traufe: number; abstand: number; adresse?: string }

/** Höchstes Haus im Umkreis um das Grundstück, null = keine Daten */
export function umgebungsHoehe(site: Site, radius: number): { first: number; traufe: number; id: string; adresse?: string; radius: number } | null {
  const l = (site.umgebung ?? []).filter(h => h.abstand <= radius)
  if (!l.length) return null
  const top = l.reduce((a, h) => (h.first > a.first ? h : a), l[0])
  return { first: top.first, traufe: Math.max(...l.map(h => h.traufe)), id: top.id, adresse: top.adresse, radius }
}

export type Status = 'ok' | 'verstoss' | 'nicht_geprueft'

export interface WallResult {
  body: string; wall: number; richtung: string; laenge: number
  a: P; b: P; normal: P
  hw: number               // mittlere Wandhöhe über Gelände
  dachanteil: number
  h: number                // H
  noetig: number           // erforderliche Tiefe
  vorhanden: number | null // verfügbare Tiefe (bis Grenze bzw. Mitte öffentl. Fläche)
  privilegiert: boolean    // Grenzbebauung ohne eigene Abstandsfläche
  bestand?: boolean        // Wand eines Bestandsgebäudes
  staffel: boolean         // zurückgesetzte Wand des Staffelgeschosses
  oberkante: number        // Oberkante dieser Wand in m ü. NHN
  status: Status
  rechenweg: string[]
  flaeche: Ring            // Abstandsfläche (Rechteck vor der Wand)
}

export interface Finding { status: Status; text: string; bodies?: string[]; walls?: [string, number][] }

export interface BodyMetrics {
  id: string; grundflaeche: number; geschossflaeche: number; bri: number
  wandhoehe: number; wandhoehe_aus_geschossen: number; dachhoehe: number
  wandhoehe_basis: number           // Wände des ganzen Grundrisses (ohne Staffel)
  geschosse: StoreyMetrics[]
  vollgeschosse: number; vollgeschosse_offen: number   // offen = nicht geprüft
  unterbauung: number                                  // Kellerfläche außerhalb des Hauses (GRZ II, § 19 Abs. 4 BauNVO)
  keller_frei: { richtung: string; hoehe: number }[]   // wie weit die Kellerwand je Seite aus dem Gelände ragt
  oberkante_wand: number; first: number
  gelaende_min: number | null; gelaende_max: number | null; gelaende_mittel: number | null
  gh_max_nhn: number | null; th_max_nhn: number | null   // zulässige Höhen für diesen Körper in m ü. NHN
  ueber_hoechstem: number | null; sockel: number | null
}

export interface Result {
  walls: WallResult[]
  bodies: BodyMetrics[]
  findings: Finding[]
  umgebung: { first: number; traufe: number; id: string; adresse?: string; radius: number; verstoss: boolean } | null   // Orientierung ohne B-Plan-Wert
  bestand: BestandMetrics[]
  mass: {
    grundstueck: number | null; gf_haupt: number; gf_neben: number; geschossflaeche: number; bri: number; unterbauung: number
    bestand_gf: number; bestand_gfl: number   // erhaltener Bestand, in GRZ und GFZ enthalten
    grz: number | null; grz_neben: number | null; gfz: number | null
  }
  verstoesse: number
  ungeprueft: number
}

export interface BestandMetrics {
  id: string; name: string; adresse?: string; grundflaeche: number; geschosse: number; geschossflaeche: number
  oberkante: number; hw: number | null    // Oberkante Wand (Traufe bzw. Flachdach) m ü. NHN, Höhe über Gelände
  waende: number; zu_knapp: number; ueberdeckt: number
}

// ------------------------------------------------------------------ Hilfen

const r2 = (x: number) => Math.round(x * 100) / 100
const fmt = (x: number, d = 2) => x.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })

export function wallHeightFromStoreys(b: Body): number { return baseFromStoreys(b) + kniestockOf(b) }
/** Wandhöhe des ganzen Grundrisses über ±0,00 (ohne Staffelgeschoss) */
export function wallHeight(b: Body): number { return b.wandhoehe ?? wallHeightFromStoreys(b) }
/** Höhe der obersten Wand über ±0,00 (mit Staffelgeschoss) */
export function totalWallHeight(b: Body): number { return wallHeight(b) + (staffelOf(b)?.hoehe ?? 0) }

/**
 * Oberster Körper mit Wänden, auf dem das Dach sitzt: ohne Staffel der Körper selbst,
 * mit Staffel ein gedachter Körper im Grundriss des Staffelgeschosses bis zu dessen Oberkante.
 */
export function topBody(b: Body): Body {
  const r = staffelRect(b)
  if (!r) return b
  return { ...b, ...r, wandhoehe: totalWallHeight(b), geschossliste: storeysOf(b).filter(s => s.art !== 'staffel') }
}

/** Dachhöhe über der obersten Wand */
export function roofHeight(b: Body): number { return roofHeightRaw(topBody(b)) }
function roofHeightRaw(b: Body): number {
  const t = Math.tan((b.dach.neigung * Math.PI) / 180)
  const span = b.dach.first === 'laengs' ? b.breite : b.laenge
  switch (b.dach.form) {
    case 'sattel': case 'walm': return (span / 2) * t
    case 'pult': return span * t
    default: return 0
  }
}

/** Eckpunkte gegen den Uhrzeigersinn: Wand i läuft von c[i] nach c[i+1] */
export function corners(b: Body): P[] {
  const a = (b.drehung * Math.PI) / 180, ux: P = [Math.cos(a), Math.sin(a)], uy: P = [-Math.sin(a), Math.cos(a)]
  const hx = b.laenge / 2, hy = b.breite / 2, c: P = [b.x, b.y]
  return [add(c, add(mul(ux, -hx), mul(uy, -hy))), add(c, add(mul(ux, hx), mul(uy, -hy))),
    add(c, add(mul(ux, hx), mul(uy, hy))), add(c, add(mul(ux, -hx), mul(uy, hy)))]
}

function direction(n: P): string {
  const deg = ((Math.atan2(n[0], n[1]) * 180) / Math.PI + 360) % 360   // 0 = Nord, im Uhrzeigersinn
  return ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'][Math.round(deg / 45) % 8]
}

/** Rolle der Wand für das Dach: Trauf-, Giebel-, Walmseite; Pult: tief/hoch */
function wallRole(b: Body, i: number): 'traufe' | 'giebel' | 'walm' | 'pult_tief' | 'pult_hoch' | 'flach' {
  const longSide = i % 2 === 0               // Wände 0 und 2 laufen entlang der Länge
  const eaves = b.dach.first === 'laengs' ? longSide : !longSide
  switch (b.dach.form) {
    case 'sattel': return eaves ? 'traufe' : 'giebel'
    case 'walm': return 'walm'
    case 'pult': return eaves ? (i < 2 ? 'pult_tief' : 'pult_hoch') : 'giebel'
    default: return 'flach'
  }
}

function sampleWall(a: P, b: P, n = 9): P[] {
  return Array.from({ length: n }, (_, k) => add(a, mul(sub(b, a), k / (n - 1))))
}

// ------------------------------------------------------------------ Tiefe

export function depthFactor(cfg: RuleConfig, br: Baurecht): { f: number | null; quelle: string } {
  if (br.tiefe_satzung_faktor) return { f: br.tiefe_satzung_faktor, quelle: 'Satzung / Bebauungsplan' }
  const e = cfg.faktor[br.gebietstyp] ?? cfg.faktor.regel
  return { f: e.f, quelle: `${cfg.paragraf} ${e.absatz}`.trim() }
}

/** Erforderliche Tiefe aus H. Getestet mit den Pflichtfällen des Auftrags. */
export function requiredDepth(h: number, f: number, min: number): number {
  return r2(Math.max(min, f * h))
}

// ------------------------------------------------------------------ Prüfung

export function evaluate(bodies: Body[], site: Site, br: Baurecht, cfg: RuleConfig): Result {
  const walls: WallResult[] = []
  const findings: Finding[] = []
  const hb = hoehenOf(br)
  const metrics: BodyMetrics[] = []
  const { f: factor, quelle: fQuelle } = depthFactor(cfg, br)
  const neighbourRings = site.neighbours.flatMap(n => n.ring.map(r => ({ id: n.id, nummer: n.nummer, r })))

  for (const b of bodies) {
    const c = corners(b)
    const tb = topBody(b), ct = corners(tb)
    const whBase = wallHeight(b), whTop = totalWallHeight(b), dh = roofHeight(b)
    const baseTop = b.nullhoehe + whBase, top = b.nullhoehe + whTop
    const terr = c.map(p => site.terrain(p[0], p[1]))
    const inner = sampleWall(c[0], c[2], 5).concat(sampleWall(c[1], c[3], 5)).map(p => site.terrain(p[0], p[1]))
    const allT = [...terr, ...inner].filter((z): z is number => z !== null)
    const gmin = allT.length ? Math.min(...allT) : null, gmax = allT.length ? Math.max(...allT) : null
    const gmean = allT.length === terr.length + inner.length ? allT.reduce((s, z) => s + z, 0) / allT.length : null
    const gf = b.laenge * b.breite
    const st = staffelOf(b)
    const stArea = st ? tb.laenge * tb.breite : 0
    const span = tb.dach.first === 'laengs' ? tb.breite : tb.laenge, run = tb.dach.first === 'laengs' ? tb.laenge : tb.breite
    const roofVol = tb.dach.form === 'flach' ? 0
      : tb.dach.form === 'walm' ? dh * span * (3 * Math.max(run, span) - span) / 6   // Walmdach, Pyramide bei quadratischem Grundriss
        : tb.laenge * tb.breite * dh / 2
    const ugVol = storeysOf(b).filter(s => s.art === 'unter').reduce((v, x) => { const r = kellerRect(b, x); return v + r.laenge * r.breite * x.hoehe }, 0)
    const kr = largestKeller(b)
    const unterbauung = kr ? Math.max(0, kr.laenge * kr.breite - convexIntersectionArea(rectCorners(kr, b.drehung), c)) : 0
    const sm = b.typ === 'haupt' ? storeyMetrics(b, whBase, cfg, gmean) : []
    const vgSm = sm.filter(s => s.vollgeschoss)
    metrics.push({
      id: b.id, grundflaeche: gf,
      geschossflaeche: b.typ === 'haupt' ? vgSm.reduce((s, x) => s + x.flaeche, 0) : 0,
      bri: gf * whBase + ugVol + stArea * (st?.hoehe ?? 0) + roofVol,
      wandhoehe: whTop, wandhoehe_aus_geschossen: wallHeightFromStoreys(b) + (st?.hoehe ?? 0), dachhoehe: dh,
      wandhoehe_basis: whBase,
      geschosse: sm, vollgeschosse: vgSm.length, vollgeschosse_offen: sm.filter(s => s.vollgeschoss === null).length,
      unterbauung, keller_frei: [],
      oberkante_wand: top, first: top + dh,
      gelaende_min: gmin, gelaende_max: gmax, gelaende_mittel: gmean, ...grenzenNhn(hb, gmean),
      ueber_hoechstem: gmax !== null ? b.nullhoehe - gmax : null, sockel: gmin !== null ? b.nullhoehe - gmin : null,
    })

    const privTypes = cfg.grenzbebauung.typen
    // oberirdische Geschosse (für den Sonderfall Wohngebäude): ohne Kellergeschosse
    const oberirdisch = b.typ === 'haupt' ? sm.filter(s => s.art !== 'unter' || s.vollgeschoss).length : 1
    for (let i = 0; i < 4; i++) {
      const a = c[i], e = c[(i + 1) % 4]
      const dir = norm(sub(e, a)), n: P = [dir[1], -dir[0]]   // nach außen (Polygon gegen Uhrzeigersinn)
      const L = len(sub(e, a))
      const r = setback(b, i)
      const sw = st && r > 0.005          // Staffelwand zurückgesetzt: eigene Abstandsfläche
      const pts = sampleWall(a, e, 11)
      const tz = pts.map(p => site.terrain(p[0], p[1]))
      const mean = tz.some(z => z === null) ? null : (tz as number[]).reduce((s, z) => s + z, 0) / tz.length

      // H und Tiefe einer Wand; roofBody: Körper, dessen Dach an dieser Wand zählt (null = kein Dach)
      const wallH = (wallTopBase: number, roofBody: Body | null, roofIdx: number, rech: string[]) => {
        let status: Status = 'ok'
        let hw = NaN
        const role = roofBody ? wallRole(roofBody, roofIdx) : 'flach'
        const rdh = roofBody ? roofHeightRaw(roofBody) : 0
        const wallTop = role === 'pult_hoch' ? wallTopBase + rdh : wallTopBase
        if (mean === null) {
          status = 'nicht_geprueft'; rech.push('Gelände unter der Wand nicht vollständig bekannt.')
        } else {
          hw = wallTop - mean
          rech.push(`Oberkante Wand ${fmt(wallTop)} − mittleres Gelände ${fmt(mean)} = Wandhöhe ${fmt(hw)} m`)
        }
        let roofAdd = 0
        if (roofBody) {
          const p = roofBody.dach.neigung
          if (role === 'traufe' || role === 'walm' || role === 'pult_tief') {
            const part = p > cfg.dach.voll_ab_grad ? 1 : p > cfg.dach.drittel_ab_grad ? 1 / 3 : 0
            roofAdd = rdh * part
            rech.push(part === 0 ? `Dachneigung ${fmt(p, 0)}° bis ${cfg.dach.drittel_ab_grad}°: Dach zählt nicht`
              : `Dachneigung ${fmt(p, 0)}°: Dachhöhe ${fmt(rdh)} m × ${part === 1 ? '1' : '1/3'} = ${fmt(roofAdd)} m`)
          } else if (role === 'giebel') {
            const gw = roofBody.dach.first === 'laengs' ? roofBody.breite : roofBody.laenge
            const gh = rdh
            const ex = cfg.dach.giebel_dreieck_ausser_betracht
            if (p > cfg.dach.voll_ab_grad && roofBody.dach.form === 'sattel') {
              roofAdd = gh; rech.push(`Giebel, beide Dachseiten über ${cfg.dach.voll_ab_grad}°: voll ${fmt(gh)} m`)
            } else if (ex && gw <= ex.breite && gh <= ex.hoehe) {
              rech.push(`Giebeldreieck ${fmt(gw)} × ${fmt(gh)} m bleibt außer Betracht`)
            } else {
              roofAdd = gh * cfg.dach.giebel_anteil
              rech.push(`Giebelfläche Höhe ${fmt(gh)} m × 1/3 = ${fmt(roofAdd)} m`)
            }
          }
        }
        const h = hw + roofAdd
        if (!Number.isNaN(h)) rech.push(`H = ${fmt(hw)} + ${fmt(roofAdd)} = ${fmt(h)} m`)
        return { status, hw, h, roofAdd, wallTop }
      }
      const needFor = (h: number, privileged: boolean, rech: string[]): { need: number; ungeprueft: boolean } => {
        if (privileged) {
          rech.push(`Mittlere Wandhöhe ≤ ${fmt(cfg.grenzbebauung.max_mittlere_wandhoehe)} m: ohne eigene Abstandsfläche zulässig (${cfg.paragraf} ${cfg.grenzbebauung.absatz}), Längen werden geprüft`)
          return { need: 0, ungeprueft: false }
        }
        if (Number.isNaN(h)) return { need: cfg.mindesttiefe, ungeprueft: false }
        const sf = cfg.sonderfall_wohngebaeude
        if (sf.aktiv && br.wohngebaeude && br.gebaeudeklasse !== null && sf.gebaeudeklassen!.includes(br.gebaeudeklasse)
          && b.typ === 'haupt' && oberirdisch <= sf.max_geschosse! && !br.tiefe_satzung_faktor) {
          rech.push(`${sf.text} (${cfg.paragraf} ${sf.absatz}): T = ${fmt(sf.tiefe!)} m`)
          return { need: sf.tiefe!, ungeprueft: false }
        }
        if (factor === null) {
          rech.push(`${cfg.faktor[br.gebietstyp]?.text ?? 'Kein Faktor hinterlegt'}: nicht geprüft`)
          return { need: cfg.mindesttiefe, ungeprueft: true }
        }
        const need = requiredDepth(h, factor, cfg.mindesttiefe)
        rech.push(`T = max(${fmt(cfg.mindesttiefe)}; ${fmt(factor, 2)} × ${fmt(h)}) = ${fmt(need)} m (${fQuelle})`)
        return { need, ungeprueft: false }
      }

      // ---- Außenwand des ganzen Grundrisses
      const rech: string[] = []
      let roofB: Body | null = b, roofI = i, wTop = baseTop
      if (st) {
        if (sw) { roofB = null; wTop = baseTop; rech.push(`Staffelgeschoss ${fmt(r)} m zurückgesetzt: Wand bis Oberkante ${fmt(baseTop)}, eigene Zeile für die Staffelwand`) }
        else { roofB = tb; wTop = top; rech.push('Staffelgeschoss bündig: Wand reicht bis zur Oberkante des Staffelgeschosses') }
      }
      const w1 = wallH(wTop, roofB, roofI, rech)
      let status: Status = w1.status
      const privileged = privTypes.includes(b.typ) && !Number.isNaN(w1.hw) && w1.hw <= cfg.grenzbebauung.max_mittlere_wandhoehe
      const nf = needFor(w1.h, privileged, rech)
      if (nf.ungeprueft) status = 'nicht_geprueft'
      const need = nf.need

      // verfügbare Tiefe bis zur Grenze, bei öffentlichen Flächen bis zu deren Mitte
      let avail: number | null = null
      if (!site.parcel) {
        status = 'nicht_geprueft'; rech.push('Grundstück unbekannt.')
      } else {
        const av = availableDepth(a, e, n, dir, L, site, cfg)
        avail = av.avail
        if (avail !== null) rech.push(`Verfügbar bis Grenze${cfg.oeffentliche_flaechen_bis_mitte ? ' bzw. Mitte öffentlicher Fläche' : ''}: ${fmt(avail)} m`)
        if (av.publicUnknown && avail !== null && avail < need) {
          status = 'nicht_geprueft'; rech.push('Nutzung der Nachbarfläche unbekannt (öffentliche Fläche?): nicht geprüft')
        }
      }
      const finish = (st0: Status, priv: boolean, nd: number, av: number | null, rw: string[]): Status => {
        let s = st0
        if (s === 'ok' && !priv && av !== null && av + 0.005 < nd) s = 'verstoss'
        if (!cfg.abgeglichen && s === 'ok') { s = 'nicht_geprueft'; rw.push(`Regeln ${cfg.name} nicht mit dem Gesetzestext abgeglichen.`) }
        return s
      }
      status = finish(status, privileged, need, avail, rech)
      const depth = privileged ? 0 : need
      walls.push({ body: b.id, wall: i, richtung: direction(n), laenge: L, a, b: e, normal: n, hw: w1.hw, dachanteil: w1.roofAdd,
        h: w1.h, noetig: depth, vorhanden: avail, privilegiert: privileged, staffel: false, oberkante: w1.wallTop, status, rechenweg: rech,
        flaeche: [a, e, add(e, mul(n, depth)), add(a, mul(n, depth))] })

      // ---- zurückgesetzte Wand des Staffelgeschosses
      if (sw) {
        const sa = ct[i], se = ct[(i + 1) % 4]
        const r2r: string[] = [`Wand des Staffelgeschosses, ${fmt(r)} m hinter der Außenwand. H ab Geländeoberfläche vor der Außenwand.`]
        const w2 = wallH(top, tb, i, r2r)
        let s2: Status = w2.status
        const nf2 = needFor(w2.h, false, r2r)
        if (nf2.ungeprueft) s2 = 'nicht_geprueft'
        let av2: number | null = null
        if (avail === null) { if (!site.parcel) s2 = 'nicht_geprueft' }
        else { av2 = avail + r; r2r.push(`Verfügbar: ${fmt(avail)} + Rücksprung ${fmt(r)} = ${fmt(av2)} m`) }
        if (status === 'nicht_geprueft' && rech.some(t => t.startsWith('Nutzung der Nachbarfläche')) && av2 !== null && av2 < nf2.need) {
          s2 = 'nicht_geprueft'; r2r.push('Nutzung der Nachbarfläche unbekannt (öffentliche Fläche?): nicht geprüft')
        }
        s2 = finish(s2, false, nf2.need, av2, r2r)
        const L2 = len(sub(se, sa))
        walls.push({ body: b.id, wall: i + 4, richtung: `${direction(n)} SG`, laenge: L2, a: sa, b: se, normal: n, hw: w2.hw, dachanteil: w2.roofAdd,
          h: w2.h, noetig: nf2.need, vorhanden: av2, privilegiert: false, staffel: true, oberkante: w2.wallTop, status: s2, rechenweg: r2r,
          flaeche: [sa, se, add(se, mul(n, nf2.need)), add(sa, mul(n, nf2.need))] })
      }
    }
  }

  // ---- Bestandsgebäude, die bleiben: Abstandsflächen aus LoD2 (Wand bis Traufe, Dach nicht angerechnet)
  const bestand: BestandMetrics[] = []
  for (const [k, h] of (site.bestand ?? []).entries()) {
    const ring = area(h.ring) < 0 ? [...h.ring].reverse() : h.ring
    const bid = `bestand:${h.id}`, bname = `Bestand ${k + 1}${h.adresse ? ` (${h.adresse})` : ''}`
    const flach = h.first <= h.traufe + 0.5
    const top = flach ? h.first : h.traufe
    const tz = ring.map(p => site.terrain(p[0], p[1])).filter((z): z is number => z !== null)
    const gm = tz.length ? tz.reduce((s, z) => s + z, 0) / tz.length : null
    const geschosse = gm === null ? 1 : Math.max(1, Math.round((top - gm) / BESTAND_GESCHOSSHOEHE))
    const gf = Math.abs(area(ring))
    const bm: BestandMetrics = { id: bid, name: bname, adresse: h.adresse, grundflaeche: gf, geschosse, geschossflaeche: gf * geschosse,
      oberkante: top, hw: gm === null ? null : top - gm, waende: 0, zu_knapp: 0, ueberdeckt: 0 }
    bestand.push(bm)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], e = ring[(i + 1) % ring.length]
      const L = len(sub(e, a))
      if (L < 0.5) continue
      const dir = norm(sub(e, a)), n: P = [dir[1], -dir[0]]
      const zs = sampleWall(a, e, 7).map(p => site.terrain(p[0], p[1]))
      const rech: string[] = [`Bestandsgebäude aus LoD2, ${flach ? 'Flachdach: Wand bis Oberkante' : 'Wand bis Traufe'} ${fmt(top)} m ü. NHN. Dachneigung je Wand unbekannt, Dach nicht angerechnet.`]
      let status: Status = 'ok', hw = NaN
      if (zs.some(z => z === null)) { status = 'nicht_geprueft'; rech.push('Gelände unter der Wand nicht vollständig bekannt.') }
      else { const mean = (zs as number[]).reduce((s, z) => s + z, 0) / zs.length; hw = top - mean; rech.push(`H = ${fmt(top)} − Gelände ${fmt(mean)} = ${fmt(hw)} m`) }
      let need = cfg.mindesttiefe
      if (factor === null) { status = 'nicht_geprueft'; rech.push(`${cfg.faktor[br.gebietstyp]?.text ?? 'Kein Faktor hinterlegt'}: nicht geprüft`) }
      else if (!Number.isNaN(hw)) { need = requiredDepth(hw, factor, cfg.mindesttiefe); rech.push(`T = max(${fmt(cfg.mindesttiefe)}; ${fmt(factor, 2)} × ${fmt(hw)}) = ${fmt(need)} m (${fQuelle})`) }
      const av = availableDepth(a, e, n, dir, L, site, cfg)
      if (av.avail !== null) rech.push(`Verfügbar bis Grenze: ${fmt(av.avail)} m`)
      // Bestand genießt Bestandsschutz: zu wenig Abstand zur Grenze ist ein Prüfpunkt, kein Verstoß des Entwurfs
      if (status === 'ok' && av.avail !== null && av.avail + 0.005 < need) { status = 'nicht_geprueft'; bm.zu_knapp++; rech.push('Reicht über die Grenze: Bestandsschutz bzw. Baulast prüfen.') }
      bm.waende++
      walls.push({ body: bid, wall: i, richtung: direction(n), laenge: L, a, b: e, normal: n, hw, dachanteil: 0, h: hw, noetig: need,
        vorhanden: av.avail, privilegiert: false, bestand: true, staffel: false, oberkante: top, status, rechenweg: rech,
        flaeche: [a, e, add(e, mul(n, need)), add(a, mul(n, need))] })
    }
  }

  // ---- Kellerwände über Gelände (Außenwände des Hauses, Deckenoberkante Keller = ±0,00)
  for (const m of metrics) {
    const b = bodies.find(x => x.id === m.id)!
    if (!storeysOf(b).some(s => s.art === 'unter')) continue
    for (const w of walls) if (w.body === b.id && !w.staffel && !Number.isNaN(w.hw))
      m.keller_frei.push({ richtung: w.richtung, hoehe: Math.max(0, b.nullhoehe - (w.oberkante - w.hw)) })
  }

  // ---- Verstöße je Wand als Klartext
  const name = (id: string) => bodies.find(b => b.id === id)?.name ?? bestand.find(b => b.id === id)?.name ?? id
  for (const w of walls) {
    if (w.status === 'verstoss')
      findings.push({ status: 'verstoss', bodies: [w.body], walls: [[w.body, w.wall]],
        text: `${name(w.body)}, Wand ${w.richtung}: Abstandsfläche ${fmt(w.noetig)} m nötig, nur ${fmt(w.vorhanden ?? 0)} m bis zur Grenze.` })
  }
  const ung = walls.filter(w => w.status === 'nicht_geprueft' && !w.bestand)
  for (const bm of bestand) if (bm.zu_knapp) findings.push({ status: 'nicht_geprueft', bodies: [bm.id],
    text: `${bm.name}: ${bm.zu_knapp} Abstandsfläche(n) reichen über die Grenze. Für den Bestand gilt in der Regel Bestandsschutz, bei Umbau prüfen.` })
  if (ung.length) findings.push({ status: 'nicht_geprueft', walls: ung.map(w => [w.body, w.wall]),
    text: `${ung.length} Wand/Wände nicht geprüft (Details im Tooltip der Tabelle).` })

  // Meldungen mit Bestand nur einmal je Paar; steht der Entwurf auf dem Bestand, genügt die Meldung dazu
  const stehtAuf = new Set<string>()
  for (const b of bodies) for (const h of site.bestand ?? []) if (convexIntersectionArea(h.ring, corners(b)) > 0.5) stehtAuf.add(`${b.id}|bestand:${h.id}`)
  const gemeldet = new Set<string>()
  const einmal = (x: string, y: string, art: string) => {
    if (!x.startsWith('bestand:') && !y.startsWith('bestand:')) return true
    const [k, best] = x.startsWith('bestand:') ? [y, x] : [x, y]
    if (stehtAuf.has(`${k}|${best}`)) return false
    const key = `${art}|${[x, y].sort().join('|')}`
    if (gemeldet.has(key)) return false
    gemeldet.add(key); return true
  }

  // ---- Überdeckung von Abstandsflächen verschiedener Baukörper
  const lim = Math.cos((cfg.ueberdeckung_winkel_grad * Math.PI) / 180)
  for (let i = 0; i < walls.length; i++) for (let j = i + 1; j < walls.length; j++) {
    const A = walls[i], B = walls[j]
    if (A.body === B.body || A.noetig <= 0 || B.noetig <= 0 || (A.bestand && B.bestand)) continue
    // Winkel zwischen den Außenwänden: Wände, die mehr als 75° zueinander stehen, dürfen sich überdecken
    const dirA = norm(sub(A.b, A.a)), dirB = norm(sub(B.b, B.a))
    const parallelish = Math.abs(dot(dirA, dirB)) > lim  // Winkel < 75°
    if (!parallelish) continue
    if (dot(A.normal, B.normal) > 0) continue            // gleiche Richtung, stehen nicht gegenüber
    const ov = convexIntersectionArea(A.flaeche, B.flaeche)
    if (ov > 0.01) {
      A.status = B.status = 'verstoss'
      for (const W of [A, B]) if (W.bestand) { const bm = bestand.find(x => x.id === W.body); if (bm) bm.ueberdeckt++ }
      if (einmal(A.body, B.body, 'ue')) findings.push({ status: 'verstoss', bodies: [A.body, B.body], walls: [[A.body, A.wall], [B.body, B.wall]],
        text: `Abstandsflächen von ${name(A.body)} (${A.richtung}) und ${name(B.body)} (${B.richtung}) überdecken sich (${fmt(ov, 1)} m²).` })
    }
  }
  // ---- Abstandsfläche auf einem anderen Baukörper
  for (const w of walls) {
    if (w.noetig <= 0) continue
    for (const b of bodies) {
      if (b.id === w.body || cfg.grenzbebauung.typen.includes(b.typ) && totalWallHeight(b) <= cfg.grenzbebauung.max_mittlere_wandhoehe) continue
      const ov = convexIntersectionArea(w.flaeche, corners(b))
      if (ov > 0.01) {
        w.status = 'verstoss'
        if (einmal(w.body, b.id, 'auf')) findings.push({ status: 'verstoss', bodies: [w.body, b.id], walls: [[w.body, w.wall]],
          text: `Abstandsfläche von ${name(w.body)} (${w.richtung}) liegt auf ${name(b.id)}.` })
      }
    }
    // Abstandsfläche des Entwurfs auf einem Bestandsgebäude
    if (!w.bestand) for (const h of site.bestand ?? []) {
      const ov = convexIntersectionArea(h.ring, w.flaeche)
      if (ov > 0.01) {
        w.status = 'verstoss'
        if (einmal(w.body, `bestand:${h.id}`, 'auf')) findings.push({ status: 'verstoss', bodies: [w.body], walls: [[w.body, w.wall]],
          text: `Abstandsfläche von ${name(w.body)} (${w.richtung}) liegt auf ${name(`bestand:${h.id}`)}.` })
      }
    }
  }

  // ---- Grenzbebauung: Längen je Nachbargrenze
  const zone = cfg.mindesttiefe
  const perNeighbour = new Map<string, { nummer: string; L: number; bodies: Set<string> }>()
  for (const w of walls.filter(x => x.privilegiert)) {
    if (w.vorhanden === null || w.vorhanden >= zone) continue
    const mid = add(mul(add(w.a, w.b), 0.5), mul(w.normal, (w.vorhanden ?? 0) + 0.2))
    const nb = neighbourRings.find(x => inside(mid, x.r))
    const key = nb?.id ?? '?'
    const e = perNeighbour.get(key) ?? { nummer: nb?.nummer ?? 'unbekannt', L: 0, bodies: new Set() }
    e.L += w.laenge; e.bodies.add(w.body)
    perNeighbour.set(key, e)
  }
  let total = 0
  for (const [, e] of perNeighbour) {
    total += e.L
    if (e.L > cfg.grenzbebauung.max_laenge_je_grenze + 0.005)
      findings.push({ status: 'verstoss', bodies: [...e.bodies],
        text: `Grenzbebauung zu Flurstück ${e.nummer}: ${fmt(e.L)} m, zulässig ${fmt(cfg.grenzbebauung.max_laenge_je_grenze)} m.` })
  }
  if (total > cfg.grenzbebauung.max_laenge_gesamt + 0.005)
    findings.push({ status: 'verstoss', text: `Grenzbebauung gesamt ${fmt(total)} m, zulässig ${fmt(cfg.grenzbebauung.max_laenge_gesamt)} m.` })

  // ---- Lage auf dem Grundstück, Baugrenzen, Baulinien, Sperrflächen
  for (const b of bodies) {
    const c = corners(b)
    if (site.parcel && !site.parcel.some(r => polygonInside(c, r)))
      findings.push({ status: 'verstoss', bodies: [b.id], text: `${b.name} liegt nicht vollständig auf dem Grundstück.` })
    const kr = largestKeller(b)
    if (kr && site.parcel && !site.parcel.some(r => polygonInside(rectCorners(kr, b.drehung), r)))
      findings.push({ status: 'verstoss', bodies: [b.id], text: `Keller von ${b.name} liegt nicht vollständig auf dem Grundstück.` })
    if (br.baugrenzen.length && b.typ === 'haupt' && !br.baugrenzen.some(r => polygonInside(c, r)))
      findings.push({ status: 'verstoss', bodies: [b.id], text: `${b.name} überschreitet die Baugrenze.` })
    for (const [k, h] of (site.bestand ?? []).entries()) if (convexIntersectionArea(h.ring, c) > 0.5)
      findings.push({ status: 'verstoss', bodies: [b.id], text: `${b.name} steht auf Bestand ${k + 1}. Abriss: Gebäude im Umgebungsmodell ausblenden.` })
    for (const s of br.sperrflaechen) if (polygonsIntersect(c, s))
      findings.push({ status: 'verstoss', bodies: [b.id], text: `${b.name} liegt auf einer Sperrfläche.` })
  }
  for (const line of br.baulinien) {
    const mains = bodies.filter(b => b.typ === 'haupt')
    const onLine = mains.some(b => { const c = corners(b); return c.some((p, i) => {
      const q = c[(i + 1) % 4]
      return line.some((_, k) => k < line.length - 1 && distToSeg(p, line[k], line[k + 1]) < 0.1 && distToSeg(q, line[k], line[k + 1]) < 0.1)
    }) })
    if (mains.length && !onLine) findings.push({ status: 'verstoss', bodies: mains.map(b => b.id), text: 'Kein Hauptgebäude steht mit einer Wand auf der Baulinie.' })
  }
  if (!br.baugrenzen.length && !br.baulinien.length && !br.sperrflaechen.length)
    findings.push({ status: 'nicht_geprueft', text: 'Baugrenzen, Baulinien, Sperrflächen: nicht eingetragen, nicht geprüft.' })

  // ---- Maß der Nutzung
  const haupt = metrics.filter(m => bodies.find(b => b.id === m.id)?.typ === 'haupt')
  const neben = metrics.filter(m => bodies.find(b => b.id === m.id)?.typ !== 'haupt')
  const gfH = haupt.reduce((s, m) => s + m.grundflaeche, 0)
  const unterb = metrics.reduce((s, m) => s + m.unterbauung, 0)
  const gfN = neben.reduce((s, m) => s + m.grundflaeche, 0) + unterb
  const gfl = metrics.reduce((s, m) => s + m.geschossflaeche, 0)
  const A = site.parcelArea
  const bGf = bestand.reduce((s, x) => s + x.grundflaeche, 0), bGfl = bestand.reduce((s, x) => s + x.geschossflaeche, 0)
  const mass = { ...massDerNutzung(A, gfH + bGf, gfN, gfl + bGfl), gf_haupt: gfH, geschossflaeche: gfl,
    bestand_gf: bGf, bestand_gfl: bGfl, bri: metrics.reduce((s, m) => s + m.bri, 0), unterbauung: unterb }
  const check = (label: string, v: number | null, max: number | null, d = 2) => {
    if (max === null) findings.push({ status: 'nicht_geprueft', text: `${label}: zulässiger Wert nicht eingetragen, nicht geprüft.` })
    else if (v === null) findings.push({ status: 'nicht_geprueft', text: `${label}: Grundstücksfläche unbekannt, nicht geprüft.` })
    else if (v > max + 1e-9) findings.push({ status: 'verstoss', text: `${label} ${fmt(v, d)} überschreitet zulässige ${fmt(max, d)}.` })
  }
  check('GRZ', mass.grz, br.grz_max)
  check('GRZ mit Nebenanlagen', mass.grz_neben, br.grz_max === null ? null : Math.min(0.8, br.grz_max * 1.5))
  check('GFZ', mass.gfz, br.gfz_max)
  for (const m of haupt) for (const g of m.geschosse) if (g.vollgeschoss === null && g.art !== 'voll')
    findings.push({ status: 'nicht_geprueft', bodies: [m.id], text: `${name(m.id)}, ${g.name}: Vollgeschoss nicht geprüft. ${g.rechenweg.join(' ')}`.trim() })
  if (br.vollgeschosse_max === null) findings.push({ status: 'nicht_geprueft', text: 'Vollgeschosse: zulässige Zahl nicht eingetragen, nicht geprüft.' })
  else for (const m of haupt) {
    if (m.vollgeschosse > br.vollgeschosse_max)
      findings.push({ status: 'verstoss', bodies: [m.id], text: `${name(m.id)}: ${m.vollgeschosse} Vollgeschosse, zulässig ${br.vollgeschosse_max}.` })
    else if (m.vollgeschosse_offen && m.vollgeschosse + m.vollgeschosse_offen > br.vollgeschosse_max)
      findings.push({ status: 'nicht_geprueft', bodies: [m.id], text: `${name(m.id)}: Zahl der Vollgeschosse nicht sicher (${m.vollgeschosse} bis ${m.vollgeschosse + m.vollgeschosse_offen}), zulässig ${br.vollgeschosse_max}.` })
  }
  // maximale Bebauungshöhe des Grundstücks: gilt für alle Baukörper
  let umgebung: Result['umgebung'] = null
  if (hb.gh_max === null && hb.th_max === null) {
    const modus = hb.umgebung ?? 'hinweis'
    const u = modus === 'aus' ? null : umgebungsHoehe(site, hb.umgebung_radius ?? UMGEBUNG_RADIUS)
    if (!u) findings.push({ status: 'nicht_geprueft', text: 'Maximale Bebauungshöhe: nicht eingetragen, nicht geprüft.' })
    else {
      umgebung = { ...u, verstoss: modus === 'verstoss' }
      const wer = `höchstes Nachbarhaus im Umkreis von ${fmt(u.radius, 0)} m${u.adresse ? ` (${u.adresse})` : ''}: First ${fmt(u.first)} m ü. NHN`
      const zuHoch = metrics.filter(m => m.first > u.first + 0.005)
      for (const m of zuHoch) findings.push({
        status: modus === 'verstoss' ? 'verstoss' : 'nicht_geprueft', bodies: [m.id],
        text: `${name(m.id)}: höchster Punkt ${fmt(m.first)} m ü. NHN liegt ${fmt(m.first - u.first)} m über dem ${wer}. Ohne Bebauungsplan muss sich die Höhe nach § 34 BauGB in die Umgebung einfügen.`,
      })
      if (!zuHoch.length) findings.push({ status: 'nicht_geprueft', text: `Maximale Bebauungshöhe: kein Bebauungsplan-Wert eingetragen. Orientierung an der Umgebung (§ 34 BauGB): ${wer}, der Entwurf liegt darunter.` })
    }
  } else for (const m of metrics) {
    const ref = hoehenBezug(hb, m.gelaende_mittel)
    if (ref === null) {
      findings.push({ status: 'nicht_geprueft', bodies: [m.id], text: `${name(m.id)}: Bebauungshöhe nicht geprüft, ${hb.bezug === 'punkt' ? 'Höhe des Bezugspunkts fehlt' : 'Gelände am Gebäude unbekannt'}.` })
      continue
    }
    hoeheCheck(findings, name(m.id), 'Gebäudehöhe', m.first, m.gh_max_nhn, hb, ref, m.id)
    hoeheCheck(findings, name(m.id), 'Wandhöhe (Oberkante Wand)', m.oberkante_wand, m.th_max_nhn, hb, ref, m.id)
  }

  for (const h of cfg.hinweise) findings.push({ status: 'nicht_geprueft', text: h })
  if (!cfg.abgeglichen) findings.unshift({ status: 'nicht_geprueft', text: `Regeln ${cfg.name} (${cfg.paragraf}) sind nicht mit dem aktuellen Gesetzestext abgeglichen.` })

  return {
    walls, bodies: metrics, findings, umgebung, mass, bestand,
    verstoesse: findings.filter(f => f.status === 'verstoss').length,
    ungeprueft: findings.filter(f => f.status === 'nicht_geprueft').length,
  }
}

function grenzenNhn(h: Hoehenbegrenzung, gmean: number | null) {
  const ref = hoehenBezug(h, gmean)
  return { gh_max_nhn: h.gh_max === null || ref === null ? null : ref + h.gh_max, th_max_nhn: h.th_max === null || ref === null ? null : ref + h.th_max }
}

function hoeheCheck(findings: Finding[], wer: string, label: string, ist: number, max: number | null, h: Hoehenbegrenzung, ref: number, id: string) {
  if (max === null || ist <= max + 0.005) return
  const um = `überschritten um ${fmt(ist - max)} m`
  const text = h.bezug === 'nhn'
    ? `${wer}: ${label} ${fmt(ist)} m ü. NHN, zulässig ${fmt(max)} m ü. NHN, ${um}.`
    : `${wer}: ${label} ${fmt(ist - ref)} m ${h.bezug === 'punkt' ? 'über Bezugspunkt' : 'über Gelände'} (${fmt(ist)} m ü. NHN), zulässig ${fmt(max - ref)} m (${fmt(max)} m ü. NHN), ${um}.`
  findings.push({ status: 'verstoss', bodies: [id], text })
}

export function massDerNutzung(A: number | null, gfHaupt: number, gfNeben: number, geschossflaeche: number) {
  return {
    grundstueck: A, gf_haupt: gfHaupt, gf_neben: gfNeben, geschossflaeche, bri: 0,
    grz: A ? r2(gfHaupt / A) : null,
    grz_neben: A ? r2((gfHaupt + gfNeben) / A) : null,
    gfz: A ? r2(geschossflaeche / A) : null,
  }
}

/**
 * Messpunkte auf der Wand für die verfügbare Tiefe. Die Entfernung bis zur Grenze
 * (bzw. Mitte der öffentlichen Fläche) ändert sich zwischen den Eckpunkten der Grenzen
 * linear, das Minimum liegt also an den Wandenden oder vor einem Eckpunkt. Deshalb:
 * Wandenden, jeder Eckpunkt vor der Wand (lotrecht projiziert, je knapp links und rechts)
 * und zur Sicherheit ein Raster von 0,50 m. So wird jedes Stück Abstandsfläche erfasst,
 * das über die Grenze reicht, auch an den Ecken.
 */
/** Verfügbare Tiefe vor einer Wand bis zur Grenze (bei öffentlichen Flächen bis zu deren Mitte); 0 = Wand liegt außerhalb */
function availableDepth(a: P, e: P, n: P, dir: P, L: number, site: Site, cfg: RuleConfig): { avail: number | null; publicUnknown: boolean } {
  if (!site.parcel) return { avail: null, publicUnknown: false }
  const near = nearRings(a, e, n, site)
  const probe = wallProbes(a, dir, n, L, near)
  let publicUnknown = false
  let avail = Infinity
  for (const s of probe) {
    const onEdge = site.parcel!.some(r => distToRingFn(s, r) < 0.05)
    if (!insideAny(s, site.parcel!) && !onEdge) { avail = 0; break }
    // Punkt auf der Grenze: Strahl knapp innerhalb starten, sonst trifft er die eigene Kante nicht
    const d1 = onEdge ? Math.max(0, rayHit(sub(s, mul(n, 0.06)), n, near.parcel) - 0.06) : rayHit(s, n, near.parcel)
    let d = d1
    if (cfg.oeffentliche_flaechen_bis_mitte && Number.isFinite(d1)) {
      const beyond = add(s, mul(n, d1 + 0.1))
      if (site.publicAreas === null) publicUnknown = true
      else {
        const pub = near.pub.filter(r => inside(beyond, r))
        if (pub.length) {
          const d2 = rayHit(beyond, n, pub)
          if (Number.isFinite(d2)) d = d1 + (d2 + 0.1) / 2
        }
      }
    }
    avail = Math.min(avail, d)
  }
  return { avail: Number.isFinite(avail) ? avail : null, publicUnknown }
}

function wallProbes(a: P, dir: P, n: P, L: number, near: { parcel: Ring[]; pub: Ring[] }): P[] {
  const inset = Math.min(0.02, L / 4)
  const us = new Set<number>([inset, L - inset])
  for (let u = 0.5; u < L; u += 0.5) us.add(u)
  for (const r of [...near.parcel, ...near.pub]) for (const v of open(r)) {
    const w = sub(v, a), u = dot(w, dir), d = dot(w, n)
    if (d < -0.5 || d > STRIP || u < -0.6 || u > L + 0.6) continue
    for (const o of [-0.5, -0.3, -0.2, -0.1, -0.05, -0.02, -0.003, 0.003, 0.02, 0.05, 0.1, 0.2, 0.3, 0.5]) { const x = u + o; if (x > inset && x < L - inset) us.add(x) }
  }
  return [...us].sort((x, y) => x - y).map(u => add(a, mul(dir, u)))
}

/** Reichweite vor der Wand, in der Grenzen und öffentliche Flächen berücksichtigt werden (m) */
const STRIP = 80
const bboxCache = new WeakMap<Ring, [number, number, number, number]>()
function bbox(r: Ring): [number, number, number, number] {
  let b = bboxCache.get(r)
  if (!b) {
    b = [Infinity, Infinity, -Infinity, -Infinity]
    for (const p of r) { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]) }
    bboxCache.set(r, b)
  }
  return b
}
/** Nur Flächen, die den Streifen vor der Wand berühren: spart Rechenzeit beim Ziehen */
function nearRings(a: P, e: P, n: P, site: Site): { parcel: Ring[]; pub: Ring[] } {
  const xs = [a[0], e[0], a[0] + n[0] * STRIP, e[0] + n[0] * STRIP], ys = [a[1], e[1], a[1] + n[1] * STRIP, e[1] + n[1] * STRIP]
  const sb = [Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) + 1, Math.max(...ys) + 1]
  const hit = (r: Ring) => { const b = bbox(r); return b[0] <= sb[2] && b[2] >= sb[0] && b[1] <= sb[3] && b[3] >= sb[1] }
  return { parcel: site.parcel ?? [], pub: (site.publicAreas ?? []).filter(hit) }
}

function distToRingFn(p: P, r: Ring): number {
  const q = open(r)
  let m = Infinity
  for (let i = 0; i < q.length; i++) m = Math.min(m, distToSeg(p, q[i], q[(i + 1) % q.length]))
  return m
}

export { cross }
