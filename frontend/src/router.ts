import { createRouter, createWebHistory } from 'vue-router'
import { MENU } from './tools/registry'

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/projekte' },
    ...MENU.map(e => ({ path: e.path, name: e.id, component: e.component, meta: { needsProject: e.needsProject } })),
    { path: '/:pathMatch(.*)*', redirect: '/projekte' },
  ],
})
