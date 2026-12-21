<script setup lang="ts">
import { computed, onActivated, onMounted, ref, watch } from 'vue'
import ProjectHeader from '../../components/ProjectHeader.vue'
import MapView from './MapView.vue'
import UmgebungSchnitt, { type Quelle } from './UmgebungSchnitt.vue'
import SceneView from '../../three/SceneView.vue'
import { useProjectStore } from '../../stores/project'
import { QUELLEN, useUmgebungStore } from '../../stores/umgebung'
import { api, ApiError, type Project } from '../../api/client'
import { m, nhn, num } from '../../format'

const ps = useProjectStore()
const us = useUmgebungStore()
const map = ref<InstanceType<typeof MapView>>()
const view = ref<InstanceType<typeof SceneView>>()

const MAX = 600
const query = ref('')
const searchMsg = ref('')
const drawing = ref(false)
const bboxErr = ref('')
const center = ref<[number, number] | null>(null)

const project = computed(() => ps.active)
const data = computed(() => project.value?.data as (Project['data'] & { bereich?: [number, number, number, number];
  grundstueck: { geometrie: GeoJSON.Geometry } }) | undefined)
const bbox = computed(() => data.value?.bereich ?? data.value?.umgriff ?? null)
const size = computed(() => bbox.value ? [bbox.value[2] - bbox.value[0], bbox.value[3] - bbox.value[1]] : null)
const stale = computed(() => us.scene && bbox.value && us.scene.bbox.some((v, i) => Math.abs(v - bbox.value![i]) > 0.5))
const hiddenBuildings = computed(() => us.scene?.gebaeude.filter(b => us.hidden.includes(b.id)) ?? [])

// ---- Export
const nullpunkt = ref(localStorage.getItem('umg.export.nullpunkt') !== '0')
const exportBusy = ref(''), exportErr = ref('')
const FORMATE: [string, string][] = [['lageplan_dxf', 'Lageplan DXF (2D)'], ['modell_dxf', '3D-Modell DXF'], ['ifc4', 'IFC 4'], ['ifc2x3', 'IFC 2x3'], ['obj', 'OBJ']]
async function exportiere(fmt: string) {
  localStorage.setItem('umg.export.nullpunkt', nullpunkt.value ? '1' : '0')
  exportBusy.value = fmt; exportErr.value = ''
  try {
    const r = await fetch(`/api/projects/${ps.activeId}/export/${fmt}?nullpunkt=${nullpunkt.value}`)
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { detail?: string }).detail ?? `Fehler ${r.status}`)
    const cd = r.headers.get('Content-Disposition') ?? ''
    const a = document.createElement('a')
    a.href = URL.createObjectURL(await r.blob())
    a.download = decodeURIComponent(cd.match(/filename\*=UTF-8''([^;]+)/)?.[1] ?? fmt)
    a.click(); URL.revokeObjectURL(a.href)
  } catch (e) { exportErr.value = e instanceof Error ? e.message : String(e) } finally { exportBusy.value = '' }
}

// ---- Ansicht, Schnitt
type Linie = [[number, number], [number, number]]
const lineDraw = ref(false)
const linieUtm = ref<Linie | null>(null)
const zeichnung = ref<null | 'linie' | 'N' | 'O' | 'S' | 'W'>(null)
const gross = ref(false)
const quelle = computed<Quelle | null>(() => {
  const z = zeichnung.value, sc = us.scene
  if (!z || !sc) return null
  if (z !== 'linie') return { art: 'ansicht', richtung: z }
  const l = linieUtm.value; if (!l) return null
  const { E, N } = sc.nullpunkt
  return { art: 'linie', a: [l[0][0] - E, l[0][1] - N], b: [l[1][0] - E, l[1][1] - N] }
})
function setLinie(l: Linie) {
  linieUtm.value = l; zeichnung.value = 'linie'
  localStorage.setItem(`umg.linie.${ps.activeId}`, JSON.stringify(l))
}
function zeigeSchnitt() {
  if (linieUtm.value) zeichnung.value = 'linie'
  else lineDraw.value = true
}

async function init() {
  const l = localStorage.getItem(`umg.linie.${ps.activeId}`)
  linieUtm.value = l ? JSON.parse(l) : null
  zeichnung.value = null
  if (!ps.activeId) return
  center.value = data.value?.punkt ?? null
  await us.loadScene(ps.activeId)
}
onMounted(init)
onActivated(init)
watch(() => ps.activeId, init)

async function search() {
  searchMsg.value = ''
  if (!query.value.trim()) return
  try {
    const r = await api.get<{ e: number; n: number; label: string }>(`/api/geocode?q=${encodeURIComponent(query.value)}`)
    center.value = [r.e, r.n]
    map.value?.flyTo(r.e, r.n)
    searchMsg.value = r.label
  } catch (e) { searchMsg.value = e instanceof ApiError ? e.message : String(e) }
}

async function setBbox(b: [number, number, number, number]) {
  bboxErr.value = ''
  if (b[2] - b[0] > MAX || b[3] - b[1] > MAX) {
    bboxErr.value = `Höchstens ${MAX} × ${MAX} m. Aufgezogen: ${num(b[2] - b[0], 0)} × ${num(b[3] - b[1], 0)} m.`
    return
  }
  if (b[2] - b[0] < 20 || b[3] - b[1] < 20) { bboxErr.value = 'Der Bereich ist zu klein (mind. 20 × 20 m).'; return }
  let p: Project
  try { p = await api.put<Project>(`/api/projects/${ps.activeId}/bereich`, { bbox: b }) }
  catch (e) { bboxErr.value = e instanceof ApiError ? e.message : String(e); return }
  const i = ps.projects.findIndex(x => x.id === p.id)
  if (i >= 0) ps.projects[i] = p
}
function aroundParcel() {
  const u = data.value?.umgriff
  if (u) { setBbox([...u] as [number, number, number, number]); map.value?.flyTo((u[0] + u[2]) / 2, (u[1] + u[3]) / 2) }
}
function around() {
  const c = map.value?.centerUtm()
  if (c) setBbox([Math.round(c[0] - 150), Math.round(c[1] - 150), Math.round(c[0] + 150), Math.round(c[1] + 150)])
}
</script>

<template>
  <ProjectHeader title="Umgebungsmodell" />
  <div v-if="project" class="layout">
    <aside class="steps">
      <section>
        <h2><span class="nr">1</span>Ort suchen</h2>
        <form class="row" @submit.prevent="search">
          <input v-model="query" class="grow" placeholder="Adresse" />
          <button type="submit">Suchen</button>
        </form>
        <p v-if="searchMsg" class="muted small">{{ searchMsg }}</p>
      </section>

      <section>
        <h2><span class="nr">2</span>Bereich wählen</h2>
        <div class="col">
          <button :class="{ primary: drawing }" @click="drawing = !drawing">
            {{ drawing ? 'Rechteck auf der Karte aufziehen …' : 'Bereich aufziehen' }}</button>
          <button @click="aroundParcel">Bereich um das Grundstück</button>
          <button @click="around">150 m um Kartenmitte</button>
          <label class="check"><input v-model="us.luftbild" type="checkbox" /> Luftbild einblenden</label>
        </div>
        <p v-if="size" class="small">Aktuell {{ num(size[0], 0) }} × {{ num(size[1], 0) }} m
          <span class="muted">(höchstens {{ MAX }} × {{ MAX }} m)</span></p>
        <p v-if="bboxErr" class="error small">{{ bboxErr }}</p>
      </section>

      <section>
        <h2><span class="nr">3</span>Daten laden</h2>
        <button class="primary wide" :disabled="us.busy" @click="us.fetchAll(project.id)">
          {{ us.busy ? 'Rufe Geodaten ab …' : 'Geodaten abrufen' }}</button>
        <p v-if="stale" class="small warn">Der Bereich wurde geändert. Bitte neu abrufen.</p>
        <ul v-if="Object.keys(us.progress).length" class="progress">
          <li v-for="[k, t] in QUELLEN" :key="k" :class="us.progress[k]?.status">
            <span class="dot"></span>{{ t }}
            <span class="muted small">{{ us.progress[k]?.text }}</span>
          </li>
        </ul>
        <p v-if="us.error" class="error small">{{ us.error }}</p>

        <table v-if="us.scene" class="kv">
          <tr><td>Ausschnitt</td><td>{{ num(us.scene.statistik.ausschnitt[0], 0) }} × {{ num(us.scene.statistik.ausschnitt[1], 0) }} m</td></tr>
          <tr><td>Flurstücke</td><td>{{ us.scene.statistik.flurstuecke }}</td></tr>
          <tr><td>Gebäudeumringe</td><td>{{ us.scene.statistik.gebaeudeumringe }}</td></tr>
          <tr><td>3D-Gebäude</td><td>{{ us.scene.statistik.gebaeude_3d }}</td></tr>
          <tr><td>Dachhöhe prüfen</td><td :class="{ warn: us.scene.statistik.dachhoehe_pruefen }">{{ us.scene.statistik.dachhoehe_pruefen }}</td></tr>
          <tr><td>Tiefster Punkt</td><td>{{ nhn(us.scene.statistik.gelaende_min) }}</td></tr>
          <tr><td>Höchster Punkt</td><td>{{ nhn(us.scene.statistik.gelaende_max) }}</td></tr>
          <tr><td>Rasterweite</td><td>{{ m(us.scene.statistik.rasterweite, 1) }}<span v-if="us.scene.statistik.rasterweite_3d !== us.scene.statistik.rasterweite" class="muted"> (3D: {{ m(us.scene.statistik.rasterweite_3d, 1) }})</span></td></tr>
          <tr><td>Projektnullpunkt</td><td>E {{ us.scene.nullpunkt.E }}<br />N {{ us.scene.nullpunkt.N }}<br />H {{ nhn(us.scene.nullpunkt.H, 0) }}</td></tr>
        </table>
        <p v-for="(f, k) in us.scene?.fehler" :key="k" class="error small">{{ f }}</p>
      </section>

      <section v-if="us.scene">
        <h2>Ausgeblendete Gebäude</h2>
        <p v-if="!hiddenBuildings.length" class="muted small">Klick auf ein Gebäude in 3D blendet es aus, z. B. für Abriss.</p>
        <ul v-else class="hidden-list">
          <li v-for="b in hiddenBuildings" :key="b.id">
            <span class="grow">{{ b.adresse || b.funktion || b.id }}</span>
            <button class="link" @click="us.toggleHidden(b.id)">Einblenden</button>
          </li>
        </ul>
        <button v-if="hiddenBuildings.length" @click="us.setHidden([])">Alle wieder einblenden</button>
      </section>

      <section>
        <h2><span class="nr">4</span>Export</h2>
        <label class="check" title="Sonst UTM-Koordinaten (EPSG:25832). Höhen bleiben in m ü. NHN.">
          <input v-model="nullpunkt" type="checkbox" /> Auf Projektnullpunkt verschieben</label>
        <div class="col">
          <button v-for="[k, t] in FORMATE" :key="k" :disabled="!us.scene || !!exportBusy" @click="exportiere(k)">
            {{ exportBusy === k ? 'Erzeuge …' : t }}</button>
        </div>
        <p class="muted small">{{ nullpunkt ? 'Lage relativ zum Projektnullpunkt' : 'Lage in UTM (EPSG:25832)' }}, Meter, Höhen m ü. NHN.
          Ausgeblendete Gebäude fehlen im 3D, im Lageplan liegen sie gelb auf ABBRUCHGEBAEUDE.</p>
        <p v-if="exportErr" class="error small">{{ exportErr }}</p>
      </section>

      <section>
        <h2><span class="nr">5</span>Ansicht, Schnitt</h2>
        <div class="col">
          <button :class="{ primary: lineDraw }" :disabled="!us.scene" @click="lineDraw = !lineDraw">
            {{ lineDraw ? 'Linie auf der Karte ziehen …' : linieUtm ? 'Schnittlinie neu zeichnen' : 'Schnittlinie zeichnen' }}</button>
          <button v-if="linieUtm" :class="{ primary: zeichnung === 'linie' }" :disabled="!us.scene" @click="zeigeSchnitt">Schnitt A–A′ zeigen</button>
          <div class="row4">
            <span class="small">Ansicht von</span>
            <button v-for="r in (['N', 'O', 'S', 'W'] as const)" :key="r" :class="{ primary: zeichnung === r }" :disabled="!us.scene"
                    @click="zeichnung = r">{{ r }}</button>
          </div>
        </div>
        <p class="muted small">Der Blick geht nach links von A nach A′ (Pfeile auf der Karte).</p>
      </section>

      <section v-if="us.scene" class="sources">
        <p v-for="q in us.scene.quellen" :key="q.titel" class="muted small">{{ q.titel }}: {{ q.vermerk }}</p>
      </section>
    </aside>

    <div class="mapcol">
      <MapView ref="map" :land="project.bundesland" :center="center" :bbox="bbox"
               :parcel="data?.grundstueck.geometrie ?? null" :luftbild="us.luftbild" :drawing="drawing"
               :scene="us.scene" :hidden="us.hidden" :line-draw="lineDraw" :line="linieUtm"
               @bbox="setBbox" @drawn="drawing = false; lineDraw = false" @line="setLinie" />
    </div>

    <div class="viewcol" :class="{ split: quelle, gross: quelle && gross }">
      <div class="viewbar">
        <label v-for="(v, k) in us.layers" :key="k" class="check">
          <input v-model="us.layers[k]" type="checkbox" />
          {{ { gelaende: 'Gelände', gebaeude: 'Gebäude', flurstuecke: 'Flurstücke', hoehenlinien: 'Höhenlinien' }[k] }}
        </label>
        <span class="grow"></span>
        <button @click="view?.top()">Draufsicht</button>
        <button @click="view?.fit()">Einpassen</button>
      </div>
      <div class="viewarea">
        <SceneView v-if="us.scene" ref="view" :scene="us.scene" :hidden="us.hidden" :layers="us.layers"
                   @pick="us.toggleHidden" />
        <div v-else class="empty muted">Noch keine Geodaten. Links „Geodaten abrufen“.</div>
      </div>
      <div v-if="us.scene && us.scene.statistik.dachhoehe_pruefen" class="legend">
        <span class="sw red"></span>Dach <span class="sw orange"></span>Dachhöhe aus abweichender Quelle, vor Verwendung prüfen
        <span class="sw grey"></span>Wand <span class="sw line"></span>Flurstücksgrenze
      </div>
      <UmgebungSchnitt v-if="quelle && us.scene" class="zeichnung" :scene="us.scene" :hidden="us.hidden" :quelle="quelle" :gross="gross"
                       @close="zeichnung = null" @gross="gross = !gross" />
    </div>
  </div>
</template>

<style scoped>
.layout { display: grid; grid-template-columns: 270px 1fr 1fr; height: calc(100% - 26px - 34px); min-height: 0; }
.steps { border-right: 1px solid #000; overflow: auto; }
.steps section { padding: 10px 12px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 6px; }
.steps h2 { display: flex; align-items: center; gap: 8px; }
.nr { display: inline-flex; width: 18px; height: 18px; align-items: center; justify-content: center; background: #000; color: #fff;
  font-size: 11px; }
.col { display: flex; flex-direction: column; gap: 6px; }
.wide { width: 100%; }
.small { font-size: 11px; margin: 0; }
.check { display: flex; align-items: center; gap: 5px; font-size: 12px; }
.warn { color: var(--check); }
.progress { list-style: none; margin: 4px 0; padding: 0; display: flex; flex-direction: column; gap: 3px; }
.progress li { display: flex; align-items: center; gap: 6px; }
.dot { width: 8px; height: 8px; border: 1px solid #000; display: inline-block; }
.progress li.laeuft .dot { background: repeating-linear-gradient(45deg, #000 0 2px, #fff 2px 4px); }
.progress li.fertig .dot { background: #000; }
.progress li.fehler .dot { background: var(--violation); border-color: var(--violation); }
.progress li.fehler { color: var(--violation); }
.kv { border-collapse: collapse; width: 100%; margin-top: 6px; }
.kv td { border-bottom: 1px solid var(--line); padding: 3px 0; vertical-align: top; }
.kv td:last-child { text-align: right; font-variant-numeric: tabular-nums; }
.hidden-list { list-style: none; padding: 0; margin: 0; }
.hidden-list li { display: flex; gap: 6px; padding: 3px 0; border-bottom: 1px solid var(--line); }
.mapcol { border-right: 1px solid #000; min-height: 0; }
.viewcol { display: grid; grid-template-rows: 32px 1fr auto; min-height: 0; }
.viewcol.split { grid-template-rows: 32px 1fr auto 1fr; }
.viewcol.split.gross { grid-template-rows: 32px 1fr auto 3fr; }
.zeichnung { min-height: 0; grid-row: 4; }
.viewarea { grid-row: 2; } .legend { grid-row: 3; }
.row4 { display: flex; align-items: center; gap: 4px; }
.row4 button { padding: 2px 8px; }
.row4 .small { margin-right: 4px; }
.viewbar { display: flex; align-items: center; gap: 12px; padding: 0 8px; border-bottom: 1px solid var(--line); }
.viewbar button { padding: 2px 8px; }
.viewarea { min-height: 0; position: relative; }
.empty { display: flex; height: 100%; align-items: center; justify-content: center; }
.legend { display: flex; align-items: center; gap: 6px; padding: 4px 8px; font-size: 11px; border-top: 1px solid var(--line); }
.sw { display: inline-block; width: 12px; height: 10px; margin-left: 8px; }
.sw.red { background: #c62828; } .sw.orange { background: var(--check); } .sw.grey { background: #e6e6e6; border: 1px solid #999; }
.sw.line { height: 2px; background: var(--violation); }
.sources { gap: 2px; }
</style>
