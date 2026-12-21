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
import { buildSite, defaultBaurecht, mitGrundstueck, streetView, terrainSampler } from '../tools/studie/site'
import { KIND_LABEL, migrateBody } from '../rules/storeys'

const CONFIGS: Record<string, RuleConfig> = { NW: NW as unknown as RuleConfig, RP: RP as unknown as RuleConfig }
const ps = useProjectStore()
const us = useUmgebungStore()
const st = useStudieStore()
const variants = ref<Variant[]>([])
const busy = ref(''), err = ref('')
const views = new Map<number, InstanceType<typeof StudyView>>()
const sections = new Map<number, InstanceType<typeof SectionView>>()
const elevations = new Map<number, InstanceType<typeof SectionView>>()
const RICHTUNG = { N: 'Nord', O: 'Ost', S: 'Süd', W: 'West' } as const
/** Straßenansicht des Hauptgebäudes: Richtung zur nächsten öffentlichen Fläche */
function ansichtMode(r: { bodies: Body[]; main: string | null }) {
  const b = r.bodies.find(x => x.id === r.main)
  return b ? streetView(b, site.value?.publicAreas ?? null) : 'S'
}

const project = computed(() => ps.active)
const scene = computed(() => us.scene)
const cfg = computed(() => project.value ? CONFIGS[project.value.bundesland] ?? null : null)
const terrain = computed(() => scene.value ? terrainSampler(scene.value) : null)
const site = computed(() => scene.value && project.value && terrain.value && scene.value.flurstuecke.some(f => f.eigen)
  ? buildSite(scene.value, project.value, terrain.value, us.hidden) : null)

interface Row { v: Variant; bodies: Body[]; baurecht: Baurecht; res: Result; main: string | null }
const rows = computed<Row[]>(() => {
  if (!site.value || !cfg.value) return []
  return variants.value.map(v => {
    const d = v.data as { koerper?: Body[]; baurecht?: Partial<Baurecht> }
    const bodies = (d.koerper ?? []).map(b => migrateBody(JSON.parse(JSON.stringify(b)))), baurecht = { ...defaultBaurecht(), ...(d.baurecht ?? {}) }
    return { v, bodies, baurecht, res: evaluate(bodies, site.value!, mitGrundstueck(project.value ?? null, baurecht), cfg.value!), main: (bodies.find(b => b.typ === 'haupt') ?? bodies[0])?.id ?? null }
  })
})

function minAbstand(r: Result): number | null {
  const v = r.walls.filter(w => !w.privilegiert && !w.bestand && w.vorhanden !== null).map(w => w.vorhanden as number)
  return v.length ? Math.min(...v) : null
}
function vgText(r: Result): string {
  const h = r.bodies.filter(b => b.geschosse.length)
  if (!h.length) return '–'
  const m = h.reduce((a, b) => (b.vollgeschosse > a.vollgeschosse ? b : a))
  return m.vollgeschosse_offen ? `${m.vollgeschosse} (+${m.vollgeschosse_offen} nicht geprüft)` : String(m.vollgeschosse)
}
const kote = (z: number) => (z === 0 ? '±0,00' : (z > 0 ? '+' : '−') + num(Math.abs(z)))
const VG = (v: boolean | null) => (v === null ? 'nicht geprüft' : v ? 'ja' : 'nein')
interface GRow { body: string; name: string; art: string; ffb: string; hoehe: string; flaeche: string; vg: string }
function geschossRows(r: Row): GRow[] {
  return r.res.bodies.flatMap(m => {
    const b = r.bodies.find(x => x.id === m.id)!
    return [...m.geschosse].reverse().map(g => ({ body: b.name, name: g.name, art: g.art === 'unter' && g.keller !== null ? (g.keller ? 'Kellergeschoss' : 'Untergeschoss (oberirdisch)') : KIND_LABEL[g.art], ffb: `${kote(g.ffb)} (${num(b.nullhoehe + g.ffb)})`,
      hoehe: g.art === 'dach' ? `Dach ${num(g.hoehe)}` : num(g.hoehe), flaeche: num(g.flaeche, 1), vg: VG(g.vollgeschoss) }))
  })
}
/** Luft bis zur maximalen Bebauungshöhe (kleinster Wert aller Körper), negativ = zu hoch */
function hoehenLuft(res: Result): string {
  const l = res.bodies.flatMap(b => [b.gh_max_nhn !== null ? b.gh_max_nhn - b.first : null, b.th_max_nhn !== null ? b.th_max_nhn - b.oberkante_wand : null]).filter((x): x is number => x !== null)
  if (!l.length) {
    const u = res.umgebung; if (!u) return 'nicht eingetragen'
    const v = Math.min(...res.bodies.map(b => u.first - b.first))
    return v >= -0.005 ? `${num(v)} (Umgebung)` : `${num(-v)} über Umgebung`
  }
  const v = Math.min(...l)
  return v >= -0.005 ? num(v) : `${num(-v)} zu hoch`
}
const KENNWERTE: [string, (r: Row) => string][] = [
  ['Grundfläche gesamt (m²)', r => num(r.res.mass.gf_haupt + r.res.mass.gf_neben, 1)],
  ['Grundfläche Hauptgebäude (m²)', r => num(r.res.mass.gf_haupt, 1)],
  ['Geschossfläche (m²)', r => num(r.res.mass.geschossflaeche, 1)],
  ['Grundfläche Bestand, bleibt (m²)', r => num(r.res.mass.bestand_gf, 1)],
  ['Geschossfläche Bestand, geschätzt (m²)', r => num(r.res.mass.bestand_gfl, 1)],
  ['Umbauter Raum (m³)', r => num(r.res.mass.bri, 0)],
  ['GRZ (mit Bestand)', r => num(r.res.mass.grz)],
  ['GRZ mit Nebenanlagen', r => num(r.res.mass.grz_neben)],
  ['davon Kellerunterbauung (m²)', r => num(r.res.mass.unterbauung, 1)],
  ['GFZ (mit Bestand)', r => num(r.res.mass.gfz)],
  ['Vollgeschosse', r => vgText(r.res)],
  ['Geschosse Hauptgebäude', r => r.res.bodies.filter(b => b.geschosse.length).map(b => b.geschosse.map(g => g.name).join(', ')).join(' / ') || '–'],
  ['Wandhöhe max. (m)', r => num(Math.max(0, ...r.res.bodies.map(b => b.wandhoehe)))],
  ['Höchster Punkt (m ü. NHN)', r => r.res.bodies.length ? num(Math.max(...r.res.bodies.map(b => b.first))) : '–'],
  ['Bis zur max. Bebauungshöhe (m)', r => hoehenLuft(r.res)],
  ['Kleinster Abstand zur Grenze (m)', r => num(minAbstand(r.res))],
  ['Verstöße', r => String(r.res.verstoesse)],
  ['Nicht geprüft', r => String(r.res.ungeprueft)],
]

// Auswahl für das PDF: gespeichert werden die abgewählten Felder, neue Felder sind damit automatisch an
const TEILE: [string, string][] = [['bild', '3D-Bild'], ['schnitt', 'Querschnitt'], ['ansicht', 'Straßenansicht'], ['geschosse', 'Geschosstabelle'], ['pruefung', 'Prüfergebnis (Verstöße)']]
const ALLE = [...KENNWERTE.map(([l]) => l), ...TEILE.map(([k]) => 'teil:' + k)]
const aus = ref<string[]>(JSON.parse(localStorage.getItem('umg.pdf.abgewaehlt') ?? '[]'))
watch(aus, a => localStorage.setItem('umg.pdf.abgewaehlt', JSON.stringify(a)), { deep: true })
const an = (k: string) => !aus.value.includes(k)
function umschalten(k: string) { aus.value = an(k) ? [...aus.value, k] : aus.value.filter(x => x !== k) }
const alleAn = computed(() => ALLE.every(an))
function alle(v: boolean) { aus.value = v ? [] : [...ALLE] }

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
  lines.push(['Variante', 'Baukörper', 'Geschoss', 'Art', 'OK FFB (m ü. NHN)', 'Höhe (m)', 'Fläche (m²)', 'Vollgeschoss'].map(q).join(';'))
  for (const r of rows.value) for (const g of geschossRows(r)) lines.push([r.v.name, g.body, g.name, g.art, g.ffb, g.hoehe, g.flaeche, g.vg].map(q).join(';'))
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
      // nur ausgewählte Teile mitschicken, das PDF lässt fehlende weg
      const v: Record<string, unknown> = { name: r.v.name }
      if (an('teil:bild')) v.bild = views.get(r.v.id)?.snapshot() ?? null
      const sec = sections.get(r.v.id)
      if (an('teil:schnitt')) Object.assign(v, { schnitt: sec ? await sec.toPng(2) : null, schnitt_titel: 'Querschnitt durch das Hauptgebäude, mit Bebauung dahinter' })
      const ele = elevations.get(r.v.id)
      if (an('teil:ansicht') && ele) Object.assign(v, { ansicht: await ele.toPng(2), ansicht_titel: `Straßenansicht ${RICHTUNG[ansichtMode(r)]} mit Nachbarbebauung (Tiefe 30 m)` })
      if (an('teil:geschosse')) v.geschosse = geschossRows(r).map(g => `${g.body}, ${g.name} (${g.art}): OK FFB ${g.ffb} · Höhe ${g.hoehe} m · ${g.flaeche} m² · Vollgeschoss ${g.vg}`)
      if (an('teil:pruefung')) Object.assign(v, { verstoesse: r.res.findings.filter(f => f.status === 'verstoss').map(f => f.text), nicht_geprueft: r.res.ungeprueft })
      varianten.push(v)
    }
    const p = project.value
    const body = {
      titel: `Auswertung ${p.bezeichnung}`,
      untertitel: `Gemarkung ${p.gemarkung}, Flur ${p.flur}, Flurstück ${p.flurstueck} · ${cfg.value?.paragraf ?? ''} · Stand ${new Date().toLocaleDateString('de-DE')}`,
      spalten: ['Kennwert', ...rows.value.map(r => `Variante ${r.v.name}`)],
      zeilen: KENNWERTE.filter(([l]) => an(l)).map(([l, f]) => [l, ...rows.value.map(f)]),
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
const setEle = (id: number) => (el: unknown) => { if (el) elevations.set(id, el as InstanceType<typeof SectionView>); else elevations.delete(id) }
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
      <div v-if="rows.length" class="auswahl">
        <strong>Im PDF:</strong>
        <button @click="alle(!alleAn)">{{ alleAn ? 'Alle abwählen' : 'Alle auswählen' }}</button>
        <label v-for="[k, t] in TEILE" :key="k" class="check"><input type="checkbox" :checked="an('teil:' + k)" @change="umschalten('teil:' + k)" /> {{ t }}</label>
        <span class="muted">Kennwerte einzeln in der Tabelle an- oder abwählen. Die Auswahl bleibt gespeichert.</span>
      </div>
      <p v-if="err" class="error pad">{{ err }}</p>
      <p v-if="!scene" class="notice pad">Noch keine Geodaten. Erst im Umgebungsmodell abrufen.</p>
      <p v-else-if="!site" class="notice pad">Das Grundstück liegt nicht im abgerufenen Bereich des Umgebungsmodells.</p>
      <p v-else-if="!cfg" class="notice pad">Für dieses Bundesland sind keine Prüfregeln hinterlegt: nicht geprüft.</p>

      <template v-if="rows.length">
        <table class="grid cmp">
          <thead><tr><th class="cb"><input type="checkbox" title="Alle Kennwerte an- oder abwählen" :checked="KENNWERTE.every(([l]) => an(l))"
            @change="aus = KENNWERTE.every(([l]) => an(l)) ? [...new Set([...aus, ...KENNWERTE.map(([l]) => l)])] : aus.filter(x => !KENNWERTE.some(([l]) => l === x))" /></th><th>Kennwert</th><th v-for="r in rows" :key="r.v.id" class="num">Variante {{ r.v.name }}</th></tr></thead>
          <tbody>
            <tr v-for="[label, f] in KENNWERTE" :key="label" :class="{ aus: !an(label) }">
              <td class="cb"><input type="checkbox" :checked="an(label)" :title="an(label) ? 'Im PDF' : 'Nicht im PDF'" @change="umschalten(label)" /></td>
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
                             :bodies="r.bodies" :selected="r.main" :result="r.res" mode="quer" art="schnitt" :tiefe="30" readonly />
              </div>
            </div>
            <div class="imgele">
              <SectionView v-if="scene && terrain" :ref="setEle(r.v.id)" :scene="scene" :terrain="terrain" :hidden="us.hidden"
                           :bodies="r.bodies" :selected="r.main" :result="r.res" :mode="ansichtMode(r)" art="ansicht" :tiefe="30" readonly />
            </div>
            <table v-if="geschossRows(r).length" class="grid gs">
              <thead><tr><th>Baukörper</th><th>Geschoss</th><th>Art</th><th class="num">OK FFB</th><th class="num">Höhe</th><th class="num">Fläche m²</th><th>Vollgeschoss</th></tr></thead>
              <tbody>
                <tr v-for="(g, i) in geschossRows(r)" :key="i"><td>{{ g.body }}</td><td>{{ g.name }}</td><td>{{ g.art }}</td>
                  <td class="num">{{ g.ffb }}</td><td class="num">{{ g.hoehe }}</td><td class="num">{{ g.flaeche }}</td><td>{{ g.vg }}</td></tr>
              </tbody>
            </table>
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
.cmp .cb { width: 22px; text-align: center; padding: 0 4px; }
.cmp tr.aus td:not(.cb) { color: #aaa; text-decoration: line-through; }
.auswahl { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 6px 12px; border-bottom: 1px solid var(--line); font-size: 12px; }
.auswahl button { padding: 2px 8px; }
.check { display: flex; align-items: center; gap: 4px; }
.cmp td.v, .v { color: var(--violation); font-weight: 600; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(760px, 1fr)); gap: 12px; padding: 0 12px 16px; }
.card { border: 1px solid #000; }
.imgs { display: grid; grid-template-columns: 1fr 1fr; height: 300px; }
.img3d { border-right: 1px solid var(--line); min-width: 0; }
.imgsec { min-width: 0; }
.imgele { height: 260px; border-top: 1px solid var(--line); }
.gs { width: 100%; border-top: 1px solid var(--line); font-size: 11px; }
.gs tbody tr { cursor: default; }
.res { padding: 8px 10px; border-top: 1px solid var(--line); display: flex; flex-direction: column; gap: 3px; }
.res ul { margin: 0; padding-left: 16px; font-size: 11px; }
</style>
