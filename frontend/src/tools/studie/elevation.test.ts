import { describe, expect, it } from 'vitest'
import { cutMesh, featureEdges, type Mesh3, projectNeighbours, viewSvg } from './elevation'
import type { Frame } from './section'

/** Quader x 0..10, y 20..30, z 100..106 als Dreiecke (Dach zuerst) */
function box(): Mesh3 {
  const v = (x: number, y: number, z: number) => [x, y, z]
  const q = (a: number[], b: number[], c: number[], d: number[]) => [...a, ...b, ...c, ...a, ...c, ...d]
  const [x0, x1, y0, y1, z0, z1] = [0, 10, 20, 30, 100, 106]
  const dach = q(v(x0, y0, z1), v(x1, y0, z1), v(x1, y1, z1), v(x0, y1, z1))
  const wand = [
    ...q(v(x0, y0, z0), v(x1, y0, z0), v(x1, y0, z1), v(x0, y0, z1)),
    ...q(v(x1, y0, z0), v(x1, y1, z0), v(x1, y1, z1), v(x1, y0, z1)),
    ...q(v(x1, y1, z0), v(x0, y1, z0), v(x0, y1, z1), v(x1, y1, z1)),
    ...q(v(x0, y1, z0), v(x0, y0, z0), v(x0, y0, z1), v(x0, y1, z1)),
    ...q(v(x0, y0, z0), v(x0, y1, z0), v(x1, y1, z0), v(x1, y0, z0)),
  ]
  const pos = new Float32Array([...dach, ...wand])
  return { id: 'g1', pos, dach: dach.length, fe: featureEdges(pos), bb: [x0, y0, x1, y1], traufe: z1, first: z1, mitte: [5, 25] }
}
const frame = (y: number): Frame => ({ o: [0, y], d: [1, 0], mode: 'S', titel: '' })

describe('Nachbarbebauung', () => {
  it('Körperkanten ohne Diagonalen der Dreiecksteilung', () => {
    const m = box()
    let n = 0
    for (const f of m.fe) for (let e = 0; e < 3; e++) if (f & (1 << e)) n++
    // 12 Quaderkanten, je zwei Dreiecke = 24 Kantenmarken, Diagonalen nicht dabei
    expect(n).toBe(24)
  })

  it('Schnitt durch den Quader ergibt das Rechteck 10 × 6 m', () => {
    const polys = cutMesh(box(), frame(25))
    expect(polys.length).toBe(1)
    const s = polys[0].map(p => p[0]), z = polys[0].map(p => p[1])
    expect(Math.min(...s)).toBeCloseTo(0); expect(Math.max(...s)).toBeCloseTo(10)
    expect(Math.min(...z)).toBeCloseTo(100); expect(Math.max(...z)).toBeCloseTo(106)
    expect(cutMesh(box(), frame(0)).length).toBe(0)
  })

  it('Ansicht zeigt nur Gebäude innerhalb der Blicktiefe', () => {
    const m = box()
    expect(projectNeighbours([m], frame(0), 15, -50, 50, []).length).toBe(0)
    const tris = projectNeighbours([m], frame(0), 30, -50, 50, [])
    expect(tris.length).toBeGreaterThan(0)
    expect(projectNeighbours([m], frame(0), 30, -50, 50, ['g1']).length).toBe(0)
    // vordere Fassade (Tiefe 20) wird zuletzt gezeichnet
    const svg = viewSvg(tris, s => s, z => -z, 30)
    expect(svg.length).toBeGreaterThan(0)
    const front = tris.filter(t => t.depth < 20.5).length
    expect(front).toBeGreaterThan(0)
  })
})
