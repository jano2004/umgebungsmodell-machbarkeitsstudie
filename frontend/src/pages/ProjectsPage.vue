<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useProjectStore } from '../stores/project'
import { ApiError } from '../api/client'
import { datum, LAND, m2 } from '../format'

const store = useProjectStore()
const router = useRouter()

const form = reactive({
  modus: 'adresse' as 'adresse' | 'koordinate',
  strasse: '', hausnummer: '', ort: '',
  e: '', n: '',
  gemarkung: '', flur: '', flurstueck: '',
  bezeichnung: '', bauaufgabe: '',
})
const busy = ref(false)
const err = ref('')

function parseNum(s: string): number | null {
  const v = Number(s.replace(/\./g, '').replace(',', '.'))
  return s.trim() && Number.isFinite(v) ? v : null
}

async function submit() {
  err.value = ''
  const body: Record<string, unknown> = { ...form }
  if (form.modus === 'koordinate') {
    body.e = parseNum(form.e); body.n = parseNum(form.n)
    if (body.e === null || body.n === null) { err.value = 'Bitte Ost- und Nordwert eingeben.'; return }
  } else {
    delete body.e; delete body.n
    if (!form.strasse || !form.ort) { err.value = 'Bitte mindestens Straße und Ort eingeben.'; return }
  }
  busy.value = true
  try {
    await store.create(body)
    Object.assign(form, { strasse: '', hausnummer: '', ort: '', e: '', n: '', gemarkung: '', flur: '', flurstueck: '',
      bezeichnung: '', bauaufgabe: '' })
  } catch (e) {
    err.value = e instanceof ApiError && e.quelle ? `${e.quelle}: ${e.message}` : (e as Error).message
  } finally {
    busy.value = false
  }
}

function open(id: number) {
  store.setActive(id)
  router.push('/umgebungsmodell')
}

async function remove(id: number, name: string) {
  if (window.confirm(`Projekt „${name}“ mit allen Varianten löschen?`)) await store.remove(id)
}
</script>

<template>
  <div class="page">
    <section class="panel list">
      <div class="titlebar">Projekte</div>
      <div class="panel-body">
        <p v-if="store.error" class="error">Projekte konnten nicht geladen werden: {{ store.error }}</p>
        <p v-else-if="!store.loading && !store.projects.length" class="muted">
          Noch keine Projekte. Rechts ein Grundstück aufnehmen.
        </p>
        <table v-else class="grid">
          <thead>
            <tr>
              <th>Bezeichnung</th><th>Bauaufgabe</th><th>Gemarkung</th><th class="num">Flur</th><th class="num">Flurstück</th>
              <th class="num">Fläche</th><th>Land</th><th class="num">Varianten</th><th>Geändert</th><th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in store.projects" :key="p.id" :class="{ active: p.id === store.activeId }" @click="open(p.id)">
              <td>{{ p.bezeichnung }}</td>
              <td>{{ p.bauaufgabe || '–' }}</td>
              <td>{{ p.gemarkung }}</td>
              <td class="num">{{ p.flur }}</td>
              <td class="num">{{ p.flurstueck }}</td>
              <td class="num">{{ m2(p.data.grundstueck.flaeche_amtlich) }}</td>
              <td>{{ LAND[p.bundesland] ?? p.bundesland }}</td>
              <td class="num">{{ p.varianten }}</td>
              <td>{{ datum(p.geaendert) }}</td>
              <td><button class="link" @click.stop="remove(p.id, p.bezeichnung)">Löschen</button></td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel intake">
      <div class="titlebar">Grundstück aufnehmen</div>
      <form class="panel-body form" @submit.prevent="submit">
        <div class="seg">
          <button type="button" :class="{ on: form.modus === 'adresse' }" @click="form.modus = 'adresse'">Adresse</button>
          <button type="button" :class="{ on: form.modus === 'koordinate' }" @click="form.modus = 'koordinate'">Koordinate</button>
        </div>

        <template v-if="form.modus === 'adresse'">
          <div class="row">
            <label class="field grow">Straße<input v-model="form.strasse" placeholder="Im Wiesengrund" /></label>
            <label class="field" style="width: 90px">Hausnummer<input v-model="form.hausnummer" /></label>
          </div>
          <label class="field">Ort<input v-model="form.ort" placeholder="53639 Königswinter" /></label>
        </template>
        <template v-else>
          <div class="row">
            <label class="field grow">Ostwert E (EPSG:25832)<input v-model="form.e" placeholder="377988" /></label>
            <label class="field grow">Nordwert N<input v-model="form.n" placeholder="5618991" /></label>
          </div>
        </template>

        <fieldset>
          <legend>Flurstück, falls bekannt</legend>
          <div class="row">
            <label class="field grow">Gemarkung<input v-model="form.gemarkung" /></label>
            <label class="field" style="width: 70px">Flur<input v-model="form.flur" /></label>
            <label class="field" style="width: 100px">Nummer<input v-model="form.flurstueck" placeholder="444 oder 12/3" /></label>
          </div>
          <p class="muted hint">Ohne Angabe wird das Flurstück am gefundenen Punkt verwendet.</p>
        </fieldset>

        <label class="field">Bezeichnung<input v-model="form.bezeichnung" placeholder="sonst aus der Lage gebildet" /></label>
        <label class="field">Bauaufgabe<input v-model="form.bauaufgabe" placeholder="z. B. Zweifamilienhaus mit Doppelgarage" /></label>

        <p v-if="err" class="error">{{ err }}</p>
        <div class="row">
          <button class="primary" type="submit" :disabled="busy">{{ busy ? 'Suche Flurstück …' : 'Grundstück aufnehmen' }}</button>
          <span class="muted hint">Umgriff 300 × 300 m um das Flurstück</span>
        </div>
      </form>
    </section>
  </div>
</template>

<style scoped>
.page { display: grid; grid-template-columns: 1fr 380px; gap: 16px; padding: 16px; align-items: start; }
.form { display: flex; flex-direction: column; gap: 10px; }
fieldset { border: 1px solid var(--line); padding: 8px 10px 4px; margin: 0; }
legend { font-size: 11px; color: var(--muted); padding: 0 4px; }
.hint { font-size: 11px; margin: 4px 0; align-self: center; }
tr.active td .link { color: #fff; }
</style>
