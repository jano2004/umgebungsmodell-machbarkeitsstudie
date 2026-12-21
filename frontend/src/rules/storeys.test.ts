import { describe, expect, it } from 'vitest'
import NW from './config/NW.json'
import { type Baurecht, type Body, evaluate, type RuleConfig, type Site, type Storey } from './engine'
import { migrateBody, staffelRuecksprungFuer, storeyName } from './storeys'
import { dachVorschlag, grenzKanten, neigungAus, strassenWinkel } from '../tools/studie/site'
import { bodyProfile, sectionFrame } from '../tools/studie/section'

const cfg = NW as unknown as RuleConfig
const baurecht = (o: Partial<Baurecht> = {}): Baurecht => ({
  gebietstyp: 'regel', gebaeudeklasse: 3, wohngebaeude: true, grz_max: null, gfz_max: null, vollgeschosse_max: null,
  wandhoehe_max_nhn: null, firsthoehe_max_nhn: null, tiefe_satzung_faktor: null, baugrenzen: [], baulinien: [], sperrflaechen: [], ...o,
})
const V = (id: string, hoehe = 3, lichte = 2.5): Storey => ({ id, name: '', art: 'voll', hoehe, lichte })
const SG = (r: [number, number, number, number], hoehe = 3, lichte = 2.5): Storey => ({ id: 's', name: '', art: 'staffel', hoehe, lichte, ruecksprung: r })
const DG = (aufbau = 0.4): Storey => ({ id: 'd', name: '', art: 'dach', hoehe: 0, lichte: 0, aufbau })
// 12 × 10 m, Wand 0 = Süd (y = −5), Wand 1 = Ost, Wand 2 = Nord, Wand 3 = West
const body = (gl: Storey[], o: Partial<Body> = {}): Body => ({
  id: 'A', name: 'Haus A', typ: 'haupt', x: 0, y: 0, laenge: 12, breite: 10, drehung: 0, geschossliste: gl,
  wandhoehe: null, nullhoehe: 100, dach: { form: 'flach', neigung: 0, first: 'laengs' }, ...o,
})
const big: [number, number][] = [[-100, -100], [100, -100], [100, 100], [-100, 100]]
const site = (o: Partial<Site> = {}): Site => ({ terrain: () => 100, parcel: [big], parcelArea: 40000, neighbours: [], publicAreas: [], ...o })

describe('Umwandlung alter Varianten', () => {
  it('Geschosszahl und Höhen werden zur Geschossliste EG, 1. OG, 2. OG', () => {
    const old = { id: 'A', name: 'A', typ: 'haupt', x: 0, y: 0, laenge: 12, breite: 10, drehung: 0, geschosse: 3,
      geschosshoehen: [3, 2.8], lichte_eg: 2.6, lichte_og: 2.5, wandhoehe: null, nullhoehe: 100,
      dach: { form: 'flach', neigung: 0, first: 'laengs' } } as unknown as Body
    const b = migrateBody(old)
    expect(b.geschossliste.map(g => g.hoehe)).toEqual([3, 2.8, 2.8])
    expect(b.geschossliste.map(g => g.lichte)).toEqual([2.6, 2.5, 2.5])
    expect(b.geschossliste.map((_, i) => storeyName(b.geschossliste, i))).toEqual(['EG', '1. OG', '2. OG'])
    expect('geschosse' in b).toBe(false)
    const r = evaluate([b], site(), baurecht(), cfg)
    expect(r.bodies[0].wandhoehe).toBeCloseTo(8.6, 6)
    expect(r.bodies[0].vollgeschosse).toBe(3)
  })
  it('bereits umgewandelte Körper bleiben unverändert', () => {
    const b = body([V('a'), V('b')])
    expect(migrateBody(JSON.parse(JSON.stringify(b))).geschossliste).toEqual(b.geschossliste)
  })
})

describe('Geschossfläche mit Staffelgeschoss', () => {
  it('Staffel 12 × 8,5 m über 120 m²: mehr als 3/4, also Vollgeschoss, GF 342 m²', () => {
    const r = evaluate([body([V('a'), V('b'), SG([1.5, 0, 0, 0])])], site(), baurecht(), cfg)
    const m = r.bodies[0]
    expect(m.geschosse[2].flaeche).toBeCloseTo(102, 6)
    expect(m.geschosse[2].vollgeschoss).toBe(true)
    expect(m.vollgeschosse).toBe(3)
    expect(m.geschossflaeche).toBeCloseTo(342, 6)
    expect(m.geschosse[2].rechenweg.join(' ')).toContain('§ 2 Abs. 6 BauO NRW')
    expect(m.wandhoehe).toBeCloseTo(9, 6)
  })
  it('Staffel 12 × 7 m = 84 m² ≤ 90 m²: kein Vollgeschoss, GF 240 m²', () => {
    const m = evaluate([body([V('a'), V('b'), SG([3, 0, 0, 0])])], site(), baurecht(), cfg).bodies[0]
    expect(m.geschosse[2].vollgeschoss).toBe(false)
    expect(m.vollgeschosse).toBe(2)
    expect(m.geschossflaeche).toBeCloseTo(240, 6)
  })
  it('Staffel mit lichter Höhe unter 2,30 m ist kein Vollgeschoss', () => {
    const m = evaluate([body([V('a'), V('b'), SG([0.5, 0, 0, 0], 2.5, 2.2)])], site(), baurecht(), cfg).bodies[0]
    expect(m.geschosse[2].vollgeschoss).toBe(false)
  })
})

describe('Vollgeschoss-Regel Dachgeschoss', () => {
  const dg = (neigung: number) => evaluate([body([V('a'), V('b'), DG()], { dach: { form: 'sattel', neigung, first: 'laengs' } })],
    site(), baurecht(), cfg).bodies[0].geschosse[2]
  it('45° Satteldach: 4,6 m × 12 m = 55,2 m² ≤ 90 m², kein Vollgeschoss', () => {
    const g = dg(45)
    expect(g.flaeche_lichte).toBeCloseTo(55.2, 6)
    expect(g.vollgeschoss).toBe(false)
  })
  it('70° Satteldach: über 90 m² mit 2,30 m, Vollgeschoss', () => {
    const g = dg(70)
    expect(g.flaeche_lichte).toBeGreaterThan(90)
    expect(g.vollgeschoss).toBe(true)
  })
  it('Zahl der Vollgeschosse wird gegen den Höchstwert geprüft', () => {
    const r = evaluate([body([V('a'), V('b'), DG()], { dach: { form: 'sattel', neigung: 70, first: 'laengs' } })],
      site(), baurecht({ vollgeschosse_max: 2 }), cfg)
    expect(r.findings.some(f => f.status === 'verstoss' && f.text.includes('3 Vollgeschosse'))).toBe(true)
  })
  it('Untergeschoss 0,5 m über Gelände ist Kellergeschoss, 2 m darüber oberirdisch', () => {
    const ug: Storey = { id: 'u', name: '', art: 'unter', hoehe: 2.75, lichte: 2.4 }
    const keller = evaluate([body([ug, V('a'), V('b')], { nullhoehe: 100.5 })], site(), baurecht(), cfg).bodies[0]
    expect(keller.geschosse[0].vollgeschoss).toBe(false)
    expect(keller.geschosse[1].ffb).toBe(0)
    const hoch = evaluate([body([ug, V('a'), V('b')], { nullhoehe: 102 })], site(), baurecht(), cfg).bodies[0]
    expect(hoch.geschosse[0].vollgeschoss).toBe(true)
    expect(hoch.vollgeschosse).toBe(3)
  })
})

describe('Abstandsfläche bei Rücksprung', () => {
  // Grundstück: Süd 4 m vor der Wand (y = −9), Nord 3,5 m (y = 8,5)
  const parcel: [number, number][] = [[-30, -9], [30, -9], [30, 8.5], [-30, 8.5]]
  const r = evaluate([body([V('a'), V('b'), SG([2, 0, 0, 0])])], site({ parcel: [parcel] }), baurecht(), cfg)
  it('Außenwand Süd zählt nur bis zur Decke über dem 1. OG', () => {
    const s = r.walls.find(w => w.wall === 0)!
    expect(s.h).toBeCloseTo(6, 6)
    expect(s.noetig).toBe(3)
    expect(s.status).toBe('ok')
  })
  it('Staffelwand Süd: eigene H ab Gelände, Tiefe ab der zurückgesetzten Wand', () => {
    const sg = r.walls.find(w => w.wall === 4)!
    expect(sg.staffel).toBe(true)
    expect(sg.h).toBeCloseTo(9, 6)
    expect(sg.noetig).toBe(3.6)
    expect(sg.vorhanden).toBeCloseTo(6, 6)
    expect(sg.status).toBe('ok')
    expect(sg.a[1]).toBeCloseTo(-3, 6)
  })
  it('bündige Wand Nord reicht bis zur Oberkante Staffel: 3,6 m nötig, 3,5 m vorhanden', () => {
    const n = r.walls.find(w => w.wall === 2)!
    expect(n.h).toBeCloseTo(9, 6)
    expect(n.status).toBe('verstoss')
    expect(r.walls.filter(w => w.staffel)).toHaveLength(1)
  })
})

describe('Schnitt mit Staffelgeschoss', () => {
  it('Querschnitt ist gestuft: 106 vor dem Rücksprung, 109 über dem Staffel', () => {
    const b = body([V('a'), V('b'), SG([2, 0, 0, 0])])
    const p = bodyProfile(b, sectionFrame('quer', b, [0, 0]))!
    const z = (s: number) => p.top.reduce((a, t) => (Math.abs(t[0] - s) < Math.abs(a[0] - s) ? t : a))[1]
    expect(z(-4.5)).toBeCloseTo(106, 6)
    expect(z(0)).toBeCloseTo(109, 6)
  })
})

describe('Abstandsfläche reicht nur mit einem Stück über die Grenze', () => {
  it('schmaler Nachbarstreifen vor einem Teil der Wand wird erkannt', () => {
    // Grundstück bis y = −6, davor Straße (öffentlich) außer einem 1,4 m breiten Nachbarstreifen bei x = 0,2 … 1,6
    const parcel: [number, number][] = [[-20, -6], [20, -6], [20, 20], [-20, 20]]
    const street1: [number, number][] = [[-40, -26], [0.2, -26], [0.2, -6], [-40, -6]]
    const street2: [number, number][] = [[1.6, -26], [40, -26], [40, -6], [1.6, -6]]
    const b = body([V('a'), V('b')], { x: -4 })    // Wand Süd von x = −10 bis 2 bei y = −5: 1 m bis zur Grenze
    const r = evaluate([b], site({ parcel: [parcel], publicAreas: [street1, street2] }), baurecht(), cfg)
    const s = r.walls.find(w => w.wall === 0)!
    expect(s.vorhanden).toBeCloseTo(1, 2)
    expect(s.status).toBe('verstoss')
  })
})

describe('Kellergeschoss', () => {
  const K = (o: Partial<Storey> = {}): Storey => ({ id: 'k', name: '', art: 'unter', hoehe: 2.75, lichte: 2.4, ...o })
  it('Keller 3 m größer nach Süden: Unterbauung 36 m² zählt zur GRZ II, nicht zur GF', () => {
    const r = evaluate([body([K({ erweiterung: [3, 0, 0, 0] }), V('a'), V('b')], { nullhoehe: 100.3 })], site({ parcelArea: 1000 }), baurecht(), cfg)
    const m = r.bodies[0]
    expect(m.geschosse[0].flaeche).toBeCloseTo(156, 6)
    expect(m.geschosse[0].keller).toBe(true)
    expect(m.geschosse[0].ueber_gelaende).toBeCloseTo(0.3, 6)
    expect(m.unterbauung).toBeCloseTo(36, 6)
    expect(m.geschossflaeche).toBeCloseTo(240, 6)
    expect(r.mass.gf_neben).toBeCloseTo(36, 6)
    expect(r.mass.grz).toBe(0.12)
    expect(r.mass.grz_neben).toBe(0.16)
    expect(m.bri).toBeCloseTo(120 * 6 + 156 * 2.75, 6)
  })
  it('Kellerwände am Hang: freiliegende Höhe je Seite', () => {
    const slope: Site['terrain'] = (_x, y) => 100 + 0.1 * y   // Süd tiefer
    const m = evaluate([body([K(), V('a'), V('b')], { nullhoehe: 100.5 })], site({ terrain: slope }), baurecht(), cfg).bodies[0]
    const s = m.keller_frei.find(k => k.richtung === 'S')!, n = m.keller_frei.find(k => k.richtung === 'N')!
    expect(s.hoehe).toBeCloseTo(1.0, 6)   // 100,5 − 99,5
    expect(n.hoehe).toBeCloseTo(0, 6)     // Gelände 100,5
  })
  it('Keller ragt über die Grenze: Verstoß', () => {
    const parcel: [number, number][] = [[-20, -7], [20, -7], [20, 20], [-20, 20]]
    const r = evaluate([body([K({ erweiterung: [3, 0, 0, 0] }), V('a')])], site({ parcel: [parcel] }), baurecht(), cfg)
    expect(r.findings.some(f => f.status === 'verstoss' && f.text.startsWith('Keller von'))).toBe(true)
  })
})

describe('Dachgeschoss mit Kniestock', () => {
  const DGk = (kniestock: number): Storey => ({ ...DG(), kniestock })
  const mk = (kn: number, neigung = 45) => evaluate([body([V('a'), V('b'), DGk(kn)], { dach: { form: 'sattel', neigung, first: 'laengs' } })],
    site(), baurecht(), cfg).bodies[0]
  it('Kniestock hebt die Wandhöhe an, DG-Fußboden bleibt auf der Decke des 1. OG', () => {
    const m = mk(1)
    expect(m.wandhoehe).toBeCloseTo(7, 6)
    expect(m.geschosse[2].ffb).toBeCloseTo(6, 6)
    expect(m.geschosse[2].kniestock).toBeCloseTo(1, 6)
  })
  it('45°, Kniestock 1 m: 2,30 m ab 1,7 m von der Traufe, 6,6 m × 12 m = 79,2 m² ≤ 90 m²', () => {
    const g = mk(1).geschosse[2]
    expect(g.flaeche_lichte).toBeCloseTo(79.2, 6)
    expect(g.bezug).toBeCloseTo(120, 6)
    expect(g.grenze).toBeCloseTo(90, 6)
    expect(g.vollgeschoss).toBe(false)
    expect(g.rechenweg.join(' ')).toContain('Kniestock 1,00 m')
  })
  it('höchster Kniestock bei 45°: 2,30 + 0,40 − 1,25 = 1,45 m', () => {
    const g = mk(0).geschosse[2]
    expect(g.kniestock_max).toBeCloseTo(1.45, 2)
    expect(mk(1.5).geschosse[2].vollgeschoss).toBe(true)
    expect(mk(1.4).geschosse[2].vollgeschoss).toBe(false)
  })
})

describe('Staffelgeschoss: Rücksprung bis kein Vollgeschoss', () => {
  it('12 × 10 m, Grenze 90 m²: Süd-Rücksprung 2,5 m nötig', () => {
    const b = body([V('a'), V('b'), SG([1.5, 0, 0, 0])])
    expect(staffelRuecksprungFuer(b, 0, 90)).toBeCloseTo(2.5, 2)
    expect(staffelRuecksprungFuer(b, 1, 90)).toBeCloseTo(1.42, 2)   // Ost: 10,58 × 8,5 ≤ 90
    const m = evaluate([b], site(), baurecht(), cfg).bodies[0].geschosse[2]
    expect(m.bezug).toBeCloseTo(120, 6)
    expect(m.grenze).toBeCloseTo(90, 6)
  })
  it('schon genug Rücksprung: bleibt unverändert', () => {
    expect(staffelRuecksprungFuer(body([V('a'), SG([3, 0, 0, 0])]), 0, 90)).toBe(3)
  })
})

describe('Dach aus Nachbarhäusern', () => {
  const h = (id: string, traufe: number, first: number, abstand: number) => ({ id, traufe, first, abstand })
  const s = site({ umgebung: [h('a', 106, 110, 10), h('b', 107, 111, 20), h('c', 105, 109, 30), h('d', 108, 108.2, 15), h('e', 120, 125, 80)] })
  it('Median der Häuser mit geneigtem Dach im Umkreis, Flachdach und ferne Häuser zählen nicht', () => {
    expect(dachVorschlag(s, 50)).toEqual({ traufe: 106, first: 110, n: 3, radius: 50 })
    expect(dachVorschlag(site(), 50)).toBeNull()
  })
  it('Neigung aus Kniestock und First: 10 m breit, Kniestock 1 m, First 6 m → 45°', () => {
    expect(neigungAus(body([], { dach: { form: 'sattel', neigung: 0, first: 'laengs' } }), 1, 6)).toBeCloseTo(45, 1)
  })
})

describe('Bestandsgebäude auf dem Grundstück', () => {
  // Bestand 8 × 8 m, Traufe 6 m über Gelände (100), Satteldach, 7 m nördlich des Entwurfs
  const ring: [number, number][] = [[-4, 12], [4, 12], [4, 20], [-4, 20]]
  const bs = (o: Partial<Site> = {}) => site({ bestand: [{ id: 'x', ring, traufe: 106, first: 110 }], ...o })
  it('Abstandsflächen aus der Traufe: 0,4 × 6 = 2,40 → 3 m, Geschosse geschätzt, GRZ mit Bestand', () => {
    const r = evaluate([body([V('a'), V('b')])], bs({ parcelArea: 1000 }), baurecht(), cfg)
    const bw = r.walls.filter(w => w.bestand)
    expect(bw).toHaveLength(4)
    expect(bw.every(w => Math.abs(w.noetig - 3) < 1e-6 && w.status === 'ok')).toBe(true)
    expect(r.bestand[0].geschosse).toBe(2)
    expect(r.mass.bestand_gf).toBeCloseTo(64, 6)
    expect(r.mass.gf_haupt).toBeCloseTo(120, 6)
    expect(r.mass.grz).toBe(0.18)
    expect(r.mass.gfz).toBeCloseTo(0.37, 2)   // (240 + 128) / 1000
  })
  it('Entwurf zu nah: Abstandsflächen überdecken sich mit dem Bestand', () => {
    const r = evaluate([body([V('a'), V('b')], { y: 3 })], bs(), baurecht(), cfg)   // Nordwand bei y = 8, Bestand ab y = 12
    expect(r.findings.some(f => f.status === 'verstoss' && f.text.includes('Bestand 1') && f.text.includes('überdecken'))).toBe(true)
    expect(r.bestand[0].ueberdeckt).toBeGreaterThan(0)
  })
  it('Bestand zu nah an der Grenze: Prüfpunkt, kein Verstoß', () => {
    const parcel: [number, number][] = [[-30, -9], [30, -9], [30, 21], [-30, 21]]
    const r = evaluate([body([V('a'), V('b')])], bs({ parcel: [parcel] }), baurecht(), cfg)
    expect(r.bestand[0].zu_knapp).toBe(1)
    expect(r.findings.some(f => f.status === 'nicht_geprueft' && f.text.includes('Bestandsschutz'))).toBe(true)
    expect(r.findings.some(f => f.status === 'verstoss' && f.text.includes('Bestand'))).toBe(false)
  })
})

describe('Grundstücksgrenzen zum Ausrichten', () => {
  // gedrehtes Grundstück 30 × 20 m (30°), Straße südlich der ersten Kante; Kante 3 mit Knick < 4° zusammengefasst
  const r = (d: number) => (d * Math.PI) / 180
  const rot = (p: [number, number]): [number, number] => [p[0] * Math.cos(r(30)) - p[1] * Math.sin(r(30)), p[0] * Math.sin(r(30)) + p[1] * Math.cos(r(30))]
  const parcel = ([[0, 0], [30, 0], [30, 20], [15, 20.5], [0, 20]] as [number, number][]).map(rot)
  const street = ([[-5, -10], [35, -10], [35, 0], [-5, 0]] as [number, number][]).map(rot)
  const s = site({ parcel: [parcel], publicAreas: [street] })
  it('Kanten nummeriert, Knick zusammengefasst, Straße erkannt', () => {
    const k = grenzKanten(s)
    expect(k).toHaveLength(4)
    expect(k.filter(x => x.strasse).map(x => x.nr)).toEqual([k.find(x => x.strasse)!.nr])
    expect(k.find(x => x.strasse)!.laenge).toBeCloseTo(30, 6)
  })
  it('Standard-Drehung parallel zur Straße: 30°', () => {
    expect(strassenWinkel(s)).toBeCloseTo(30, 1)
    expect(strassenWinkel(site({ parcel: [parcel], publicAreas: [] }))).toBeNull()
  })
})
