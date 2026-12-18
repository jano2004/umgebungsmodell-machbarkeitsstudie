<script setup lang="ts">
// Auswertung: Varianten nebeneinander mit Kennwerten, Schnitt und 3D-Bild je
// Variante. Export als CSV und PDF.
import { computed, onActivated, onMounted, ref, watch } from 'vue'
import ProjectHeader from '../components/ProjectHeader.vue'
import StudyView from '../tools/studie/StudyView.vue'
import SectionView from '../tools/studie/SectionView.vue'
import { useProjectStore } from '../stores/project'
import { useUmgebungStore } from '../stores/umgebung'
import { useStudieStore } from '../stores/studie'
import { api, type Variant } from '../api/client'
import { num } from '../format'
import NW from '../rules/config/NW.json'
import RP from '../rules/config/RP.json'
import { type Baurecht, type Body, evaluate, type Result, type RuleConfig } from '../rules/engine'
import { buildSite, defaultBaurecht, terrainSampler } from '../tools/studie/site'

const CONFIGS: Record<string, RuleConfig> = { NW: NW as unknown as RuleConfig, RP: RP as unknown as RuleConfig }
const ps = useProjectStore()
const us = useUmgebungStore()
const st = useStudieStore()
const variants = ref<Variant[]>([])
const busy = ref(''), err = ref('')
const views = new Map<number, InstanceType<typeof StudyView>>()
const sections = new Map<number, InstanceType<typeof SectionView>>()

const project = computed(() => ps.active)
const scene = computed(() => us.scene)
const cfg = computed(() => project.value ? CONFIGS[project.value.bundesland] ?? null : null)
const terrain = computed(() => scene.value ? terrainSampler(scene.value) : null)
const site = computed(() => scene.value && project.value && terrain.value && scene.value.flurstuecke.some(f => f.eigen)
  ? buildSite(scene.value, project.value, terrain.value) : null)

interface Row { v: Variant; bodies: Body[]; baurecht: Baurecht; res: Result; main: string | null }
const rows = computed<Row[]>(() => {
  if (!site.value || !cfg.value) return []
  return variants.value.map(v => {
    const d = v.data as { koerper?: Body[]; baurecht?: Partial<Baurecht> }
    const bodies = d.koerper ?? [], baurecht = { ...defaultBaurecht(), ...(d.baurecht ?? {}) }
    return { v, bodies, baurecht, res: evaluate(bodies, site.value!, baurecht, cfg.value!), main: (bodies.find(b => b.typ === 'haupt') ?? bodies[0])?.id ?? null }
  })
})

function minAbstand(r: Result): number | null {
  const v = r.walls.filter(w => !w.privilegiert && w.vorhanden !== null).map(w => w.vorhanden as number)
  return v.length ? Math.min(...v) : null
}
const KENNWERTE: [string, (r: Row) => string][] = [
  ['Grundfläche gesamt (m²)', r => num(r.res.mass.gf_haupt + r.res.mass.gf_neben, 1)],
  ['Grundfläche Hauptgebäude (m²)', r => num(r.res.mass.gf_haupt, 1)],
  ['Geschossfläche (m²)', r => num(r.res.mass.geschossflaeche, 1)],
  ['Umbauter Raum (m³)', r => num(r.res.mass.bri, 0)],
  ['GRZ', r => num(r.res.mass.grz)],
  ['GRZ mit Nebenanlagen', r => num(r.res.mass.grz_neben)],
  ['GFZ', r => num(r.res.mass.gfz)],
  ['Vollgeschosse', r => String(Math.max(0, ...r.bodies.filter(b => b.typ === 'haupt').map(b => b.geschosse)))],
  ['Wandhöhe max. (m)', r => num(Math.max(0, ...r.res.bodies.map(b => b.wandhoehe)))],
  ['Kleinster Abstand zur Grenze (m)', r => num(minAbstand(r.res))],
  ['Verstöße', r => String(r.res.verstoesse)],
  ['Nicht geprüft', r => String(r.res.ungeprueft)],
]

async function load() {
  if (!ps.activeId) return
  err.value = ''
  await st.flush()
  await us.loadScene(ps.activeId)
  try { variants.value = await api.get<Variant[]>(`/api/projects/${ps.activeId}/variants`) } catch (e) { err.value = (e as Error).message }
}
onMounted(load)
onActivated(load)
watch(() => ps.activeId, load)

function download(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob); a.download = name
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
const fileBase = () => `auswertung-${(project.value?.bezeichnung ?? 'projekt').replace(/[^\wäöüÄÖÜß-]+/g, '_')}`

function csv() {
  const q = (s: string) => /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  const lines = [['Kennwert', ...rows.value.map(r => `Variante ${r.v.name}`)].map(q).join(';')]
  for (const [label, f] of KENNWERTE) lines.push([label, ...rows.value.map(f)].map(q).join(';'))
  lines.push('')
  for (const r of rows.value) for (const f of r.res.findings.filter(x => x.status === 'verstoss')) lines.push([`Verstoß Variante ${r.v.name}`, f.text].map(q).join(';'))
  lines.push(q('Vorprüfung, ersetzt keinen bauordnungsrechtlichen Nachweis.'))
  download(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), fileBase() + '.csv')
}

async function pdf() {
  if (!project.value) return
  busy.value = 'PDF wird erstellt …'; err.value = ''
  try {
    const varianten = []
    for (const r of rows.value) {
      const bild = views.get(r.v.id)?.snapshot() ?? null
      const sec = sections.get(r.v.id)
      const schnitt = sec ? await sec.toPng(2) : null
      varianten.push({ name: r.v.name, bild, schnitt, schnitt_titel: 'Querschnitt durch das Hauptgebäude',
        verstoesse: r.res.findings.filter(f => f.status === 'verstoss').map(f => f.text), nicht_geprueft: r.res.ungeprueft })
    }
    const p = project.value
    const body = {
      titel: `Auswertung ${p.bezeichnung}`,
      untertitel: `Gemarkung ${p.gemarkung}, Flur ${p.flur}, Flurstück ${p.flurstueck} · ${cfg.value?.paragraf ?? ''} · Stand ${new Date().toLocaleDateString('de-DE')}`,
      spalten: ['Kennwert', ...rows.value.map(r => `Variante ${r.v.name}`)],
      zeilen: KENNWERTE.map(([l, f]) => [l, ...rows.value.map(f)]),
      varianten,
      vermerke: (scene.value?.quellen ?? []).map(q => `${q.titel}: ${q.vermerk} (${q.lizenz})`),
      hinweis: 'Vorprüfung, ersetzt keinen bauordnungsrechtlichen Nachweis.',
    }
    const res = await fetch(`/api/projects/${p.id}/auswertung.pdf`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (!res.ok) throw new Error(`PDF-Erstellung fehlgeschlagen (${res.status})`)
    download(await res.blob(), fileBase() + '.pdf')
  } catch (e) { err.value = (e as Error).message } finally { busy.value = '' }
}
const setView = (id: number) => (el: unknown) => { if (el) views.set(id, el as InstanceType<typeof StudyView>); else views.delete(id) }
const setSec = (id: number) => (el: unknown) => { if (el) sections.set(id, el as InstanceType<typeof SectionView>); else sections.delete(id) }
</script>

<template>
  <div class="page">
    <ProjectHeader title="Auswertung" />
    <div v-if="project" class="body">
      <div class="bar">
        <strong>Variantenvergleich</strong>
        <span class="grow" />
        <span class="muted">{{ busy }}</span>
        <button :disabled="!rows.length" @click="csv">CSV exportieren</button>
        <button class="primary" :disabled="!rows.length || !!busy" @click="pdf">PDF exportieren</button>
      </div>
      <p v-if="err" class="error pad">{{ err }}</p>
      <p v-if="!scene" class="notice pad">Noch keine Geodaten. Erst im Umgebungsmodell abrufen.</p>
      <p v-else-if="!site" class="notice pad">Das Grundstück liegt nicht im abgerufenen Bereich des Umgebungsmodells.</p>
      <p v-else-if="!cfg" class="notice pad">Für dieses Bundesland sind keine Prüfregeln hinterlegt: nicht geprüft.</p>

      <template v-if="rows.length">
        <table class="grid cmp">
          <thead><tr><th>Kennwert</th><th v-for="r in rows" :key="r.v.id" class="num">Variante {{ r.v.name }}</th></tr></thead>
          <tbody>
            <tr v-for="[label, f] in KENNWERTE" :key="label">
              <td>{{ label }}</td>
              <td v-for="r in rows" :key="r.v.id" class="num" :class="{ v: label === 'Verstöße' && r.res.verstoesse > 0 }">{{ f(r) }}</td>
            </tr>
          </tbody>
        </table>

        <div class="cards">
          <div v-for="r in rows" :key="r.v.id" class="card">
            <div class="titlebar">Variante {{ r.v.name }}</div>
            <div class="imgs">
              <div class="img3d">
                <StudyView v-if="scene && terrain" :ref="setView(r.v.id)" :scene="scene" :hidden="us.hidden" :terrain="terrain"
                           :bodies="r.bodies" :selected="null" :result="r.res" :baurecht="r.baurecht" :draw-mode="null" :draw-pts="[]" readonly />
              </div>
              <div class="imgsec">
                <SectionView v-if="scene && terrain" :ref="setSec(r.v.id)" :scene="scene" :terrain="terrain" :hidden="us.hidden"
                             :bodies="r.bodies" :selected="r.main" :result="r.res" mode="quer" readonly />
              </div>
            </div>
            <div class="res">
              <strong v-if="!r.res.verstoesse">Kein Verstoß in Variante {{ r.v.name }}</strong>
              <template v-else>
                <strong class="v">{{ r.res.verstoesse }} {{ r.res.verstoesse === 1 ? 'Verstoß' : 'Verstöße' }}</strong>
                <ul><li v-for="(f, i) in r.res.findings.filter(x => x.status === 'verstoss')" :key="i" class="v">{{ f.text }}</li></ul>
              </template>
              <span class="muted">{{ r.res.ungeprueft }} Punkte nicht geprüft</span>
            </div>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.page { height: 100%; display: flex; flex-direction: column; min-height: 0; }
.body { overflow: auto; flex: 1; }
.bar { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-bottom: 1px solid #000; }
.pad { margin: 10px; }
.cmp { width: auto; min-width: 520px; margin: 12px; }
.cmp tbody tr { cursor: default; }
.cmp td.v, .v { color: var(--violation); font-weight: 600; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(760px, 1fr)); gap: 12px; padding: 0 12px 16px; }
.card { border: 1px solid #000; }
.imgs { display: grid; grid-template-columns: 1fr 1fr; height: 300px; }
.img3d { border-right: 1px solid var(--line); min-width: 0; }
.imgsec { min-width: 0; }
.res { padding: 8px 10px; border-top: 1px solid var(--line); display: flex; flex-direction: column; gap: 3px; }
.res ul { margin: 0; padding-left: 16px; font-size: 11px; }
</style>
