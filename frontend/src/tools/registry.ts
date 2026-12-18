// Zentrale Registrierung der Menüeinträge. Ein neues Werkzeug wird ergänzt,
// indem hier ein Eintrag mit Pfad, Titel und Komponente hinzukommt.
import type { Component } from 'vue'

export interface MenuEntry {
  id: string
  title: string
  path: string
  component: () => Promise<Component>
  kind: 'seite' | 'werkzeug'
  needsProject?: boolean
}

export const MENU: MenuEntry[] = [
  { id: 'projekte', title: 'Projekte', path: '/projekte', kind: 'seite', component: () => import('../pages/ProjectsPage.vue') },
  { id: 'umgebung', title: 'Umgebungsmodell', path: '/umgebungsmodell', kind: 'werkzeug', needsProject: true,
    component: () => import('./umgebung/UmgebungTool.vue') },
  { id: 'studie', title: 'Machbarkeitsstudie', path: '/machbarkeitsstudie', kind: 'werkzeug', needsProject: true,
    component: () => import('./studie/StudieTool.vue') },
  { id: 'auswertung', title: 'Auswertung', path: '/auswertung', kind: 'seite', needsProject: true,
    component: () => import('../pages/AuswertungPage.vue') },
  { id: 'einstellungen', title: 'Einstellungen', path: '/einstellungen', kind: 'seite',
    component: () => import('../pages/SettingsPage.vue') },
]
