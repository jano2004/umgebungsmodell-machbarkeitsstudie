import { defineStore } from 'pinia'
import { api, ApiError } from '../api/client'
import { useProjectStore } from './project'

export interface SceneBuilding {
  id: string; alkis: string | null; adresse: string; funktion: string; dachform: string | null
  pruefen: boolean; dachquelle: string; hoehe_gelaende: number; traufe: number; first: number
  hoehe_ueber_gelaende: number; mitte: [number, number]; dach: string; wand: string
  umring: [number, number][] | null
}
export interface Scene {
  bbox: [number, number, number, number]
  nullpunkt: { E: number; N: number; H: number }
  statistik: {
    ausschnitt: [number, number]; flurstuecke: number; gebaeudeumringe: number; gebaeude_3d: number
    dachhoehe_pruefen: number; gelaende_min: number; gelaende_max: number; rasterweite: number; rasterweite_3d: number
  }
  gelaende: { cols: number; rows: number; cell: number; x0: number; y0: number; heights: string }
  gebaeude: SceneBuilding[]
  flurstuecke: { id: string; nummer: string; flur: string; gemarkung: string; eigen: boolean; linie: number[]; ring: [number, number][][]; label: [number, number] }[]
  nutzung: { art: string; bez: string; oeffentlich: boolean; ring: [number, number][][] }[] | null
  hoehenlinien: { hoehe: number; haupt: boolean; linien: number[][] }[]
  fehler: Record<string, string>
  quellen: { titel: string; anbieter: string; lizenz: string; vermerk: string }[]
  erstellt: string
}

export type Status = 'wartet' | 'laeuft' | 'fertig' | 'fehler'
export const QUELLEN: [string, string][] = [
  ['flurstuecke', 'Flurstücke (ALKIS)'],
  ['gebaeude', 'Gebäudeumringe (ALKIS)'],
  ['nutzung', 'Nutzung (ALKIS)'],
  ['lod2', '3D-Gebäude (LoD2)'],
  ['gelaende', 'Gelände (DGM1)'],
]

// Zustand des Umgebungsmodells je Projekt. Bleibt beim Werkzeugwechsel erhalten.
export const useUmgebungStore = defineStore('umgebung', {
  state: () => ({
    sceneByProject: {} as Record<number, Scene | null>,
    progress: {} as Record<string, { status: Status; text: string }>,
    busy: false,
    error: '',
    layers: { gelaende: true, gebaeude: true, flurstuecke: true, hoehenlinien: true },
    luftbild: false,
  }),
  getters: {
    scene(): Scene | null {
      const p = useProjectStore()
      return p.activeId ? this.sceneByProject[p.activeId] ?? null : null
    },
    hidden(): string[] {
      const p = useProjectStore().active
      return (p?.data as { ausgeblendet?: string[] } | undefined)?.ausgeblendet ?? []
    },
  },
  actions: {
    async loadScene(pid: number) {
      if (pid in this.sceneByProject) return
      try { this.sceneByProject[pid] = await api.get<Scene | null>(`/api/projects/${pid}/scene`) }
      catch { this.sceneByProject[pid] = null }
    },
    async fetchAll(pid: number) {
      this.busy = true; this.error = ''
      for (const [k] of QUELLEN) this.progress[k] = { status: 'wartet', text: '' }
      // Quellen parallel abrufen, Fortschritt je Quelle anzeigen
      await Promise.all(QUELLEN.map(async ([k]) => {
        this.progress[k] = { status: 'laeuft', text: '' }
        try {
          const r = await api.post<{ anzahl: number; dauer_s: number; hinweis?: string }>(`/api/projects/${pid}/geodata/${k}`)
          this.progress[k] = { status: 'fertig', text: `${r.anzahl.toLocaleString('de-DE')} · ${r.dauer_s.toLocaleString('de-DE')} s${r.hinweis ? ' · ' + r.hinweis : ''}` }
        } catch (e) {
          this.progress[k] = { status: 'fehler', text: e instanceof ApiError ? e.message : String(e) }
        }
      }))
      try {
        this.sceneByProject[pid] = await api.post<Scene>(`/api/projects/${pid}/scene`)
        await useProjectStore().load()   // Nullpunkt H wurde gesetzt
      } catch (e) {
        this.error = e instanceof ApiError ? e.message : String(e)
      } finally {
        this.busy = false
      }
    },
    async setHidden(ids: string[]) {
      const ps = useProjectStore()
      if (!ps.activeId) return
      const p = await api.put<{ id: number }>(`/api/projects/${ps.activeId}/ausgeblendet`, { ids })
      const i = ps.projects.findIndex(x => x.id === p.id)
      if (i >= 0) ps.projects[i] = p as never
    },
    toggleHidden(id: string) {
      const h = new Set(this.hidden)
      if (h.has(id)) h.delete(id); else h.add(id)
      return this.setHidden([...h])
    },
  },
})
