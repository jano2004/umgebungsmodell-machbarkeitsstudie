<script setup lang="ts">
import { onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { MENU } from './tools/registry'
import { useProjectStore } from './stores/project'

const store = useProjectStore()
const route = useRoute()
onMounted(() => store.load())

function onSelect(e: Event) {
  const v = (e.target as HTMLSelectElement).value
  store.setActive(v ? Number(v) : null)
}
</script>

<template>
  <div class="shell">
    <header class="menubar">
      <div class="brand">umgebungsmodell-machbarkeitsstudie</div>
      <label class="projsel">
        <span>Projekt</span>
        <select :value="store.activeId ?? ''" @change="onSelect">
          <option value="">– kein Projekt –</option>
          <option v-for="p in store.projects" :key="p.id" :value="p.id">{{ p.bezeichnung }}</option>
        </select>
      </label>
      <nav>
        <RouterLink v-for="e in MENU" :key="e.id" :to="e.path"
                    :class="['entry', { active: route.path.startsWith(e.path) }]">{{ e.title }}</RouterLink>
      </nav>
    </header>
    <main class="content">
      <RouterView v-slot="{ Component }">
        <KeepAlive><component :is="Component" /></KeepAlive>
      </RouterView>
    </main>
    <footer class="statusbar">
      <span>Vorprüfung, ersetzt keinen bauordnungsrechtlichen Nachweis.</span>
      <span class="muted">Lokal auf diesem Rechner · Geodaten: amtliche Dienste der Länder</span>
    </footer>
  </div>
</template>

<style scoped>
.shell { display: grid; grid-template-rows: var(--bar-h) 1fr 22px; height: 100%; }
.menubar { position: sticky; top: 0; z-index: 10; display: flex; align-items: stretch; background: #000; color: #fff; }
.brand { display: flex; align-items: center; padding: 0 14px; font-weight: 600; letter-spacing: .02em; border-right: 1px solid #333; }
.projsel { display: flex; align-items: center; gap: 6px; padding: 0 12px; border-right: 1px solid #333; font-size: 11px; color: #bbb; }
.projsel select { background: #000; color: #fff; border: 1px solid #555; min-width: 240px; padding: 3px 4px; }
nav { display: flex; }
.entry { display: flex; align-items: center; padding: 0 16px; text-decoration: none; color: #ccc; border-right: 1px solid #333; }
.entry:hover { color: #fff; }
.entry.active { background: #fff; color: #000; font-weight: 600; }
.content { overflow: auto; min-height: 0; }
.statusbar { display: flex; justify-content: space-between; align-items: center; padding: 0 10px; border-top: 1px solid #000;
  font-size: 11px; }
</style>
