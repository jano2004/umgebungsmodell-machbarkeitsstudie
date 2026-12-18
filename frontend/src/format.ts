// Deutsches Zahlenformat: Komma als Dezimaltrenner, Punkt als Tausendertrenner.
export function num(x: number | null | undefined, digits = 2): string {
  if (x === null || x === undefined || Number.isNaN(x)) return '–'
  return x.toLocaleString('de-DE', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}
export const m = (x: number | null | undefined, d = 2) => `${num(x, d)} m`
export const m2 = (x: number | null | undefined, d = 0) => `${num(x, d)} m²`
export const nhn = (x: number | null | undefined, d = 2) => `${num(x, d)} m ü. NHN`
export function datum(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleDateString('de-DE') + ', ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })
}
export const LAND: Record<string, string> = { NW: 'Nordrhein-Westfalen', RP: 'Rheinland-Pfalz' }
