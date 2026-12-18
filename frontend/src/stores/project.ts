import { defineStore } from 'pinia'
import { api, type Project } from '../api/client'

// Aktives Projekt und Projektliste. Bleibt beim Wechsel zwischen den
// Werkzeugen erhalten; das aktive Projekt wird im Browser gemerkt.
const KEY = 'umg.aktivesProjekt'

export const useProjectStore = defineStore('project', {
  state: () => ({
    projects: [] as Project[],
    activeId: Number(localStorage.getItem(KEY)) || null as number | null,
    loading: false,
    error: '' as string,
  }),
  getters: {
    active: (s): Project | null => s.projects.find(p => p.id === s.activeId) ?? null,
  },
  actions: {
    async load() {
      this.loading = true
      try {
        this.projects = await api.get<Project[]>('/api/projects')
        this.error = ''
        if (this.activeId && !this.projects.some(p => p.id === this.activeId)) this.setActive(null)
      } catch (e) {
        this.error = (e as Error).message
      } finally {
        this.loading = false
      }
    },
    setActive(id: number | null) {
      this.activeId = id
      if (id) localStorage.setItem(KEY, String(id)); else localStorage.removeItem(KEY)
    },
    async create(body: Record<string, unknown>) {
      const p = await api.post<Project>('/api/projects', body)
      await this.load()
      this.setActive(p.id)
      return p
    },
    async remove(id: number) {
      await api.del(`/api/projects/${id}`)
      if (this.activeId === id) this.setActive(null)
      await this.load()
    },
  },
})
