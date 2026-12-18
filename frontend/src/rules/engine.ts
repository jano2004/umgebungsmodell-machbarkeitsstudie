// Regelmodul Abstandsflächen und Maß der Nutzung.
// Reine Berechnung ohne UI-Abhängigkeit. Koordinaten lokal in m (x Ost, y Nord),
// Höhen absolut in m ü. NHN. Ein Ergebnis ist nur dann „ok“, wenn es sicher
// geprüft werden konnte; sonst „nicht_geprueft“.
import {
  add, convexIntersectionArea, cross, distToSeg, dot, inside, insideAny, len, mul, norm, open, type P,
  polygonInside, polygonsIntersect, rayHit, type Ring, sub,
} from './geometry'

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
  geschosse: number               // Vollgeschosse
  geschosshoehen: number[]        // Rohbauhöhe je Geschoss, von unten
  lichte_eg: number; lichte_og: number
  wandhoehe: number | null        // null = aus Geschossen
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
  baugrenzen: Ring[]
  baulinien: P[][]
  sperrflaechen: Ring[]
}

export interface RuleConfig {
  land: string; name: string; paragraf: string; stand: string; quelle: string; abgeglichen: boolean
  mindesttiefe: number
  faktor: Record<string, { f: number | null; absatz: string; text?: string }>
  oeffentlich_kern_urban: { f: number; gebiete: string[]; absatz: string } | null
  sonderfall_wohngebaeude: { aktiv: boolean; gebaeudeklassen?: number[]; max_geschosse?: number; tiefe?: number; absatz?: string; text?: string }
  dach: { voll_ab_grad: number; drittel_ab_grad: number; giebel_anteil: number; giebel_dreieck_ausser_betracht: { breite: number; hoehe: number } | null; absatz: string }
  grenzbebauung: { max_mittlere_wandhoehe: number; max_laenge_je_grenze: number; max_laenge_gesamt: number; absatz: string; typen: string[] }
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
  status: Status
  rechenweg: string[]
  flaeche: Ring            // Abstandsfläche (Rechteck vor der Wand)
}

export interface Finding { status: Status; text: string; bodies?: string[]; walls?: [string, number][] }

export interface BodyMetrics {
  id: string; grundflaeche: number; geschossflaeche: number; bri: number
  wandhoehe: number; wandhoehe_aus_geschossen: number; dachhoehe: number
  oberkante_wand: number; first: number
  gelaende_min: number | null; gelaende_max: number | null
  ueber_hoechstem: number | null; sockel: number | null
}

export interface Result {
  walls: WallResult[]
  bodies: BodyMetrics[]
  findings: Finding[]
  mass: {
    grundstueck: number | null; gf_haupt: number; gf_neben: number; geschossflaeche: number; bri: number
    grz: number | null; grz_neben: number | null; gfz: number | null
  }
  verstoesse: number
  ungeprueft: number
}

// ------------------------------------------------------------------ Hilfen

const r2 = (x: number) => Math.round(x * 100) / 100
const fmt = (x: number, d = 2) => x.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d })

export function wallHeightFromStoreys(b: Body): number {
  return b.geschosshoehen.slice(0, b.geschosse).reduce((s, h) => s + h, 0)
}
export function wallHeight(b: Body): number { return b.wandhoehe ?? wallHeightFromStoreys(b) }

export function roofHeight(b: Body): number {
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
  const metrics: BodyMetrics[] = []
  const { f: factor, quelle: fQuelle } = depthFactor(cfg, br)
  const neighbourRings = site.neighbours.flatMap(n => n.ring.map(r => ({ id: n.id, nummer: n.nummer, r })))

  for (const b of bodies) {
    const c = corners(b)
    const wh = wallHeight(b), dh = roofHeight(b)
    const top = b.nullhoehe + wh
    const terr = c.map(p => site.terrain(p[0], p[1]))
    const inner = sampleWall(c[0], c[2], 5).concat(sampleWall(c[1], c[3], 5)).map(p => site.terrain(p[0], p[1]))
    const allT = [...terr, ...inner].filter((z): z is number => z !== null)
    const gmin = allT.length ? Math.min(...allT) : null, gmax = allT.length ? Math.max(...allT) : null
    const gf = b.laenge * b.breite
    const span = b.dach.first === 'laengs' ? b.breite : b.laenge, run = b.dach.first === 'laengs' ? b.laenge : b.breite
    const roofVol = b.dach.form === 'flach' ? 0
      : b.dach.form === 'walm' ? dh * span * (3 * Math.max(run, span) - span) / 6   // Walmdach, Pyramide bei quadratischem Grundriss
        : gf * dh / 2
    const voll = b.typ === 'haupt' ? b.geschosse : 0
    metrics.push({
      id: b.id, grundflaeche: gf, geschossflaeche: gf * voll, bri: gf * wh + roofVol,
      wandhoehe: wh, wandhoehe_aus_geschossen: wallHeightFromStoreys(b), dachhoehe: dh,
      oberkante_wand: top, first: top + dh,
      gelaende_min: gmin, gelaende_max: gmax,
      ueber_hoechstem: gmax !== null ? b.nullhoehe - gmax : null, sockel: gmin !== null ? b.nullhoehe - gmin : null,
    })

    const privTypes = cfg.grenzbebauung.typen
    for (let i = 0; i < 4; i++) {
      const a = c[i], e = c[(i + 1) % 4]
      const dir = norm(sub(e, a)), n: P = [dir[1], -dir[0]]   // nach außen (Polygon gegen Uhrzeigersinn)
      const L = len(sub(e, a))
      const role = wallRole(b, i)
      const rech: string[] = []
      // mittlere Wandhöhe über vorhandenem Gelände
      const pts = sampleWall(a, e, 11)
      const tz = pts.map(p => site.terrain(p[0], p[1]))
      let status: Status = 'ok'
      let hw = NaN
      const wallTop = role === 'pult_hoch' ? top + dh : top
      if (tz.some(z => z === null)) {
        status = 'nicht_geprueft'; rech.push('Gelände unter der Wand nicht vollständig bekannt.')
      } else {
        const mean = (tz as number[]).reduce((s, z) => s + z, 0) / tz.length
        hw = wallTop - mean
        rech.push(`Oberkante Wand ${fmt(wallTop)} − mittleres Gelände ${fmt(mean)} = Wandhöhe ${fmt(hw)} m`)
      }
      // Dachanteil
      let roofAdd = 0
      const p = b.dach.neigung
      if (role === 'traufe' || role === 'walm' || role === 'pult_tief') {
        const part = p > cfg.dach.voll_ab_grad ? 1 : p > cfg.dach.drittel_ab_grad ? 1 / 3 : 0
        roofAdd = dh * part
        rech.push(part === 0 ? `Dachneigung ${fmt(p, 0)}° bis ${cfg.dach.drittel_ab_grad}°: Dach zählt nicht`
          : `Dachneigung ${fmt(p, 0)}°: Dachhöhe ${fmt(dh)} m × ${part === 1 ? '1' : '1/3'} = ${fmt(roofAdd)} m`)
      } else if (role === 'giebel') {
        const gw = b.dach.first === 'laengs' ? b.breite : b.laenge
        const gh = dh
        const ex = cfg.dach.giebel_dreieck_ausser_betracht
        if (p > cfg.dach.voll_ab_grad && b.dach.form === 'sattel') {
          roofAdd = gh; rech.push(`Giebel, beide Dachseiten über ${cfg.dach.voll_ab_grad}°: voll ${fmt(gh)} m`)
        } else if (ex && gw <= ex.breite && gh <= ex.hoehe) {
          rech.push(`Giebeldreieck ${fmt(gw)} × ${fmt(gh)} m bleibt außer Betracht`)
        } else {
          roofAdd = gh * cfg.dach.giebel_anteil
          rech.push(`Giebelfläche Höhe ${fmt(gh)} m × 1/3 = ${fmt(roofAdd)} m`)
        }
      }
      const h = hw + roofAdd
      if (!Number.isNaN(h)) rech.push(`H = ${fmt(hw)} + ${fmt(roofAdd)} = ${fmt(h)} m`)

      // Grenzbebauung (Garagen u. ä.)
      const privileged = privTypes.includes(b.typ) && !Number.isNaN(hw) && hw + (role === 'giebel' ? 0 : 0) <= cfg.grenzbebauung.max_mittlere_wandhoehe
      // erforderliche Tiefe
      let need = 0
      if (privileged) {
        rech.push(`Mittlere Wandhöhe ≤ ${fmt(cfg.grenzbebauung.max_mittlere_wandhoehe)} m: ohne eigene Abstandsfläche zulässig (${cfg.paragraf} ${cfg.grenzbebauung.absatz}), Längen werden geprüft`)
      } else if (Number.isNaN(h)) {
        need = cfg.mindesttiefe
      } else {
        const sf = cfg.sonderfall_wohngebaeude
        if (sf.aktiv && br.wohngebaeude && br.gebaeudeklasse !== null && sf.gebaeudeklassen!.includes(br.gebaeudeklasse)
          && b.typ === 'haupt' && b.geschosse <= sf.max_geschosse! && !br.tiefe_satzung_faktor) {
          need = sf.tiefe!
          rech.push(`${sf.text} (${cfg.paragraf} ${sf.absatz}): T = ${fmt(need)} m`)
        } else if (factor === null) {
          status = 'nicht_geprueft'; need = cfg.mindesttiefe
          rech.push(`${cfg.faktor[br.gebietstyp]?.text ?? 'Kein Faktor hinterlegt'}: nicht geprüft`)
        } else {
          need = requiredDepth(h, factor, cfg.mindesttiefe)
          rech.push(`T = max(${fmt(cfg.mindesttiefe)}; ${fmt(factor, 2)} × ${fmt(h)}) = ${fmt(need)} m (${fQuelle})`)
        }
      }

      // verfügbare Tiefe bis zur Grenze, bei öffentlichen Flächen bis zu deren Mitte
      let avail: number | null = null
      if (!site.parcel) {
        status = 'nicht_geprueft'; rech.push('Grundstück unbekannt.')
      } else {
        const probe = sampleWall(add(a, mul(dir, Math.min(0.05, L / 4))), sub(e, mul(dir, Math.min(0.05, L / 4))), 7)
        let publicUnknown = false
        avail = Infinity
        for (const s of probe) {
          const onEdge = site.parcel.some(r => distToRingFn(s, r) < 0.05)
          if (!insideAny(s, site.parcel) && !onEdge) { avail = 0; break }
          // Punkt auf der Grenze: Strahl knapp innerhalb starten, sonst trifft er die eigene Kante nicht
          const d1 = onEdge ? Math.max(0, rayHit(sub(s, mul(n, 0.06)), n, site.parcel) - 0.06) : rayHit(s, n, site.parcel)
          let d = d1
          if (cfg.oeffentliche_flaechen_bis_mitte && Number.isFinite(d1)) {
            const beyond = add(s, mul(n, d1 + 0.1))
            if (site.publicAreas === null) publicUnknown = true
            else {
              const pub = site.publicAreas.filter(r => inside(beyond, r))
              if (pub.length) {
                const d2 = rayHit(beyond, n, pub)
                if (Number.isFinite(d2)) d = d1 + (d2 + 0.1) / 2
              }
            }
          }
          avail = Math.min(avail, d)
        }
        if (!Number.isFinite(avail)) avail = null
        if (avail !== null) rech.push(`Verfügbar bis Grenze${cfg.oeffentliche_flaechen_bis_mitte ? ' bzw. Mitte öffentlicher Fläche' : ''}: ${fmt(avail)} m`)
        if (publicUnknown && avail !== null && avail < need) {
          status = 'nicht_geprueft'; rech.push('Nutzung der Nachbarfläche unbekannt (öffentliche Fläche?): nicht geprüft')
        }
      }

      if (status === 'ok' && !privileged && avail !== null && avail + 0.005 < need) status = 'verstoss'
      if (!cfg.abgeglichen && status === 'ok') { status = 'nicht_geprueft'; rech.push(`Regeln ${cfg.name} nicht mit dem Gesetzestext abgeglichen.`) }

      const depth = privileged ? 0 : need
      const fl: Ring = [a, e, add(e, mul(n, depth)), add(a, mul(n, depth))]
      walls.push({ body: b.id, wall: i, richtung: direction(n), laenge: L, a, b: e, normal: n, hw, dachanteil: roofAdd,
        h, noetig: depth, vorhanden: avail, privilegiert: privileged, status, rechenweg: rech, flaeche: fl })
    }
  }

  // ---- Verstöße je Wand als Klartext
  const name = (id: string) => bodies.find(b => b.id === id)?.name ?? id
  for (const w of walls) {
    if (w.status === 'verstoss')
      findings.push({ status: 'verstoss', bodies: [w.body], walls: [[w.body, w.wall]],
        text: `${name(w.body)}, Wand ${w.richtung}: Abstandsfläche ${fmt(w.noetig)} m nötig, nur ${fmt(w.vorhanden ?? 0)} m bis zur Grenze.` })
  }
  const ung = walls.filter(w => w.status === 'nicht_geprueft')
  if (ung.length) findings.push({ status: 'nicht_geprueft', walls: ung.map(w => [w.body, w.wall]),
    text: `${ung.length} Wand/Wände nicht geprüft (Details im Tooltip der Tabelle).` })

  // ---- Überdeckung von Abstandsflächen verschiedener Baukörper
  const lim = Math.cos((cfg.ueberdeckung_winkel_grad * Math.PI) / 180)
  for (let i = 0; i < walls.length; i++) for (let j = i + 1; j < walls.length; j++) {
    const A = walls[i], B = walls[j]
    if (A.body === B.body || A.noetig <= 0 || B.noetig <= 0) continue
    // Winkel zwischen den Außenwänden: Wände, die mehr als 75° zueinander stehen, dürfen sich überdecken
    const dirA = norm(sub(A.b, A.a)), dirB = norm(sub(B.b, B.a))
    const parallelish = Math.abs(dot(dirA, dirB)) > lim  // Winkel < 75°
    if (!parallelish) continue
    if (dot(A.normal, B.normal) > 0) continue            // gleiche Richtung, stehen nicht gegenüber
    const ov = convexIntersectionArea(A.flaeche, B.flaeche)
    if (ov > 0.01) {
      A.status = B.status = 'verstoss'
      findings.push({ status: 'verstoss', bodies: [A.body, B.body], walls: [[A.body, A.wall], [B.body, B.wall]],
        text: `Abstandsflächen von ${name(A.body)} (${A.richtung}) und ${name(B.body)} (${B.richtung}) überdecken sich (${fmt(ov, 1)} m²).` })
    }
  }
  // ---- Abstandsfläche auf einem anderen Baukörper
  for (const w of walls) {
    if (w.noetig <= 0) continue
    for (const b of bodies) {
      if (b.id === w.body || cfg.grenzbebauung.typen.includes(b.typ) && wallHeight(b) <= cfg.grenzbebauung.max_mittlere_wandhoehe) continue
      const ov = convexIntersectionArea(w.flaeche, corners(b))
      if (ov > 0.01) {
        w.status = 'verstoss'
        findings.push({ status: 'verstoss', bodies: [w.body, b.id], walls: [[w.body, w.wall]],
          text: `Abstandsfläche von ${name(w.body)} (${w.richtung}) liegt auf ${name(b.id)}.` })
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
    if (br.baugrenzen.length && b.typ === 'haupt' && !br.baugrenzen.some(r => polygonInside(c, r)))
      findings.push({ status: 'verstoss', bodies: [b.id], text: `${b.name} überschreitet die Baugrenze.` })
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
  const gfN = neben.reduce((s, m) => s + m.grundflaeche, 0)
  const gfl = metrics.reduce((s, m) => s + m.geschossflaeche, 0)
  const A = site.parcelArea
  const mass = { ...massDerNutzung(A, gfH, gfN, gfl), bri: metrics.reduce((s, m) => s + m.bri, 0) }
  const check = (label: string, v: number | null, max: number | null, d = 2) => {
    if (max === null) findings.push({ status: 'nicht_geprueft', text: `${label}: zulässiger Wert nicht eingetragen, nicht geprüft.` })
    else if (v === null) findings.push({ status: 'nicht_geprueft', text: `${label}: Grundstücksfläche unbekannt, nicht geprüft.` })
    else if (v > max + 1e-9) findings.push({ status: 'verstoss', text: `${label} ${fmt(v, d)} überschreitet zulässige ${fmt(max, d)}.` })
  }
  check('GRZ', mass.grz, br.grz_max)
  check('GRZ mit Nebenanlagen', mass.grz_neben, br.grz_max === null ? null : Math.min(0.8, br.grz_max * 1.5))
  check('GFZ', mass.gfz, br.gfz_max)
  const maxG = Math.max(0, ...bodies.filter(b => b.typ === 'haupt').map(b => b.geschosse))
  if (br.vollgeschosse_max === null) findings.push({ status: 'nicht_geprueft', text: 'Vollgeschosse: zulässige Zahl nicht eingetragen, nicht geprüft.' })
  else if (maxG > br.vollgeschosse_max) findings.push({ status: 'verstoss', text: `${maxG} Vollgeschosse, zulässig ${br.vollgeschosse_max}.` })
  const hm = (label: string, val: (m: BodyMetrics) => number, max: number | null) => {
    if (max === null) { findings.push({ status: 'nicht_geprueft', text: `${label}: nicht eingetragen, nicht geprüft.` }); return }
    for (const m of haupt) if (val(m) > max + 0.005)
      findings.push({ status: 'verstoss', bodies: [m.id], text: `${name(m.id)}: ${label} ${fmt(val(m))} m ü. NHN, zulässig ${fmt(max)}.` })
  }
  hm('Wandhöhe (Oberkante Wand)', m => m.oberkante_wand, br.wandhoehe_max_nhn)
  hm('Firsthöhe', m => m.first, br.firsthoehe_max_nhn)

  for (const h of cfg.hinweise) findings.push({ status: 'nicht_geprueft', text: h })
  if (!cfg.abgeglichen) findings.unshift({ status: 'nicht_geprueft', text: `Regeln ${cfg.name} (${cfg.paragraf}) sind nicht mit dem aktuellen Gesetzestext abgeglichen.` })

  return {
    walls, bodies: metrics, findings, mass,
    verstoesse: findings.filter(f => f.status === 'verstoss').length,
    ungeprueft: findings.filter(f => f.status === 'nicht_geprueft').length,
  }
}

export function massDerNutzung(A: number | null, gfHaupt: number, gfNeben: number, geschossflaeche: number) {
  return {
    grundstueck: A, gf_haupt: gfHaupt, gf_neben: gfNeben, geschossflaeche, bri: 0,
    grz: A ? r2(gfHaupt / A) : null,
    grz_neben: A ? r2((gfHaupt + gfNeben) / A) : null,
    gfz: A ? r2(geschossflaeche / A) : null,
  }
}

function distToRingFn(p: P, r: Ring): number {
  const q = open(r)
  let m = Infinity
  for (let i = 0; i < q.length; i++) m = Math.min(m, distToSeg(p, q[i], q[(i + 1) % q.length]))
  return m
}

export { cross }
