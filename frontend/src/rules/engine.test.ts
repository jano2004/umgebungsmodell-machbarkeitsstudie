import { describe, expect, it } from 'vitest'
import NW from './config/NW.json'
import { type Baurecht, type Body, corners, evaluate, massDerNutzung, requiredDepth, type RuleConfig, type Site } from './engine'

const cfg = NW as unknown as RuleConfig
const baurecht = (o: Partial<Baurecht> = {}): Baurecht => ({
  gebietstyp: 'regel', gebaeudeklasse: 3, wohngebaeude: true, grz_max: null, gfz_max: null, vollgeschosse_max: null,
  wandhoehe_max_nhn: null, firsthoehe_max_nhn: null, tiefe_satzung_faktor: null, baugrenzen: [], baulinien: [], sperrflaechen: [], ...o,
})
const body = (o: Partial<Body> = {}): Body => ({
  id: 'A', name: 'Haus A', typ: 'haupt', x: 0, y: 0, laenge: 12, breite: 10, drehung: 0, 
  geschossliste: [{ id: 'g1', name: '', art: 'voll', hoehe: 3, lichte: 2.5 }, { id: 'g2', name: '', art: 'voll', hoehe: 3, lichte: 2.5 }], wandhoehe: null, nullhoehe: 100,
  dach: { form: 'flach', neigung: 0, first: 'laengs' }, ...o,
})
const big: [number, number][] = [[-100, -100], [100, -100], [100, 100], [-100, 100]]
const flat = (z = 100): Site['terrain'] => () => z
const site = (o: Partial<Site> = {}): Site => ({ terrain: flat(), parcel: [big], parcelArea: 40000, neighbours: [], publicAreas: [], ...o })

describe('Tiefe der Abstandsfläche (Pflichtfälle)', () => {
  it('H = 14,93 m bei 0,4 H ergibt 5,97 m', () => expect(requiredDepth(14.93, 0.4, 3)).toBe(5.97))
  it('H = 9,80 m bei 0,4 H ergibt 3,92 m', () => expect(requiredDepth(9.8, 0.4, 3)).toBe(3.92))
  it('H = 5,00 m bei 0,4 H ergibt die Mindesttiefe 3,00 m', () => expect(requiredDepth(5, 0.4, 3)).toBe(3))
})

describe('Maß der Nutzung (Pflichtfall)', () => {
  it('3.200 m², GR 588,7 m², GF 2.114,6 m² ergibt GRZ 0,18 und GFZ 0,66', () => {
    const m = massDerNutzung(3200, 588.7, 0, 2114.6)
    expect(m.grz).toBe(0.18)
    expect(m.gfz).toBe(0.66)
  })
})

describe('H über vorhandenem Gelände', () => {
  it('Flachdach auf ebenem Gelände: H = Wandhöhe', () => {
    const r = evaluate([body({ wandhoehe: 9.8 })], site(), baurecht(), cfg)
    expect(r.walls[0].h).toBeCloseTo(9.8, 6)
    expect(r.walls[0].noetig).toBe(3.92)
  })
  it('geneigtes Gelände: H je Wand aus dem mittleren Gelände, nicht aus ±0,00', () => {
    // Gelände fällt nach Süden um 10 % (y negativ = tiefer), ±0,00 = 100
    const slope: Site['terrain'] = (_x, y) => 100 + 0.1 * y
    const r = evaluate([body({ wandhoehe: 6 })], site({ terrain: slope }), baurecht(), cfg)
    const s = r.walls.find(w => w.richtung === 'S')!   // Wand bei y = -5 -> Gelände 99,5
    const n = r.walls.find(w => w.richtung === 'N')!   // Wand bei y = +5 -> Gelände 100,5
    const o = r.walls.find(w => w.richtung === 'O')!   // Wand quer zum Hang, Mittel 100
    expect(s.h).toBeCloseTo(6.5, 6)
    expect(n.h).toBeCloseTo(5.5, 6)
    expect(o.h).toBeCloseTo(6.0, 6)
    expect(s.noetig).toBe(3)        // 0,4 × 6,5 = 2,60 -> Mindesttiefe
  })
})

describe('Satteldach mit Giebel', () => {
  it('Traufseite bei 45° zählt nicht, Giebel zu einem Drittel', () => {
    // 12 × 10 m, First längs, 45°: Dachhöhe 5 m
    const r = evaluate([body({ wandhoehe: 6, dach: { form: 'sattel', neigung: 45, first: 'laengs' } })], site(), baurecht(), cfg)
    const trauf = r.walls[0], giebel = r.walls[1]
    expect(trauf.dachanteil).toBe(0)
    expect(trauf.h).toBeCloseTo(6, 6)
    expect(giebel.dachanteil).toBeCloseTo(5 / 3, 6)
    expect(giebel.h).toBeCloseTo(6 + 5 / 3, 6)
    expect(giebel.noetig).toBe(3.07)  // 0,4 × 7,667
  })
  it('Dachneigung über 45° bis 70° zählt auf der Traufseite zu einem Drittel', () => {
    const r = evaluate([body({ wandhoehe: 6, dach: { form: 'sattel', neigung: 60, first: 'laengs' } })], site(), baurecht(), cfg)
    const dh = 5 * Math.tan((60 * Math.PI) / 180)
    expect(r.walls[0].dachanteil).toBeCloseTo(dh / 3, 6)
  })
  it('über 70° voll', () => {
    const r = evaluate([body({ wandhoehe: 6, dach: { form: 'sattel', neigung: 75, first: 'laengs' } })], site(), baurecht(), cfg)
    expect(r.walls[0].dachanteil).toBeCloseTo(5 * Math.tan((75 * Math.PI) / 180), 6)
  })
})

describe('Zwei sich überdeckende Abstandsflächen', () => {
  it('gegenüberliegende Wände mit 4 m Abstand bei je 3,92 m Tiefe sind ein Verstoß', () => {
    const a = body({ id: 'A', name: 'Haus A', wandhoehe: 9.8, y: 0 })
    const b = body({ id: 'B', name: 'Haus B', wandhoehe: 9.8, y: 14 })   // Lücke 4 m
    const r = evaluate([a, b], site(), baurecht(), cfg)
    expect(r.findings.some(f => f.status === 'verstoss' && f.text.includes('überdecken'))).toBe(true)
    expect(r.walls.find(w => w.body === 'A' && w.richtung === 'N')!.status).toBe('verstoss')
  })
  it('bei 8 m Abstand keine Überdeckung', () => {
    const r = evaluate([body({ id: 'A', wandhoehe: 9.8 }), body({ id: 'B', wandhoehe: 9.8, y: 18 })], site(), baurecht(), cfg)
    expect(r.findings.some(f => f.text.includes('überdecken'))).toBe(false)
  })
  it('Wände über 75° zueinander dürfen sich überdecken', () => {
    const a = body({ id: 'A', wandhoehe: 9.8 })
    const b = body({ id: 'B', wandhoehe: 9.8, x: 14, y: 12 })   // über Eck: Flächen überlappen nur zwischen rechtwinkligen Wänden
    const r = evaluate([a, b], site(), baurecht(), cfg)
    expect(r.findings.some(f => f.text.includes('überdecken'))).toBe(false)
  })
})

describe('Grundstück und Sonderfälle', () => {
  it('zu nah an der Grenze ist ein Verstoß', () => {
    const parcel: [number, number][] = [[-10, -10], [10, -10], [10, 10], [-10, 10]]
    const r = evaluate([body({ wandhoehe: 9.8, laenge: 12, breite: 10 })], site({ parcel: [parcel], parcelArea: 400 }), baurecht(), cfg)
    const s = r.walls.find(w => w.richtung === 'S')!
    expect(s.vorhanden).toBeCloseTo(5, 6)
    expect(s.status).toBe('ok')
    const o = r.walls.find(w => w.richtung === 'O')!
    expect(o.vorhanden).toBeCloseTo(4, 6)
    expect(o.status).toBe('ok')
    const r2 = evaluate([body({ wandhoehe: 12, x: 2 })], site({ parcel: [parcel], parcelArea: 400 }), baurecht(), cfg)
    expect(r2.walls.find(w => w.richtung === 'O')!.status).toBe('verstoss')   // 4,80 nötig, 2 vorhanden
  })
  it('öffentliche Verkehrsfläche zählt bis zur Mitte', () => {
    const parcel: [number, number][] = [[-10, -10], [10, -10], [10, 10], [-10, 10]]
    const street: [number, number][] = [[10, -50], [20, -50], [20, 50], [10, 50]]   // 10 m breit östlich
    const b = body({ wandhoehe: 12, x: 2 })
    const r = evaluate([b], site({ parcel: [parcel], publicAreas: [street] }), baurecht(), cfg)
    const o = r.walls.find(w => w.richtung === 'O')!
    expect(o.vorhanden).toBeCloseTo(2 + 5, 1)
    expect(o.status).toBe('ok')
  })
  it('Nutzung unbekannt und zu knapp: nicht geprüft statt in Ordnung', () => {
    const parcel: [number, number][] = [[-10, -10], [10, -10], [10, 10], [-10, 10]]
    const r = evaluate([body({ wandhoehe: 12, x: 2 })], site({ parcel: [parcel], publicAreas: null }), baurecht(), cfg)
    expect(r.walls.find(w => w.richtung === 'O')!.status).toBe('nicht_geprueft')
  })
  it('Wohngebäude GKL 1/2 mit bis zu 3 Geschossen: 3 m', () => {
    const r = evaluate([body({ wandhoehe: 12 })], site(), baurecht({ gebaeudeklasse: 2 }), cfg)
    expect(r.walls[0].noetig).toBe(3)
  })
  it('Grenzgarage bis 3 m mittlere Wandhöhe braucht keine Abstandsfläche, Länge wird geprüft', () => {
    const parcel: [number, number][] = [[-10, -10], [10, -10], [10, 10], [-10, 10]]
    const g = body({ id: 'G', name: 'Garage', typ: 'garage', laenge: 10, breite: 6, x: 0, y: 7, wandhoehe: 2.8 })
    const nb = { id: 'n', nummer: '12', ring: [[[-10, 10], [10, 10], [10, 30], [-10, 30]] as [number, number][]] }
    const r = evaluate([g], site({ parcel: [parcel], neighbours: [nb] }), baurecht(), cfg)
    expect(r.walls.every(w => w.privilegiert)).toBe(true)
    expect(r.findings.some(f => f.text.includes('Grenzbebauung'))).toBe(true)   // 10 m > 9 m zu Flurstück 12
  })
  it('Ecken gegen den Uhrzeigersinn', () => {
    const c = corners(body())
    expect(c[0]).toEqual([-6, -5]); expect(c[2]).toEqual([6, 5])
  })
})
