import { defineStore } from 'pinia'
import { api, ApiError, type Variant } from '../api/client'
import type { Baurecht, Body } from '../rules/engine'
import { defaultBaurecht } from '../tools/studie/site'
import { migrateBody } from '../rules/storeys'

// Varianten der Machbarkeitsstudie mit Rückgängig/Wiederholen und
// automatischem Speichern. Die Variantendaten liegen in der SQLite-Datenbank.
export interface StudyData { koerper: Body[]; baurecht: Baurecht }
export type SaveState = 'gespeichert' | 'ungespeichert' | 'speichert' | 'fehler'

const KEY = (pid: number) => `umg.variante.${pid}`
const MAX_HISTORY = 100
let timer: ReturnType<typeof setTimeout> | null = null

function normalize(d: Record<string, unknown> | undefined): StudyData {
  // alte Varianten (nur Geschosszahl) werden hier in eine Geschossliste umgewandelt
  const k = ((d?.koerper as Body[] | undefined) ?? []).map(b => migrateBody(JSON.parse(JSON.stringify(b))))
  return { koerper: k, baurecht: { ...defaultBaurecht(), ...((d?.baurecht as Partial<Baurecht>) ?? {}) } }
}

export const useStudieStore = defineStore('studie', {
  state: () => ({
    pid: null as number | null,
    variants: [] as Variant[],
    activeId: null as number | null,
    data: { koerper: [], baurecht: defaultBaurecht() } as StudyData,
    initialized: false,           // Variante enthielt schon Daten
    selected: null as string | null,
    undoStack: [] as string[],
    redoStack: [] as string[],
    dragSnapshot: null as string | null,
    saveState: 'gespeichert' as SaveState,
    error: '',
  }),
  getters: {
    active: (s): Variant | null => s.variants.find(v => v.id === s.activeId) ?? null,
    selectedBody: (s): Body | null => s.data.koerper.find(b => b.id === s.selected) ?? null,
    canUndo: (s) => s.undoStack.length > 0,
    canRedo: (s) => s.redoStack.length > 0,
  },
  actions: {
    async load(pid: number) {
      await this.flush()
      this.error = ''
      this.variants = await api.get<Variant[]>(`/api/projects/${pid}/variants`)
      if (this.pid !== pid) { this.pid = pid; this.activeId = null }
      const remembered = Number(localStorage.getItem(KEY(pid)))
      const id = [this.activeId, remembered].find(x => x && this.variants.some(v => v.id === x)) ?? this.variants[0]?.id ?? null
      this.select(id)
    },
    select(id: number | null) {
      this.activeId = id
      const v = this.active
      this.data = normalize(v?.data)
      this.initialized = !!v && Array.isArray((v.data as { koerper?: unknown }).koerper)
      this.selected = this.data.koerper[0]?.id ?? null
      this.undoStack = []; this.redoStack = []
      this.saveState = 'gespeichert'
      if (this.pid && id) localStorage.setItem(KEY(this.pid), String(id))
    },
    async switchTo(id: number) { await this.flush(); this.select(id) },
    snapshot() { return JSON.stringify(this.data) },
    /** Änderung mit Rückgängig-Schritt */
    change(fn: (d: StudyData) => void) {
      this.undoStack.push(this.snapshot())
      if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift()
      this.redoStack = []
      fn(this.data)
      this.initialized = true
      this.schedule()
    },
    /** Ziehen: Live-Änderungen ohne einzelne Rückgängig-Schritte */
    beginDrag() { this.dragSnapshot = this.snapshot() },
    endDrag() {
      if (this.dragSnapshot && this.dragSnapshot !== this.snapshot()) {
        this.undoStack.push(this.dragSnapshot); this.redoStack = []
        this.schedule()
      }
      this.dragSnapshot = null
    },
    undo() {
      const s = this.undoStack.pop(); if (!s) return
      this.redoStack.push(this.snapshot()); this.data = JSON.parse(s); this.fixSelection(); this.schedule()
    },
    redo() {
      const s = this.redoStack.pop(); if (!s) return
      this.undoStack.push(this.snapshot()); this.data = JSON.parse(s); this.fixSelection(); this.schedule()
    },
    fixSelection() { if (!this.data.koerper.some(b => b.id === this.selected)) this.selected = this.data.koerper[0]?.id ?? null },
    schedule() {
      this.saveState = 'ungespeichert'
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => this.save(), 700)
    },
    async save() {
      if (timer) { clearTimeout(timer); timer = null }
      if (!this.pid || !this.activeId) return
      this.saveState = 'speichert'
      const pid = this.pid, vid = this.activeId, body = JSON.parse(this.snapshot())
      try {
        const v = await api.put<Variant>(`/api/projects/${pid}/variants/${vid}`, body)
        const i = this.variants.findIndex(x => x.id === v.id)
        if (i >= 0) this.variants[i] = v
        if (this.activeId === vid) this.saveState = this.saveState === 'speichert' ? 'gespeichert' : this.saveState
      } catch (e) {
        this.saveState = 'fehler'
        this.error = e instanceof ApiError ? e.message : String(e)
      }
    },
    async flush() { if (timer) await this.save() },
    async addVariant() {
      if (!this.pid) return
      await this.flush()
      const v = await api.post<Variant>(`/api/projects/${this.pid}/variants`, { kopie_von: this.activeId })
      this.variants.push(v)
      this.select(v.id)
    },
    async removeVariant() {
      if (!this.pid || !this.activeId || this.variants.length < 2) return
      if (timer) { clearTimeout(timer); timer = null }
      await api.del(`/api/projects/${this.pid}/variants/${this.activeId}`)
      this.variants = this.variants.filter(v => v.id !== this.activeId)
      this.select(this.variants[0]?.id ?? null)
    },
  },
})
