// Ebene Geometrie für das Regelmodul. Keine Abhängigkeit zu Vue oder Three.js.
export type P = [number, number]
export type Ring = P[]

export const sub = (a: P, b: P): P => [a[0] - b[0], a[1] - b[1]]
export const add = (a: P, b: P): P => [a[0] + b[0], a[1] + b[1]]
export const mul = (a: P, k: number): P => [a[0] * k, a[1] * k]
export const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1]
export const cross = (a: P, b: P) => a[0] * b[1] - a[1] * b[0]
export const len = (a: P) => Math.hypot(a[0], a[1])
export const norm = (a: P): P => { const l = len(a) || 1; return [a[0] / l, a[1] / l] }

/** Ring ohne doppelten Schlusspunkt */
export function open(r: Ring): Ring {
  return r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r
}

export function area(r: Ring): number {
  const q = open(r)
  let s = 0
  for (let i = 0; i < q.length; i++) s += cross(q[i], q[(i + 1) % q.length])
  return s / 2
}

export function inside(p: P, r: Ring): boolean {
  const q = open(r)
  let c = false
  for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
    const [xi, yi] = q[i], [xj, yj] = q[j]
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c
  }
  return c
}
export const insideAny = (p: P, rings: Ring[]) => rings.some(r => inside(p, r))

/** Abstand Strahl o + t·d (t > eps) zum ersten Schnitt mit einer Kante, sonst Infinity */
export function rayHit(o: P, d: P, rings: Ring[], eps = 1e-7): number {
  let best = Infinity
  for (const r0 of rings) {
    const r = open(r0)
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length]
      const e = sub(b, a), den = cross(d, e)
      if (Math.abs(den) < 1e-12) continue
      const w = sub(a, o)
      const t = cross(w, e) / den, u = cross(w, d) / den
      if (t > eps && u >= -1e-9 && u <= 1 + 1e-9 && t < best) best = t
    }
  }
  return best
}

/** Schnitt zweier konvexer Polygone (Sutherland–Hodgman), Fläche */
export function convexIntersectionArea(a: Ring, b: Ring): number {
  let out = open(a)
  const clip = open(b)
  const ccw = area(clip) > 0
  for (let i = 0; i < clip.length && out.length; i++) {
    const c1 = clip[i], c2 = clip[(i + 1) % clip.length]
    const inp = out
    out = []
    const isIn = (p: P) => (ccw ? 1 : -1) * cross(sub(c2, c1), sub(p, c1)) >= -1e-9
    for (let j = 0; j < inp.length; j++) {
      const p = inp[j], q = inp[(j + 1) % inp.length]
      const pi = isIn(p), qi = isIn(q)
      if (pi) out.push(p)
      if (pi !== qi) {
        const d = sub(q, p), e = sub(c2, c1)
        const t = cross(sub(c1, p), e) / cross(d, e)
        out.push(add(p, mul(d, t)))
      }
    }
  }
  return out.length >= 3 ? Math.abs(area(out)) : 0
}

/** Liegt Polygon a vollständig in Ring r? (Ecken innen, keine Kantenkreuzung) */
export function polygonInside(a: Ring, r: Ring, tol = 0.01): boolean {
  const q = open(a)
  if (!q.every(p => inside(p, r) || distToRing(p, r) < tol)) return false
  const rr = open(r)
  for (let i = 0; i < q.length; i++) for (let j = 0; j < rr.length; j++)
    if (segCross(q[i], q[(i + 1) % q.length], rr[j], rr[(j + 1) % rr.length])) return false
  return true
}

export function polygonsIntersect(a: Ring, b: Ring): boolean {
  const qa = open(a), qb = open(b)
  if (qa.some(p => inside(p, qb)) || qb.some(p => inside(p, qa))) return true
  for (let i = 0; i < qa.length; i++) for (let j = 0; j < qb.length; j++)
    if (segCross(qa[i], qa[(i + 1) % qa.length], qb[j], qb[(j + 1) % qb.length])) return true
  return false
}

/** echte Kreuzung (nicht nur Berührung) */
export function segCross(a: P, b: P, c: P, d: P): boolean {
  const d1 = cross(sub(b, a), sub(c, a)), d2 = cross(sub(b, a), sub(d, a))
  const d3 = cross(sub(d, c), sub(a, c)), d4 = cross(sub(d, c), sub(b, c))
  const e = 1e-9
  return ((d1 > e && d2 < -e) || (d1 < -e && d2 > e)) && ((d3 > e && d4 < -e) || (d3 < -e && d4 > e))
}

export function distToSeg(p: P, a: P, b: P): number {
  const ab = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1)))
  return len(sub(p, add(a, mul(ab, t))))
}
export function distToRing(p: P, r: Ring): number {
  const q = open(r)
  let m = Infinity
  for (let i = 0; i < q.length; i++) m = Math.min(m, distToSeg(p, q[i], q[(i + 1) % q.length]))
  return m
}
