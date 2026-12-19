import type { Hoehenbegrenzung } from '../rules/engine'
// Dünne Hülle um fetch. Fehler des Backends kommen als { detail, quelle }.
export class ApiError extends Error {
  constructor(message: string, public quelle?: string, public status?: number) { super(message) }
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) {
    const d = (data as { detail?: unknown; quelle?: string })
    const msg = typeof d.detail === 'string' ? d.detail : `Fehler ${r.status}`
    throw new ApiError(msg, d.quelle, r.status)
  }
  return data as T
}

export const api = {
  get: <T>(u: string) => req<T>('GET', u),
  post: <T>(u: string, b: unknown = {}) => req<T>('POST', u, b),
  put: <T>(u: string, b: unknown) => req<T>('PUT', u, b),
  patch: <T>(u: string, b: unknown) => req<T>('PATCH', u, b),
  del: <T>(u: string) => req<T>('DELETE', u),
}

export interface Project {
  id: number
  bezeichnung: string
  bauaufgabe: string
  adresse: string
  bundesland: string
  gemarkung: string
  flur: string
  flurstueck: string
  varianten: number
  erstellt: string
  geaendert: string
  data: {
    punkt: [number, number]
    umgriff: [number, number, number, number]
    nullpunkt: { E: number; N: number; H: number | null }
    grundstueck: { id: string; lage: string; flaeche_amtlich: number | null; flaeche_geometrie: number }
    hoehen?: Hoehenbegrenzung      // maximale Bebauungshöhe des Grundstücks
  }
}

export interface Variant { id: number; project_id: number; name: string; data: Record<string, unknown>; geaendert: string }
