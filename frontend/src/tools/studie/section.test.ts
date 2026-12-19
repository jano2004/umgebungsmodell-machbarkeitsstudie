import { describe, expect, it } from 'vitest'
import type { Body } from '../../rules/engine'
import { bodyProfile, cutInterval, cutRing, roofZ, sectionFrame } from './section'

const body = (o: Partial<Body> = {}): Body => ({
  id: 'A', name: 'A', typ: 'haupt', x: 0, y: 0, laenge: 12, breite: 10, drehung: 0, 
  geschossliste: [{ id: 'g1', name: '', art: 'voll', hoehe: 3, lichte: 2.5 }, { id: 'g2', name: '', art: 'voll', hoehe: 3, lichte: 2.5 }], wandhoehe: null, nullhoehe: 100,
  dach: { form: 'sattel', neigung: 45, first: 'laengs' }, ...o,
})

describe('Schnitt', () => {
  it('Querschnitt durch Satteldach: Traufe 106, First 111', () => {
    const b = body(), f = sectionFrame('quer', b, [0, 0])
    expect(cutInterval(b, f)).toEqual([-5, 5])
    const p = bodyProfile(b, f)!
    expect(p.top[0][1]).toBeCloseTo(106, 2)
    expect(Math.max(...p.top.map(t => t[1]))).toBeCloseTo(111, 2)
  })
  it('Längsschnitt zeigt den First durchgehend', () => {
    const b = body(), p = bodyProfile(b, sectionFrame('laengs', b, [0, 0]))!
    expect(p.s1 - p.s0).toBeCloseTo(12, 6)
    expect(p.top.every(t => Math.abs(t[1] - 111) < 0.01)).toBe(true)
  })
  it('gedrehter Körper, Walm- und Pultdach', () => {
    const b = body({ drehung: 30, dach: { form: 'walm', neigung: 45, first: 'laengs' } })
    expect(roofZ(b, [b.x, b.y])).toBeCloseTo(111, 6)
    const pult = body({ dach: { form: 'pult', neigung: 45, first: 'laengs' } })
    expect(roofZ(pult, [0, -5])).toBeCloseTo(106, 6)
    expect(roofZ(pult, [0, 5])).toBeCloseTo(116, 6)
    expect(roofZ(pult, [0, 6])).toBeNull()
  })
  it('Nachbarumring wird geschnitten', () => {
    const f = sectionFrame('S', null, [0, 0])
    expect(cutRing([[10, -2], [20, -2], [20, 2], [10, 2]], f)).toEqual([[10, 20]])
  })
})
