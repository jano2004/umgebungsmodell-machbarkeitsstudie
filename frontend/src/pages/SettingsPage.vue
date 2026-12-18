<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { api } from '../api/client'
import { num } from '../format'
import NW from '../rules/config/NW.json'
import RP from '../rules/config/RP.json'

const REGELN = [NW, RP]

interface Quelle { key: string; title: string; provider: string; url: string; license: string; attribution: string }
interface Settings {
  werte: Record<string, number>
  cache: { pfad: string; dateien: number; groesse_mb: number }
  laender: { code: string; name: string; quellen: Quelle[] }[]
}

const s = ref<Settings | null>(null)
const werte = reactive<Record<string, string>>({})
const msg = ref('')
const err = ref('')

const FELDER: [string, string, string][] = [
  ['geschosshoehe_eg', 'Geschosshöhe EG (Rohbau)', 'm'],
  ['geschosshoehe_og', 'Geschosshöhe OG (Rohbau)', 'm'],
  ['lichte_hoehe_eg', 'Lichte Höhe EG', 'm'],
  ['lichte_hoehe_og', 'Lichte Höhe OG', 'm'],
  ['umgriff_m', 'Umgriff bei „Grundstück aufnehmen“', 'm'],
]

async function load() {
  try {
    s.value = await api.get<Settings>('/api/settings')
    for (const [k] of FELDER) werte[k] = num(s.value.werte[k], k === 'umgriff_m' ? 0 : 2)
  } catch (e) { err.value = (e as Error).message }
}

async function save() {
  const out: Record<string, number> = {}
  for (const [k, label] of FELDER) {
    const v = Number(werte[k].replace(/\./g, '').replace(',', '.'))
    if (!Number.isFinite(v) || v <= 0) { err.value = `${label}: ungültiger Wert`; return }
    out[k] = v
  }
  if (out.umgriff_m > 600) { err.value = 'Der Umgriff darf höchstens 600 m betragen.'; return }
  err.value = ''
  await api.put('/api/settings', out)
  msg.value = 'Gespeichert.'
  setTimeout(() => (msg.value = ''), 2000)
  await load()
}

async function clearCache() {
  const r = await api.del<{ geloescht: number }>('/api/cache')
  msg.value = `${r.geloescht} Dateien aus dem Cache gelöscht.`
  await load()
}

onMounted(load)
</script>

<template>
  <div class="page">
    <section class="panel">
      <div class="titlebar">Standard-Geschosshöhen</div>
      <form class="panel-body form" @submit.prevent="save">
        <label v-for="[k, label, unit] in FELDER" :key="k" class="field">
          {{ label }}
          <span class="row"><input v-model="werte[k]" class="grow" /><span class="unit">{{ unit }}</span></span>
        </label>
        <div class="row"><button class="primary" type="submit">Speichern</button><span class="muted">{{ msg }}</span></div>
        <p v-if="err" class="error">{{ err }}</p>
      </form>
    </section>

    <section class="panel">
      <div class="titlebar">Bundesland-Regeln</div>
      <div class="panel-body">
        <table class="grid static">
          <thead><tr><th>Land</th><th>Grundlage</th><th>Fassung</th><th class="num">Mindesttiefe</th><th class="num">Regel</th><th>Abgeglichen</th></tr></thead>
          <tbody>
            <tr v-for="c in REGELN" :key="c.land">
              <td>{{ c.name }}</td><td>{{ c.paragraf }}</td><td>{{ c.stand }}</td>
              <td class="num">{{ num(c.mindesttiefe) }} m</td><td class="num">{{ num(c.faktor.regel.f) }} H</td>
              <td :class="{ warn: !c.abgeglichen }">{{ c.abgeglichen ? 'ja' : 'nein, Ergebnisse gelten als nicht geprüft' }}</td>
            </tr>
          </tbody>
        </table>
        <p class="muted small">Die Regeln liegen als Dateien im Programmordner unter <code>frontend/src/rules/config/</code> (NW.json, RP.json).
          Nach einer Änderung baut <code>start.py</code> die Oberfläche beim nächsten Start neu.</p>
        <h2 class="sub">Geodaten je Land</h2>
        <table v-if="s" class="grid static">
          <thead><tr><th>Land</th><th>Datensatz</th><th>Anbieter</th><th>Lizenz</th></tr></thead>
          <tbody>
            <template v-for="l in s.laender" :key="l.code">
              <tr v-for="q in l.quellen" :key="l.code + q.key">
                <td>{{ l.name }}</td><td>{{ q.title }}</td><td>{{ q.provider }}</td><td>{{ q.license.split(',')[0] }}</td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="titlebar">Cache</div>
      <div class="panel-body" v-if="s">
        <p>{{ s.cache.dateien }} Dateien, {{ num(s.cache.groesse_mb, 1) }} MB</p>
        <p class="muted path">{{ s.cache.pfad }}</p>
        <button @click="clearCache">Cache leeren</button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.page { display: grid; grid-template-columns: 340px 1fr 300px; gap: 16px; padding: 16px; align-items: start; }
.form { display: flex; flex-direction: column; gap: 10px; }
.unit { align-self: center; width: 16px; }
.path { word-break: break-all; font-size: 11px; }
table.static tbody tr { cursor: default; }
.warn { color: var(--check); }
.small { font-size: 11px; margin: 8px 0 14px; }
.sub { margin-bottom: 6px; }
</style>
