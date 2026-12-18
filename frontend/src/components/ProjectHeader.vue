<script setup lang="ts">
// Kopfzeile eines Werkzeugs: aktives Projekt oder Hinweis, eines zu wählen.
import { useProjectStore } from '../stores/project'
import { LAND, m2 } from '../format'
defineProps<{ title: string }>()
const store = useProjectStore()
</script>

<template>
  <div class="ph">
    <div class="titlebar">{{ title }}</div>
    <div v-if="store.active" class="info">
      <strong>{{ store.active.bezeichnung }}</strong>
      <span>Gemarkung {{ store.active.gemarkung }}, Flur {{ store.active.flur }}, Flurstück {{ store.active.flurstueck }}</span>
      <span>{{ m2(store.active.data.grundstueck.flaeche_amtlich) }}</span>
      <span>{{ LAND[store.active.bundesland] }}</span>
      <span v-if="store.active.bauaufgabe" class="muted">{{ store.active.bauaufgabe }}</span>
    </div>
    <div v-else class="info">
      <span>Kein Projekt gewählt. Oben ein Projekt auswählen oder unter <RouterLink to="/projekte">Projekte</RouterLink> ein Grundstück aufnehmen.</span>
    </div>
  </div>
</template>

<style scoped>
.info { display: flex; gap: 18px; padding: 8px 10px; border-bottom: 1px solid #000; align-items: baseline; }
</style>
