<script setup lang="ts">
// Machbarkeitsstudie: Baukörper in 3D setzen, Abstandsflächen und Maß der
// Nutzung live prüfen. Links 3D, Mitte Schnitt (Etappe 6), rechts Eigenschaften.
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import ProjectHeader from '../../components/ProjectHeader.vue'
import NumField from '../../components/NumField.vue'
import StudyView, { type DrawMode, type StudyLayers } from './StudyView.vue'
import SectionView from './SectionView.vue'
import { at, sectionFrame, type SectionMode } from './section'
import { useProjectStore } from '../../stores/project'
import { useUmgebungStore } from '../../stores/umgebung'
import { useStudieStore } from '../../stores/studie'
import { api } from '../../api/client'
import { datum, LAND, m, m2, nhn, num } from '../../format'
import NW from '../../rules/config/NW.json'
import RP from '../../rules/config/RP.json'
import { type Baurecht, BESTAND_GESCHOSSHOEHE, BEZUG_LABEL, type Body, UMGEBUNG_LABEL, UMGEBUNG_RADIUS, type UmgebungsModus, type BodyType, corners, evaluate, type Hoehenbegrenzung, type HoehenBezug, hoehenBezug, type RuleConfig, wallHeightFromStoreys } from '../../rules/engine'
import { inside, type P } from '../../rules/geometry'
import { autoName, baseFromStoreys, KIND_LABEL, newStorey, staffelRuecksprungFuer, sortStoreys, type Storey, type StoreyKind, type StoreyMetrics } from '../../rules/storeys'
import { buildSite, dachVorschlag, type Geschoss, grenzKanten, grundstueckHoehen, strassenWinkel, neigungAus, mitGrundstueck, newBody, parcelCenter, streetWall as streetWall0, terrainSampler, terrainUnder, TYP_LABEL } from './site'

const CONFIGS: Record<string, RuleConfig> = { NW: NW as unknown as RuleConfig, RP: RP as unknown as RuleConfig }

const ps = useProjectStore()
const us = useUmgebungStore()
const st = useStudieStore()
const view = ref<InstanceType<typeof StudyView>>()
const tab = ref<'entwurf' | 'baurecht' | 'daten'>('entwurf')
const rightW = ref(Number(localStorage.getItem('umg.studie.breite')) || 430)
const rightOpen = ref(true)
const schnittOpen = ref(localStorage.getItem('umg.studie.schnitt') !== '0')
const schnittW = ref(Number(localStorage.getItem('umg.studie.schnittbreite')) || 440)
const schnittMode = ref<SectionMode>((localStorage.getItem('umg.studie.schnittart') as SectionMode) || 'quer')
const layers = reactive<StudyLayers>({ af: true, nachbarn: true, flurstuecke: true, hoehenlinien: false, luftbild: false, schatten: false,
  ...JSON.parse(localStorage.getItem('umg.studie.ebenen') ?? '{}') })
const luftbildFehler = ref(false)
const popupTarget = shallowRef<HTMLElement | null>(null)
let popupWin: Window | null = null
watch(schnittOpen, v => localStorage.setItem('umg.studie.schnitt', v ? '1' : '0'))
watch(schnittMode, v => localStorage.setItem('umg.studie.schnittart', v))
watch(layers, v => localStorage.setItem('umg.studie.ebenen', JSON.stringify(v)), { deep: true })
const LAYER_LABEL: Record<keyof StudyLayers, string> = { af: 'Abstandsflächen', nachbarn: 'Nachbarn', flurstuecke: 'Flurstücke',
  hoehenlinien: 'Höhenlinien', luftbild: 'Luftbild', schatten: 'Schatten' }
const confirmDel = ref(false)
const showAll = ref(false)
const gs = ref<Geschoss>({ eg: 2.75, og: 2.75, lichte: 2.5 })
const newTyp = ref<BodyType>('haupt')

const project = computed(() => ps.active)
const scene = computed(() => us.scene)
const cfg = computed(() => project.value ? CONFIGS[project.value.bundesland] ?? null : null)
const ownInScene = computed(() => !!scene.value?.flurstuecke.some(f => f.eigen))
const terrain = computed(() => scene.value ? terrainSampler(scene.value) : null)
const site = computed(() => scene.value && project.value && terrain.value ? buildSite(scene.value, project.value, terrain.value, us.hidden) : null)
/** Grundstücksgrenzen zum Ausrichten, nummeriert wie im 3D */
const grenzen = computed(() => grenzKanten(site.value))
const grenzeSel = computed(() => { const d = sel.value ? ((sel.value.drehung % 180) + 180) % 180 : null; return grenzen.value.find(k => d !== null && Math.abs(k.winkel - d) < 0.05)?.nr ?? 0 })
function ausrichten(nr: number) { const k = grenzen.value.find(x => x.nr === nr); if (k) setB('drehung', k.winkel) }
// Baurecht der Variante plus maximale Bebauungshöhe des Grundstücks (am Projekt, gilt für alle Varianten)
const hoehen = computed(() => grundstueckHoehen(project.value, st.data.baurecht))
const brEval = computed(() => mitGrundstueck(project.value, st.data.baurecht))
const result = computed(() => site.value && cfg.value ? evaluate(st.data.koerper, site.value, brEval.value, cfg.value) : null)
const sel = computed(() => st.selectedBody)
const sectionLine = computed(() => {
  if (!scene.value || !(schnittOpen.value || popupTarget.value)) return null
  const f = sectionFrame(schnittMode.value, sel.value ?? st.data.koerper[0] ?? null, parcelCenter(scene.value))
  return [at(f, -25), at(f, 25)] as [P, P]
})
const luftbildUrl = computed(() => ps.activeId && scene.value ? `/api/projects/${ps.activeId}/luftbild.jpg?t=${encodeURIComponent(scene.value.erstellt)}` : null)
const selMetrics = computed(() => result.value?.bodies.find(b => b.id === st.selected) ?? null)
const selWalls = computed(() => result.value?.walls.filter(w => w.body === st.selected) ?? [])
const verstoesse = computed(() => result.value?.findings.filter(f => f.status === 'verstoss') ?? [])
const ungeprueft = computed(() => result.value?.findings.filter(f => f.status === 'nicht_geprueft') ?? [])
const variantName = computed(() => st.active?.name ?? '')

async function init() {
  if (!ps.activeId) return
  await us.loadScene(ps.activeId)
  await st.load(ps.activeId)
  try {
    const s = await api.get<{ werte: Record<string, number> }>('/api/settings')
    gs.value = { eg: s.werte.geschosshoehe_eg, og: s.werte.geschosshoehe_og, lichte: s.werte.lichte_hoehe_eg }
  } catch { /* Standardwerte */ }
  ensureStart()
}
/** Neue, leere Variante: ein Hauptgebäude in der Grundstücksmitte als Startpunkt */
function ensureStart() {
  if (st.initialized || !scene.value || !terrain.value || st.data.koerper.length) return
  const b = newBody('haupt', parcelCenter(scene.value), [], gs.value, terrain.value, strassenWinkel(site.value) ?? 0)
  st.data.koerper.push(b); st.selected = b.id; st.initialized = true
  st.schedule()
}
onMounted(init)
onActivated(() => { init(); window.addEventListener('keydown', onKey) })
onDeactivated(() => { window.removeEventListener('keydown', onKey); st.flush() })
onBeforeUnmount(() => { window.removeEventListener('keydown', onKey); popupWin?.close() })
watch(() => ps.activeId, init)
watch(() => st.activeId, ensureStart)

function onKey(e: KeyboardEvent) {
  const inField = (e.target as HTMLElement)?.closest?.('input, select, textarea')
  const mod = e.metaKey || e.ctrlKey
  if (mod && e.key.toLowerCase() === 'z' && !inField) { e.preventDefault(); e.shiftKey ? st.redo() : st.undo() }
  else if (mod && e.key.toLowerCase() === 'y' && !inField) { e.preventDefault(); st.redo() }
  else if (e.key === 'Escape' && drawMode.value) cancelDraw()
  else if (e.key === 'Enter' && drawMode.value && !inField) finishDraw()
  else if ((e.key === 'Delete' || e.key === 'Backspace') && !inField && sel.value) removeBody()
}

// ------------------------------------------------------------------ Baukörper

function setB<K extends keyof Body>(key: K, v: Body[K]) {
  const id = st.selected
  st.change(d => { const b = d.koerper.find(x => x.id === id); if (b) b[key] = v })
}
function setDach<K extends keyof Body['dach']>(key: K, v: Body['dach'][K]) {
  const id = st.selected
  st.change(d => { const b = d.koerper.find(x => x.id === id); if (b) b.dach[key] = v })
}
function changeSel(fn: (b: Body) => void) {
  const id = st.selected
  st.change(d => { const b = d.koerper.find(x => x.id === id); if (b) fn(b) })
}
const hasTop = computed(() => !!sel.value?.geschossliste.some(g => g.art === 'staffel' || g.art === 'dach'))
const streetWall = (b: Body) => streetWall0(b, site.value?.publicAreas ?? null)
function addStorey(art: StoreyKind) {
  changeSel(b => {
    if ((art === 'staffel' || art === 'dach') && b.geschossliste.some(g => g.art === 'staffel' || g.art === 'dach')) return
    const g = newStorey(art, gs.value)
    if (art === 'voll' && !b.geschossliste.some(x => x.art === 'voll')) g.hoehe = gs.value.eg
    if (art === 'staffel') { const r: [number, number, number, number] = [0, 0, 0, 0]; r[streetWall(b)] = 1.5; g.ruecksprung = r }
    if (art === 'dach' && b.dach.form === 'flach') b.dach = { ...b.dach, form: 'sattel', neigung: 35 }
    b.geschossliste = sortStoreys([...b.geschossliste, g])
  })
}
function removeStorey(id: string) {
  changeSel(b => {
    const g = b.geschossliste.find(x => x.id === id)
    if (!g || (g.art === 'voll' && b.geschossliste.filter(x => x.art === 'voll').length <= 1)) return
    b.geschossliste = b.geschossliste.filter(x => x.id !== id)
  })
}
function moveStorey(i: number, dir: -1 | 1) {
  changeSel(b => {
    const l = b.geschossliste, j = i + dir
    if (j < 0 || j >= l.length || l[i].art !== l[j].art) return
    ;[l[i], l[j]] = [l[j], l[i]]
  })
}
function setStorey<K extends keyof Storey>(id: string, key: K, v: Storey[K]) {
  changeSel(b => { const g = b.geschossliste.find(x => x.id === id); if (g) g[key] = v })
}
function setErw(id: string, wall: number, v: number | null) {
  if (v === null) return
  changeSel(b => {
    const g = b.geschossliste.find(x => x.id === id); if (!g) return
    const r = [...(g.erweiterung ?? [0, 0, 0, 0])] as [number, number, number, number]
    r[wall] = v; g.erweiterung = r
  })
}
const storeyLabel = (id: string) => { const l = sel.value?.geschossliste ?? []; const i = l.findIndex(x => x.id === id); return i >= 0 ? (l[i].name.trim() || autoName(l, i)) : '' }
function artLabel(art: StoreyKind, m?: StoreyMetrics): string {
  if (art !== 'unter' || !m) return KIND_LABEL[art]
  if (m.keller === null) return 'Untergeschoss'
  return `${m.keller ? 'Keller' : 'oberirdisch'} (+${num(m.ueber_gelaende)} m)`
}
function setRueck(id: string, wall: number, v: number | null) {
  if (v === null) return
  changeSel(b => {
    const g = b.geschossliste.find(x => x.id === id); if (!g) return
    const r = [...(g.ruecksprung ?? [0, 0, 0, 0])] as [number, number, number, number]
    r[wall] = v; g.ruecksprung = r
  })
}
// ------------------------------------------------ Dach- und Staffelgeschoss als Nicht-Vollgeschoss
const dgVorschlag = computed(() => dachVorschlag(site.value, hoehen.value.umgebung_radius ?? UMGEBUNG_RADIUS))
const r2 = (v: number) => Math.round(v * 100) / 100
/** Kniestock und Firsthöhe über DG-Fußboden des gewählten Körpers */
const dgMasse = computed(() => {
  const b = sel.value; if (!b) return null
  const top = baseFromStoreys(b), kn = Math.max(0, (b.wandhoehe ?? top + (b.geschossliste.find(g => g.art === 'dach')?.kniestock ?? 0)) - top)
  const firstH = kn + (selMetrics.value?.dachhoehe ?? 0)
  return { top, kn, firstH, ffbNhn: b.nullhoehe + top }
})
/** Kniestock ändern, Firsthöhe bleibt, Neigung folgt */
function setKniestock(id: string, v: number | null) {
  if (v === null || !dgMasse.value) return
  const firstH = Math.max(dgMasse.value.firstH, v + 0.5)
  changeSel(b => {
    const g = b.geschossliste.find(x => x.id === id); if (!g) return
    const top = baseFromStoreys(b)
    if (b.wandhoehe !== null) b.wandhoehe = r2(top + v)
    g.kniestock = r2(Math.max(0, v))
    if (b.dach.form !== 'flach') b.dach.neigung = neigungAus(b, v, firstH)
  })
}
/** Firsthöhe über DG-Fußboden ändern, Neigung folgt */
function setFirstHoehe(v: number | null) {
  if (v === null || !dgMasse.value) return
  const kn = dgMasse.value.kn
  changeSel(b => {
    if (b.dach.form === 'flach') b.dach.form = 'sattel'
    b.dach.neigung = neigungAus(b, kn, Math.max(v, kn + 0.3))
  })
}
/** Traufe und First aus der Nachbarbebauung übernehmen (Median), höchstens bis zur max. Bebauungshöhe */
function dgAusNachbarn(id: string) {
  const v = dgVorschlag.value, d = dgMasse.value; if (!v || !d) return
  const kn = Math.min(2.5, Math.max(0, Math.round((v.traufe - d.ffbNhn) * 20) / 20))
  const gh = selMetrics.value?.gh_max_nhn ?? null
  const firstAbs = gh !== null ? Math.min(v.first, gh) : v.first
  const firstH = Math.max(firstAbs - d.ffbNhn, kn + 1)
  changeSel(b => {
    const g = b.geschossliste.find(x => x.id === id); if (!g) return
    const top = baseFromStoreys(b)
    if (b.wandhoehe !== null) b.wandhoehe = r2(top + kn)
    g.kniestock = kn
    if (b.dach.form === 'flach') b.dach.form = 'sattel'
    b.dach.neigung = Math.min(65, Math.max(10, neigungAus(b, kn, firstH)))
  })
}
/** Staffelgeschoss: Rücksprung an der Seite mit dem größten Rücksprung so weit erhöhen, dass es kein Vollgeschoss ist */
const staffelFix = computed(() => {
  const b = sel.value, m = selMetrics.value?.geschosse.find(x => x.art === 'staffel')
  const g = b?.geschossliste.find(x => x.art === 'staffel')
  if (!b || !g || !m || m.grenze === null || !m.vollgeschoss) return null
  const r = g.ruecksprung ?? [0, 0, 0, 0]
  const wall = r.indexOf(Math.max(...r))
  const v = staffelRuecksprungFuer(b, wall, m.grenze)
  return v === null ? null : { id: g.id, wall, v }
})
const pct = (a: number, b: number | null) => (b ? Math.round((a / b) * 100) : 0)

const canMove = (i: number, dir: -1 | 1) => { const l = sel.value?.geschossliste ?? []; return !!l[i + dir] && l[i + dir].art === l[i].art }
const wallDir = (i: number) => selWalls.value.find(w => w.wall === i)?.richtung ?? `Wand ${i + 1}`
const VG_TEXT = (v: boolean | null | undefined) => v === undefined ? '' : v === null ? '?' : v ? 'ja' : 'nein'
function toggleWandAusGeschossen(on: boolean) {
  if (!sel.value) return
  setB('wandhoehe', on ? null : Math.round(wallHeightFromStoreys(sel.value) * 100) / 100)
}
function nullAufGelaende() {
  if (!sel.value || !terrain.value) return
  const t = terrainUnder(sel.value, terrain.value)
  if (t) setB('nullhoehe', Math.ceil(t.max * 100) / 100)
}
function addBody() {
  if (!scene.value || !terrain.value) return
  const s = sel.value
  const at: P = s ? [s.x + s.laenge / 2 + 6, s.y] : parcelCenter(scene.value)
  const b = newBody(newTyp.value, at, st.data.koerper, gs.value, terrain.value, s ? s.drehung : strassenWinkel(site.value) ?? 0)
  st.change(d => { d.koerper.push(b) })
  st.selected = b.id
}
function duplicateBody() {
  const s = sel.value; if (!s) return
  const b: Body = { ...JSON.parse(JSON.stringify(s)), id: Math.random().toString(36).slice(2, 9), name: `${s.name} (Kopie)`, x: s.x + 3, y: s.y - 3 }
  st.change(d => { d.koerper.push(b) })
  st.selected = b.id
}
function removeBody() {
  const id = st.selected; if (!id) return
  st.change(d => { d.koerper = d.koerper.filter(b => b.id !== id) })
  st.selected = st.data.koerper[0]?.id ?? null
}
function onDrag(id: string, patch: Partial<Body>) {
  const b = st.data.koerper.find(x => x.id === id)
  if (b) Object.assign(b, patch)
}

// ------------------------------------------------------------------ Baurecht

function setR<K extends keyof Baurecht>(key: K, v: Baurecht[K]) { st.change(d => { d.baurecht[key] = v }) }
/** Höhenbegrenzung am Projekt ändern (alle Varianten) */
function setH<K extends keyof Hoehenbegrenzung>(key: K, v: Hoehenbegrenzung[K]) {
  if (!project.value) return
  ps.patch(project.value.id, { hoehen: { ...hoehen.value, [key]: v } })
}
/** Bezugshöhe aus dem mittleren Gelände am Hauptgebäude übernehmen */
function bezugAusGelaende() {
  const main = result.value?.bodies.find(m => st.data.koerper.find(b => b.id === m.id)?.typ === 'haupt')
  if (main?.gelaende_mittel != null) setH('bezugshoehe', Math.round(main.gelaende_mittel * 100) / 100)
}
const hUnit = computed(() => hoehen.value.bezug === 'nhn' ? 'm ü. NHN' : 'm')
/** Zulässige Höhen des gewählten Körpers mit Luft nach oben */
const selGrenze = computed(() => {
  const m = selMetrics.value; if (!m) return null
  const h = hoehen.value, ref = hoehenBezug(h, m.gelaende_mittel)
  const rel = (z: number) => h.bezug === 'nhn' || ref === null ? '' : ` (${num(z - ref)} m ${h.bezug === 'punkt' ? 'über Bezugspunkt' : 'über Gelände'})`
  const luft = m.gh_max_nhn !== null ? m.gh_max_nhn - m.first : m.th_max_nhn !== null ? m.th_max_nhn - m.oberkante_wand : null
  const u = result.value?.umgebung
  const umgZuHoch = u && m.gh_max_nhn === null && m.th_max_nhn === null && m.first > u.first + 0.005 ? m.first - u.first : null
  return { gh: m.gh_max_nhn, th: m.th_max_nhn, rel, luft, offen: (h.gh_max !== null || h.th_max !== null) && ref === null, umgZuHoch, umg: u }
})
const drawMode = ref<DrawMode>(null)
const drawPts = ref<P[]>([])
const DRAW_LABEL: Record<Exclude<DrawMode, null>, string> = { baugrenzen: 'Baugrenze', baulinien: 'Baulinie', sperrflaechen: 'Sperrfläche' }
function startDraw(m: Exclude<DrawMode, null>) { drawMode.value = m; drawPts.value = [] }
function cancelDraw() { drawMode.value = null; drawPts.value = [] }
function addPoint(p: P) {
  const last = drawPts.value[drawPts.value.length - 1]
  if (last && Math.hypot(last[0] - p[0], last[1] - p[1]) < 0.3) return
  drawPts.value = [...drawPts.value, p]
}
function finishDraw() {
  const m = drawMode.value; if (!m) return
  const pts = drawPts.value
  const need = m === 'baulinien' ? 2 : 3
  if (pts.length >= need) st.change(d => { (d.baurecht[m] as P[][]).push(pts.map(p => [p[0], p[1]] as P)) })
  cancelDraw()
}
function removeShape(m: Exclude<DrawMode, null>, i: number) { st.change(d => { d.baurecht[m].splice(i, 1) }) }

// ------------------------------------------------------------------ Layout

function popout() {
  const w = window.open('', 'umg-schnitt', 'width=1000,height=640')
  if (!w) return
  w.document.title = `Schnitt – ${project.value?.bezeichnung ?? ''}`
  w.document.head.innerHTML = ''
  document.querySelectorAll('style, link[rel="stylesheet"]').forEach(n => {
    const c = n.cloneNode(true) as HTMLElement
    if (n instanceof HTMLLinkElement) (c as HTMLLinkElement).href = n.href
    w.document.head.appendChild(c)
  })
  w.document.body.innerHTML = ''
  w.document.body.style.margin = '0'
  const div = w.document.createElement('div'); div.style.height = '100vh'
  w.document.body.appendChild(div)
  popupWin = w; popupTarget.value = div
  const back = () => { popupTarget.value = null; popupWin = null }
  w.addEventListener('pagehide', back)
}
function startResizeSchnitt(e: MouseEvent) {
  const x0 = e.clientX, w0 = schnittW.value
  const mv = (ev: MouseEvent) => { schnittW.value = Math.min(1000, Math.max(260, w0 - (ev.clientX - x0))) }
  const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); localStorage.setItem('umg.studie.schnittbreite', String(schnittW.value)) }
  window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up)
}

function startResize(e: MouseEvent) {
  const x0 = e.clientX, w0 = rightW.value
  const mv = (ev: MouseEvent) => { rightW.value = Math.min(760, Math.max(330, w0 - (ev.clientX - x0))) }
  const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); localStorage.setItem('umg.studie.breite', String(rightW.value)) }
  window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up)
}
const SAVE_TEXT = { gespeichert: 'Gespeichert', ungespeichert: 'Nicht gespeichert …', speichert: 'Speichert …', fehler: 'Speichern fehlgeschlagen' }
const ROLE_STATUS = { ok: 'eingehalten', verstoss: 'Verstoß', nicht_geprueft: 'nicht geprüft' }
const GEBIET: [Baurecht['gebietstyp'], string][] = [['regel', 'Allgemein (Wohn-, Misch-, Dorfgebiet u. a.)'], ['gewerbe_industrie', 'Gewerbe- oder Industriegebiet'],
  ['kerngebiet', 'Kerngebiet'], ['urbanes_gebiet', 'Urbanes Gebiet']]
</script>

<template>
  <div class="tool">
    <ProjectHeader title="Machbarkeitsstudie" />
    <template v-if="project">
      <div class="bar">
        <div class="variants">
          <button v-for="v in st.variants" :key="v.id" :class="{ on: v.id === st.activeId }" @click="st.switchTo(v.id)">Variante {{ v.name }}</button>
        </div>
        <button title="Kopie der aktuellen Variante" @click="st.addVariant()">Neue Variante</button>
        <template v-if="st.variants.length > 1">
          <button v-if="!confirmDel" @click="confirmDel = true">Variante löschen</button>
          <span v-else class="confirm">Variante {{ variantName }} löschen?
            <button @click="st.removeVariant(); confirmDel = false">Ja, löschen</button>
            <button @click="confirmDel = false">Abbrechen</button></span>
        </template>
        <span class="sep" />
        <button :disabled="!st.canUndo" title="Rückgängig (Strg/⌘ + Z)" @click="st.undo()">Rückgängig</button>
        <button :disabled="!st.canRedo" title="Wiederholen (Strg/⌘ + Umschalt + Z)" @click="st.redo()">Wiederholen</button>
        <span class="save" :class="st.saveState">{{ SAVE_TEXT[st.saveState] }}</span>
        <span class="grow" />
        <button @click="view?.top()">Draufsicht</button>
        <button @click="view?.fit()">Einpassen</button>
        <button :class="{ on: schnittOpen }" @click="schnittOpen = !schnittOpen">Schnitt</button>
        <button :class="{ on: rightOpen }" @click="rightOpen = !rightOpen">Eigenschaften</button>
      </div>

      <div class="main" :style="{ gridTemplateColumns: `1fr${schnittOpen && !popupTarget ? ` 5px ${schnittW}px` : ''}${rightOpen ? ` 5px ${rightW}px` : ''}` }">
        <div class="viewarea">
          <div v-if="scene && terrain && ownInScene" class="layerbar">
            <label v-for="(l, k) in LAYER_LABEL" :key="k" class="check"><input v-model="layers[k]" type="checkbox" />{{ l }}{{ k === 'luftbild' && luftbildFehler ? ' (nicht verfügbar)' : '' }}{{ k === 'schatten' ? ' (schematisch)' : '' }}</label>
          </div>
          <StudyView v-if="scene && terrain && ownInScene" ref="view" class="v3d" :scene="scene" :hidden="us.hidden" :terrain="terrain"
                     :layers="layers" :section-line="sectionLine" :luftbild-url="luftbildUrl" @luftbild="ok => (luftbildFehler = !ok)"
                     :bodies="st.data.koerper" :selected="st.selected" :result="result" :baurecht="brEval"
                     :draw-mode="drawMode" :draw-pts="drawPts" :grenzen="grenzen"
                     @select="id => (st.selected = id)" @dragstart="st.beginDrag()" @drag="onDrag" @dragend="st.endDrag()"
                     @point="addPoint" @finish="finishDraw" />
          <div v-else-if="scene" class="empty">
            <p>Das Grundstück liegt nicht im abgerufenen Bereich des Umgebungsmodells.</p>
            <p class="muted">Im Umgebungsmodell „Bereich um das Grundstück“ wählen und die Geodaten neu abrufen.</p>
            <RouterLink to="/umgebungsmodell"><button class="primary">Zum Umgebungsmodell</button></RouterLink>
          </div>
          <div v-else class="empty">
            <p>Für die Studie werden die Geodaten des Grundstücks gebraucht.</p>
            <RouterLink to="/umgebungsmodell"><button class="primary">Zum Umgebungsmodell</button></RouterLink>
          </div>
          <div v-if="drawMode" class="drawhint">
            {{ DRAW_LABEL[drawMode] }} zeichnen: auf das Gelände klicken. Doppelklick oder Enter schließt ab, Esc bricht ab.
            <button @click="finishDraw">Fertig</button><button @click="cancelDraw">Abbrechen</button>
          </div>
          <div v-else-if="scene && ownInScene" class="help">Körper ziehen: verschieben (Umschalt: entlang der Achse) · schwarze Würfel: Länge/Breite ·
            Kugel: drehen · Kegel: Wandhöhe · grüner Würfel: ±0,00</div>
          <div v-if="scene && ownInScene" class="legend">
            <span class="sw af" />Abstandsfläche <span v-if="result?.bestand.length" class="sw bs" /><template v-if="result?.bestand.length">Bestand </template><span class="sw v" />Verstoß <span class="sw p" />nicht geprüft
            <span class="sw line" />Grundstück <span class="sw bg" />Baugrenze
          </div>
        </div>

        <div v-show="schnittOpen && !popupTarget" class="splitter" @mousedown.prevent="startResizeSchnitt" />
        <div v-show="schnittOpen && !popupTarget" class="schnitt">
          <Teleport :to="popupTarget ?? 'body'" :disabled="!popupTarget">
            <SectionView v-if="(schnittOpen || popupTarget) && scene && terrain && ownInScene" :key="popupTarget ? 'fenster' : 'spalte'"
                         v-model:mode="schnittMode" :scene="scene" :terrain="terrain" :hidden="us.hidden" :bodies="st.data.koerper"
                         :selected="st.selected" :result="result" :popout="!!popupTarget"
                         @select="id => (st.selected = id)" @dragstart="st.beginDrag()" @drag="onDrag" @dragend="st.endDrag()" @popout="popout" />
          </Teleport>
          <p v-if="!(scene && terrain && ownInScene)" class="muted pad">Kein Schnitt ohne Geodaten des Grundstücks.</p>
        </div>

        <div v-show="rightOpen" class="splitter" @mousedown.prevent="startResize" />
        <aside v-show="rightOpen" class="props">
          <!-- Gesamtergebnis -->
          <div v-if="result" class="result" :class="{ bad: verstoesse.length }">
            <strong v-if="!verstoesse.length">Kein Verstoß in Variante {{ variantName }}</strong>
            <strong v-else>{{ verstoesse.length }} {{ verstoesse.length === 1 ? 'Verstoß' : 'Verstöße' }} in Variante {{ variantName }}</strong>
            <ul v-if="verstoesse.length" class="findings">
              <li v-for="(f, i) in verstoesse" :key="i" class="v">{{ f.text }}</li>
            </ul>
            <button class="link" @click="showAll = !showAll">{{ ungeprueft.length }} Punkte nicht geprüft {{ showAll ? '▴' : '▾' }}</button>
            <ul v-if="showAll" class="findings">
              <li v-for="(f, i) in ungeprueft" :key="i" class="p">{{ f.text }}</li>
            </ul>
          </div>
          <div v-else-if="scene && !cfg" class="result"><strong>Für {{ project.bundesland }} sind keine Prüfregeln hinterlegt: nicht geprüft.</strong></div>

          <div class="tabs">
            <button :class="{ on: tab === 'entwurf' }" @click="tab = 'entwurf'">Entwurf</button>
            <button :class="{ on: tab === 'baurecht' }" @click="tab = 'baurecht'">Baurecht</button>
            <button :class="{ on: tab === 'daten' }" @click="tab = 'daten'">Daten</button>
          </div>

          <!-- ===================== Entwurf ===================== -->
          <div v-if="tab === 'entwurf'" class="tabbody">
            <section>
              <h2>Baukörper</h2>
              <table class="grid">
                <thead><tr><th>Name</th><th>Art</th><th class="num">Grundfläche</th><th class="num">Wandhöhe</th></tr></thead>
                <tbody>
                  <tr v-for="b in st.data.koerper" :key="b.id" :class="{ active: b.id === st.selected }" @click="st.selected = b.id">
                    <td>{{ b.name }}</td><td>{{ TYP_LABEL[b.typ] }}</td>
                    <td class="num">{{ m2(result?.bodies.find(x => x.id === b.id)?.grundflaeche, 1) }}</td>
                    <td class="num">{{ m(result?.bodies.find(x => x.id === b.id)?.wandhoehe) }}</td>
                  </tr>
                </tbody>
              </table>
              <div class="row actions">
                <select v-model="newTyp"><option v-for="(l, k) in TYP_LABEL" :key="k" :value="k">{{ l }}</option></select>
                <button :disabled="!scene" @click="addBody">Hinzufügen</button>
                <button :disabled="!sel" @click="duplicateBody">Duplizieren</button>
                <button :disabled="!sel" @click="removeBody">Entfernen</button>
              </div>
            </section>

            <section v-if="sel && selMetrics">
              <h2>{{ sel.name }}</h2>
              <div class="form">
                <label class="field">Name<input :value="sel.name" @change="setB('name', ($event.target as HTMLInputElement).value)" /></label>
                <label class="field">Art
                  <select :value="sel.typ" @change="setB('typ', ($event.target as HTMLSelectElement).value as BodyType)">
                    <option v-for="(l, k) in TYP_LABEL" :key="k" :value="k">{{ l }}</option>
                  </select></label>
                <label class="field">Länge<NumField :model-value="sel.laenge" unit="m" :min="1" @update:model-value="v => setB('laenge', v!)" /></label>
                <label class="field">Breite<NumField :model-value="sel.breite" unit="m" :min="1" @update:model-value="v => setB('breite', v!)" /></label>
                <label class="field">Drehung<NumField :model-value="sel.drehung" unit="°" :digits="1" @update:model-value="v => setB('drehung', ((v! % 360) + 360) % 360)" /></label>
                <label v-if="grenzen.length" class="field">Parallel zu Grenze
                  <span class="row">
                    <select :value="grenzeSel" @change="ausrichten(Number(($event.target as HTMLSelectElement).value))">
                      <option :value="0" disabled>wählen …</option>
                      <option v-for="k in grenzen" :key="k.nr" :value="k.nr">G{{ k.nr }} · {{ num(k.laenge, 1) }} m · {{ k.richtung }}{{ k.strasse ? ' · Straße' : '' }}</option>
                    </select>
                    <button class="mini" style="white-space: nowrap" title="um 90° drehen (Breite statt Länge parallel)" @click="setB('drehung', (sel.drehung + 90) % 360)">↻ 90°</button>
                  </span></label>
                <label class="field">Lage Ost / Nord
                  <span class="row"><NumField :model-value="sel.x" @update:model-value="v => setB('x', v!)" /><NumField :model-value="sel.y" @update:model-value="v => setB('y', v!)" /></span></label>
              </div>

              <h3>Geschosse und Höhen</h3>
              <div class="form">
                <label class="field check wide"><input type="checkbox" :checked="sel.wandhoehe === null" @change="toggleWandAusGeschossen(($event.target as HTMLInputElement).checked)" />Wandhöhe aus Geschossen</label>
                <label v-if="sel.wandhoehe !== null" class="field">Wandhöhe über ±0,00<NumField :model-value="sel.wandhoehe" unit="m" :min="1" @update:model-value="v => setB('wandhoehe', v)" /></label>
                <label v-else-if="sel.typ !== 'haupt'" class="field">Geschosshöhe (Rohbau)
                  <NumField :model-value="sel.geschossliste[0]?.hoehe ?? null" unit="m" :min="1" @update:model-value="v => sel && v !== null && setStorey(sel.geschossliste[0].id, 'hoehe', v)" /></label>
              </div>
              <template v-if="sel.typ === 'haupt'">
                <table class="grid gl">
                  <thead><tr><th>Geschoss</th><th>Art</th><th class="num">Höhe</th><th class="num">lichte</th><th class="num">m²</th><th title="Vollgeschoss">VG</th><th /></tr></thead>
                  <tbody>
                    <tr v-for="(g, i) in sel.geschossliste" :key="g.id" class="nohl">
                      <td><input class="nm" :value="g.name" :placeholder="autoName(sel.geschossliste, i)" @change="setStorey(g.id, 'name', ($event.target as HTMLInputElement).value)" /></td>
                      <td class="art" :title="g.art === 'unter' ? selMetrics.geschosse[i]?.rechenweg.join('\n') : ''">{{ artLabel(g.art, selMetrics.geschosse[i]) }}</td>
                      <td class="num"><NumField v-if="g.art !== 'dach'" :model-value="g.hoehe" :min="1" @update:model-value="v => setStorey(g.id, 'hoehe', v!)" /><span v-else class="muted">Dach</span></td>
                      <td class="num"><NumField v-if="g.art !== 'dach'" :model-value="g.lichte" :min="0.5" @update:model-value="v => setStorey(g.id, 'lichte', v!)" />
                        <span v-else class="muted">{{ num(selMetrics.geschosse[i]?.lichte) }}</span></td>
                      <td class="num">{{ num(selMetrics.geschosse[i]?.flaeche, 1) }}</td>
                      <td :class="{ p: selMetrics.geschosse[i]?.vollgeschoss === null }" :title="selMetrics.geschosse[i]?.rechenweg.join('\n')">{{ VG_TEXT(selMetrics.geschosse[i]?.vollgeschoss) }}</td>
                      <td class="btns">
                        <button class="mini" :disabled="!canMove(i, -1)" title="nach unten" @click="moveStorey(i, -1)">↓</button>
                        <button class="mini" :disabled="!canMove(i, 1)" title="nach oben" @click="moveStorey(i, 1)">↑</button>
                        <button class="mini" title="Geschoss entfernen" :disabled="g.art === 'voll' && sel.geschossliste.filter(x => x.art === 'voll').length <= 1" @click="removeStorey(g.id)">✕</button>
                      </td>
                    </tr>
                  </tbody>
                </table>
                <div class="row actions gbtn">
                  <button title="Vollgeschoss oben anfügen" @click="addStorey('voll')">+ Geschoss</button>
                  <button :disabled="hasTop" title="Staffelgeschoss (zurückgesetzt) oben anfügen" @click="addStorey('staffel')">+ Staffel</button>
                  <button :disabled="hasTop" title="Dachgeschoss im Dachraum anfügen" @click="addStorey('dach')">+ Dachgeschoss</button>
                  <button title="Keller- bzw. Untergeschoss unter dem EG anfügen" @click="addStorey('unter')">+ Keller</button>
                </div>
                <p v-if="selMetrics.keller_frei.length" class="muted small">Kellerwände über Gelände (±0,00 minus mittleres Gelände):
                  {{ selMetrics.keller_frei.map(k => `${k.richtung} ${num(k.hoehe)} m`).join(' · ') }}<template v-if="selMetrics.unterbauung > 0.05"> · Unterbauung außerhalb des Hauses {{ m2(selMetrics.unterbauung, 1) }} (GRZ II)</template></p>
                <p class="muted small">Von unten nach oben. Höhen in m (Rohbau OK FFB bis OK FFB). VG: Vollgeschoss nach {{ cfg?.vollgeschoss?.paragraf ?? 'Landesrecht (nicht hinterlegt)' }}, Rechenweg im Tooltip.</p>
                <template v-for="g in sel.geschossliste" :key="'x' + g.id">
                  <div v-if="g.art === 'staffel'" class="form form4">
                    <span class="field wide">Rücksprung Staffelgeschoss je Wand</span>
                    <label v-for="w in 4" :key="w" class="field">{{ wallDir(w - 1) }}
                      <NumField :model-value="g.ruecksprung?.[w - 1] ?? 0" unit="m" :min="0" @update:model-value="v => setRueck(g.id, w - 1, v)" /></label>
                  </div>
                  <template v-for="vm in selMetrics.geschosse.filter(x => x.id === g.id && (x.art === 'staffel' || x.art === 'dach') && x.grenze !== null)" :key="'vg' + vm.id">
                    <div class="vgbox" :class="vm.vollgeschoss ? 'v' : 'ok'">
                      <div class="vgbar"><span class="fill" :style="{ width: Math.min(100, pct(vm.flaeche_lichte, vm.bezug) / 1.2) + '%' }" /><span class="mark" :style="{ left: (75 / 1.2) + '%' }" /></div>
                      <strong>{{ vm.name }}: {{ vm.vollgeschoss ? 'Vollgeschoss' : 'kein Vollgeschoss' }}</strong>
                      <span>2,30 m lichte Höhe über {{ m2(vm.flaeche_lichte, 1) }} = {{ pct(vm.flaeche_lichte, vm.bezug) }} % des Geschosses darunter ({{ m2(vm.bezug, 1) }}), Grenze 75 % = {{ m2(vm.grenze, 1) }}.</span>
                      <template v-if="vm.art === 'staffel' && vm.vollgeschoss">
                        <span v-if="staffelFix">Für kein Vollgeschoss: Rücksprung {{ wallDir(staffelFix.wall) }} auf {{ m(staffelFix.v) }} erhöhen
                          <button class="mini" @click="setRueck(staffelFix.id, staffelFix.wall, staffelFix.v)">übernehmen</button></span>
                        <span v-else>Für kein Vollgeschoss {{ m2(vm.flaeche_lichte - vm.grenze!, 1) }} weniger Fläche nötig.</span>
                      </template>
                      <template v-if="vm.art === 'dach'">
                        <span v-if="vm.kniestock_max === null">Auch ohne Kniestock zu groß: Neigung verringern oder Aufbau erhöhen.</span>
                        <span v-else-if="vm.kniestock_max >= 2.7">Bei {{ num(sel.dach.neigung, 1) }}° bleibt es mit jedem Kniestock unter der Grenze.</span>
                        <span v-else>Kniestock höchstens {{ m(vm.kniestock_max) }} bei {{ num(sel.dach.neigung, 1) }}° (jetzt {{ m(vm.kniestock ?? 0) }}).</span>
                      </template>
                    </div>
                  </template>
                  <div v-if="g.art === 'unter'" class="form form4">
                    <span class="field wide">Grundriss {{ storeyLabel(g.id) }} je Wand: + größer, − kleiner als das Haus</span>
                    <label v-for="w in 4" :key="w" class="field">{{ wallDir(w - 1) }}
                      <NumField :model-value="g.erweiterung?.[w - 1] ?? 0" unit="m" :min="-20" :max="30" @update:model-value="v => setErw(g.id, w - 1, v)" /></label>
                  </div>
                  <div v-if="g.art === 'dach' && dgMasse" class="form">
                    <label class="field">Kniestock<NumField :model-value="dgMasse.kn" unit="m" :min="0" :max="4" @update:model-value="v => setKniestock(g.id, v)" /></label>
                    <label class="field">Firsthöhe über DG-Fußboden<NumField :model-value="sel.dach.form === 'flach' ? null : dgMasse.firstH" unit="m" :min="0.5" nullable placeholder="Flachdach" @update:model-value="v => setFirstHoehe(v)" /></label>
                    <label class="field">Aufbau Boden + Dach (DG)<NumField :model-value="g.aufbau ?? 0.4" unit="m" :min="0" @update:model-value="v => setStorey(g.id, 'aufbau', v!)" /></label>
                    <div class="field"><span>Neigung (aus Kniestock und First)</span><span class="calc">{{ sel.dach.form === 'flach' ? '–' : `${num(sel.dach.neigung, 1)}°` }}</span></div>
                    <div class="field wide">
                      <span v-if="dgVorschlag">Nachbarn mit geneigtem Dach im Umkreis von {{ num(dgVorschlag.radius, 0) }} m ({{ dgVorschlag.n }}): Traufe {{ nhn(dgVorschlag.traufe) }}, First {{ nhn(dgVorschlag.first) }} (Median)</span>
                      <span v-else class="muted">Keine Nachbarn mit geneigtem Dach im Umkreis gefunden.</span>
                      <button :disabled="!dgVorschlag" title="Kniestock und First aus der Nachbarbebauung übernehmen, danach frei verschiebbar" @click="dgAusNachbarn(g.id)">Traufe und First aus Nachbarn vorschlagen</button>
                    </div>
                  </div>
                </template>
              </template>

              <h3>Dach</h3>
              <div class="form">
                <label class="field">Form
                  <select :value="sel.dach.form" @change="setDach('form', ($event.target as HTMLSelectElement).value as Body['dach']['form'])">
                    <option value="flach">Flachdach</option><option value="sattel">Satteldach</option>
                    <option value="walm">Walmdach</option><option value="pult">Pultdach</option>
                  </select></label>
                <label v-if="sel.dach.form !== 'flach'" class="field">Neigung<NumField :model-value="sel.dach.neigung" unit="°" :digits="1" :min="0" :max="80" @update:model-value="v => setDach('neigung', v!)" /></label>
                <label v-if="sel.dach.form !== 'flach'" class="field">First
                  <select :value="sel.dach.first" @change="setDach('first', ($event.target as HTMLSelectElement).value as 'laengs' | 'quer')">
                    <option value="laengs">parallel zur Länge</option><option value="quer">parallel zur Breite</option>
                  </select></label>
              </div>

              <h3>Höhenlage</h3>
              <div class="form">
                <label class="field">±0,00<NumField :model-value="sel.nullhoehe" unit="m ü. NHN" @update:model-value="v => setB('nullhoehe', v!)" /></label>
                <div class="field"><span>&nbsp;</span><button @click="nullAufGelaende">±0,00 auf Gelände setzen</button></div>
              </div>
              <table class="kv">
                <tr><td>Gelände unter dem Baukörper</td><td>{{ num(selMetrics.gelaende_min) }} bis {{ nhn(selMetrics.gelaende_max) }}</td></tr>
                <tr><td>Sockel (±0,00 über tiefstem Gelände)</td><td>{{ m(selMetrics.sockel) }}</td></tr>
                <tr><td>Wandhöhe</td><td>{{ m(selMetrics.wandhoehe) }}<span v-if="sel.wandhoehe !== null" class="muted"> (aus Geschossen {{ m(selMetrics.wandhoehe_aus_geschossen) }})</span></td></tr>
                <tr><td>Oberkante Wand</td><td>{{ nhn(selMetrics.oberkante_wand) }}<span v-if="selGrenze?.th != null" class="muted" :class="{ v: selMetrics.oberkante_wand > selGrenze.th + 0.005 }"> / zul. {{ num(selGrenze.th) }}</span></td></tr>
                <tr><td>{{ sel.dach.form !== 'flach' ? 'First (höchster Punkt)' : 'Höchster Punkt' }}</td><td>{{ nhn(selMetrics.first) }}<span v-if="selGrenze?.gh != null" class="muted" :class="{ v: selMetrics.first > selGrenze.gh + 0.005 }"> / zul. {{ num(selGrenze.gh) }}</span></td></tr>
                <tr v-if="selGrenze && selGrenze.luft !== null"><td>Bis zur maximalen Höhe</td>
                  <td :class="{ v: selGrenze.luft < -0.005 }">{{ selGrenze.luft >= -0.005 ? `noch ${m(selGrenze.luft)} Luft` : `${m(-selGrenze.luft)} zu hoch` }}</td></tr>
                <tr v-else-if="selGrenze?.offen"><td>Bis zur maximalen Höhe</td><td class="muted">nicht geprüft (Bezug fehlt)</td></tr>
                <tr v-else-if="selGrenze?.umgZuHoch != null"><td>Über dem höchsten Nachbarhaus (§ 34)</td>
                  <td :class="selGrenze.umg?.verstoss ? 'v' : 'p'">{{ m(selGrenze.umgZuHoch) }} höher als First {{ num(selGrenze.umg!.first) }}</td></tr>
                <tr><td>Grundfläche</td><td>{{ m2(selMetrics.grundflaeche, 2) }}</td></tr>
                <tr v-if="sel.typ === 'haupt'"><td>Vollgeschosse</td><td>{{ selMetrics.vollgeschosse }}<span v-if="selMetrics.vollgeschosse_offen" class="muted"> (+{{ selMetrics.vollgeschosse_offen }} nicht geprüft)</span></td></tr>
                <tr v-if="sel.typ === 'haupt'"><td>Geschossfläche (Vollgeschosse)</td><td>{{ m2(selMetrics.geschossflaeche, 2) }}</td></tr>
                <tr><td>Brutto-Rauminhalt</td><td>{{ num(selMetrics.bri, 1) }} m³</td></tr>
              </table>
            </section>

            <section v-if="sel && selWalls.length">
              <h2>Abstandsflächen {{ sel.name }}</h2>
              <table class="grid af">
                <thead><tr><th>Wand</th><th class="num">Länge</th><th class="num">H</th><th class="num">Tiefe</th><th class="num">vorhanden</th><th>Ergebnis</th></tr></thead>
                <tbody>
                  <tr v-for="w in selWalls" :key="w.wall" :class="'s-' + w.status" :title="w.rechenweg.join('\n')">
                    <td>{{ w.richtung }}</td><td class="num">{{ num(w.laenge) }}</td>
                    <td class="num">{{ w.privilegiert ? '–' : num(w.h) }}</td>
                    <td class="num">{{ w.privilegiert ? '–' : num(w.noetig) }}</td>
                    <td class="num">{{ w.vorhanden === null ? '–' : num(w.vorhanden) }}</td>
                    <td :class="w.status">{{ w.privilegiert && w.status === 'ok' ? 'Grenzbebauung' : ROLE_STATUS[w.status] }}</td>
                  </tr>
                </tbody>
              </table>
              <p class="muted small">Rechenweg: Maus über eine Zeile halten. Längen in m.</p>
            </section>

            <section v-if="result?.bestand.length">
              <h2>Bestand auf dem Grundstück</h2>
              <table class="grid af">
                <thead><tr><th>Gebäude</th><th class="num">Grundfl.</th><th class="num">H Traufe</th><th class="num">Geschosse</th><th>Abstandsflächen</th></tr></thead>
                <tbody>
                  <tr v-for="bb in result.bestand" :key="bb.id" class="nohl">
                    <td>{{ bb.name }}</td>
                    <td class="num">{{ m2(bb.grundflaeche, 1) }}</td>
                    <td class="num">{{ bb.hw === null ? '–' : num(bb.hw) }}</td>
                    <td class="num">{{ bb.geschosse }}</td>
                    <td :class="bb.ueberdeckt ? 'verstoss' : bb.zu_knapp ? 'nicht_geprueft' : 'ok'">{{ bb.ueberdeckt ? 'Überdeckung mit Entwurf' : bb.zu_knapp ? `${bb.zu_knapp} über die Grenze` : 'in Ordnung' }}</td>
                  </tr>
                </tbody>
              </table>
              <p class="muted small">Gebäude aus dem amtlichen 3D-Modell, die auf dem Grundstück bleiben. Abstandsflächen (in 3D blau) ab Traufe, Dach nicht angerechnet. Geschosse geschätzt mit {{ num(BESTAND_GESCHOSSHOEHE) }} m je Geschoss, sie zählen in GRZ und GFZ. Abriss: Gebäude im Umgebungsmodell ausblenden.</p>
            </section>

            <section v-if="result">
              <h2>Maß der Nutzung</h2>
              <table class="kv">
                <tr><td>Grundstücksfläche{{ project.data.grundstueck.flaeche_amtlich ? ' (amtlich)' : ' (aus Geometrie)' }}</td><td>{{ m2(result.mass.grundstueck, 0) }}</td></tr>
                <tr><td>Grundfläche Hauptgebäude</td><td>{{ m2(result.mass.gf_haupt, 1) }}</td></tr>
                <tr><td>Grundfläche Garagen, Nebenanlagen{{ result.mass.unterbauung > 0.05 ? ', Kellerunterbauung' : '' }}</td><td>{{ m2(result.mass.gf_neben, 1) }}</td></tr>
                <tr v-if="result.mass.unterbauung > 0.05"><td class="muted">davon Kellerunterbauung (§ 19 Abs. 4 BauNVO)</td><td>{{ m2(result.mass.unterbauung, 1) }}</td></tr>
                <tr><td>Geschossfläche</td><td>{{ m2(result.mass.geschossflaeche, 1) }}</td></tr>
                <template v-if="result.bestand.length">
                  <tr><td>Grundfläche Bestand (bleibt)</td><td>{{ m2(result.mass.bestand_gf, 1) }}</td></tr>
                  <tr><td>Geschossfläche Bestand (geschätzt)</td><td>{{ m2(result.mass.bestand_gfl, 1) }}</td></tr>
                </template>
                <tr><td>Brutto-Rauminhalt</td><td>{{ num(result.mass.bri, 0) }} m³</td></tr>
                <tr><td>GRZ{{ result.bestand.length ? ' (mit Bestand)' : '' }}</td><td>{{ num(result.mass.grz) }}<span class="muted"> / zul. {{ st.data.baurecht.grz_max === null ? 'nicht eingetragen' : num(st.data.baurecht.grz_max) }}</span></td></tr>
                <tr><td>GRZ mit Nebenanlagen</td><td>{{ num(result.mass.grz_neben) }}</td></tr>
                <tr><td>GFZ{{ result.bestand.length ? ' (mit Bestand)' : '' }}</td><td>{{ num(result.mass.gfz) }}<span class="muted"> / zul. {{ st.data.baurecht.gfz_max === null ? 'nicht eingetragen' : num(st.data.baurecht.gfz_max) }}</span></td></tr>
              </table>
            </section>
          </div>

          <!-- ===================== Baurecht ===================== -->
          <div v-else-if="tab === 'baurecht'" class="tabbody">
            <section>
              <h2>Rechtsgrundlage</h2>
              <p>{{ LAND[project.bundesland] ?? project.bundesland }}: {{ cfg ? `${cfg.paragraf}, ${cfg.stand}` : 'keine Regeln hinterlegt' }}</p>
              <p v-if="cfg && !cfg.abgeglichen" class="warn">Diese Regeln sind nicht mit dem aktuellen Gesetzestext abgeglichen. Ergebnisse gelten als nicht geprüft.</p>
              <p class="muted small">Leere Felder bedeuten: nicht geprüft. Die Prüfung zeigt dann keinen Verstoß, aber auch kein „in Ordnung“.</p>
            </section>
            <section>
              <h2>Gebiet und Gebäude</h2>
              <div class="form">
                <label class="field wide">Gebietstyp
                  <select :value="st.data.baurecht.gebietstyp" @change="setR('gebietstyp', ($event.target as HTMLSelectElement).value as Baurecht['gebietstyp'])">
                    <option v-for="[k, l] in GEBIET" :key="k" :value="k">{{ l }}</option>
                  </select></label>
                <label class="field">Gebäudeklasse
                  <select :value="st.data.baurecht.gebaeudeklasse ?? ''" @change="setR('gebaeudeklasse', ($event.target as HTMLSelectElement).value ? Number(($event.target as HTMLSelectElement).value) : null)">
                    <option value="">nicht festgelegt</option><option v-for="k in 5" :key="k" :value="k">GK {{ k }}</option>
                  </select></label>
                <label class="field check"><input type="checkbox" :checked="st.data.baurecht.wohngebaeude" @change="setR('wohngebaeude', ($event.target as HTMLInputElement).checked)" />Wohngebäude</label>
                <label class="field wide">Abweichende Tiefe aus Satzung / B-Plan (Faktor × H)
                  <NumField :model-value="st.data.baurecht.tiefe_satzung_faktor" nullable placeholder="keine" @update:model-value="v => setR('tiefe_satzung_faktor', v)" /></label>
              </div>
            </section>
            <section>
              <h2>Maß der baulichen Nutzung</h2>
              <div class="form">
                <label class="field">GRZ zulässig<NumField :model-value="st.data.baurecht.grz_max" nullable placeholder="nicht eingetragen" @update:model-value="v => setR('grz_max', v)" /></label>
                <label class="field">GFZ zulässig<NumField :model-value="st.data.baurecht.gfz_max" nullable placeholder="nicht eingetragen" @update:model-value="v => setR('gfz_max', v)" /></label>
                <label class="field">Vollgeschosse höchstens<NumField :model-value="st.data.baurecht.vollgeschosse_max" :digits="0" nullable placeholder="nicht eingetragen" @update:model-value="v => setR('vollgeschosse_max', v)" /></label>
                <span />
              </div>
            </section>
            <section>
              <h2>Maximale Bebauungshöhe</h2>
              <p class="muted small">Gilt für das Grundstück und damit für alle Varianten und alle Baukörper. Gebäudehöhe = höchster Punkt (First, Attika, Staffelgeschoss), Wandhöhe = Oberkante Wand.</p>
              <div class="form">
                <label class="field">Bezug
                  <select :value="hoehen.bezug" @change="setH('bezug', ($event.target as HTMLSelectElement).value as HoehenBezug)">
                    <option v-for="(l, k) in BEZUG_LABEL" :key="k" :value="k">{{ l }}</option>
                  </select></label>
                <span />
                <label class="field">Gebäudehöhe höchstens<NumField :model-value="hoehen.gh_max" :unit="hUnit" nullable placeholder="nicht eingetragen" @update:model-value="v => setH('gh_max', v)" /></label>
                <label class="field">Wandhöhe höchstens<NumField :model-value="hoehen.th_max" :unit="hUnit" nullable placeholder="nicht eingetragen" @update:model-value="v => setH('th_max', v)" /></label>
                <template v-if="hoehen.bezug === 'punkt'">
                  <label class="field">Höhe Bezugspunkt<NumField :model-value="hoehen.bezugshoehe" unit="m ü. NHN" nullable placeholder="fehlt" @update:model-value="v => setH('bezugshoehe', v)" /></label>
                  <div class="field"><span>&nbsp;</span><button title="Mittleres Gelände am Hauptgebäude übernehmen" @click="bezugAusGelaende">Gelände übernehmen</button></div>
                  <label class="field wide">Bezugspunkt laut Plan<input :value="hoehen.bezug_text" placeholder="z. B. Mitte Straßenachse vor dem Grundstück" @change="setH('bezug_text', ($event.target as HTMLInputElement).value)" /></label>
                </template>
              </div>
              <p class="muted small">Ohne Eintrag (kein Bebauungsplan) vergleicht die App mit dem höchsten Nachbarhaus im Umkreis. Nach § 34 BauGB muss sich der Bau in die Umgebung einfügen.</p>
              <div class="form">
                <label class="field">Höchstes Nachbarhaus
                  <select :value="hoehen.umgebung ?? 'hinweis'" @change="setH('umgebung', ($event.target as HTMLSelectElement).value as UmgebungsModus)">
                    <option v-for="(l, k) in UMGEBUNG_LABEL" :key="k" :value="k">{{ l }}</option>
                  </select></label>
                <label class="field">Umkreis um das Grundstück<NumField :model-value="hoehen.umgebung_radius ?? UMGEBUNG_RADIUS" unit="m" :digits="0" @update:model-value="v => setH('umgebung_radius', v ?? UMGEBUNG_RADIUS)" /></label>
              </div>
              <p v-if="result?.umgebung && hoehen.gh_max === null && hoehen.th_max === null" class="muted small">Höchstes Nachbarhaus im Umkreis: First {{ nhn(result.umgebung.first) }}{{ result.umgebung.adresse ? `, ${result.umgebung.adresse}` : '' }}.</p>
            </section>
            <section>
              <h2>Baugrenzen, Baulinien, Sperrflächen</h2>
              <div v-for="(l, k) in DRAW_LABEL" :key="k" class="shapes">
                <div class="row"><strong class="grow">{{ l }}n</strong>
                  <button :disabled="!scene || !!drawMode" @click="startDraw(k)">{{ l }} zeichnen</button></div>
                <ul>
                  <li v-for="(s, i) in st.data.baurecht[k]" :key="i"><span class="grow">{{ l }} {{ i + 1 }} · {{ s.length }} Punkte</span>
                    <button class="link" @click="removeShape(k, i)">Entfernen</button></li>
                  <li v-if="!st.data.baurecht[k].length" class="muted">keine</li>
                </ul>
              </div>
            </section>
          </div>

          <!-- ===================== Daten ===================== -->
          <div v-else class="tabbody">
            <section v-if="scene">
              <h2>Geodaten</h2>
              <p class="muted small">Abgerufen am {{ datum(scene.erstellt) }}</p>
              <table class="grid">
                <thead><tr><th>Quelle</th><th>Lizenz</th></tr></thead>
                <tbody><tr v-for="q in scene.quellen" :key="q.titel"><td>{{ q.titel }}<br /><span class="muted">{{ q.vermerk }}</span></td><td>{{ q.lizenz }}</td></tr></tbody>
              </table>
              <p v-if="scene.nutzung === null" class="warn small">Nutzung (ALKIS) nicht geladen: öffentliche Flächen unbekannt, Abstandsflächen über die Grenze hinaus gelten als nicht geprüft.</p>
              <RouterLink to="/umgebungsmodell"><button>Im Umgebungsmodell neu laden</button></RouterLink>
            </section>
            <section v-if="cfg">
              <h2>Prüfregeln</h2>
              <table class="kv">
                <tr><td>Grundlage</td><td>{{ cfg.paragraf }}</td></tr>
                <tr><td>Fassung</td><td>{{ cfg.stand }}</td></tr>
                <tr><td>Abgeglichen</td><td>{{ cfg.abgeglichen ? 'ja' : 'nein' }}</td></tr>
                <tr><td>Mindesttiefe</td><td>{{ m(cfg.mindesttiefe) }}</td></tr>
                <tr><td>Grenzbebauung</td><td>bis {{ m(cfg.grenzbebauung.max_mittlere_wandhoehe) }} mittl. Wandhöhe, {{ m(cfg.grenzbebauung.max_laenge_je_grenze) }} je Grenze, {{ m(cfg.grenzbebauung.max_laenge_gesamt) }} gesamt</td></tr>
              </table>
              <p class="muted small">Quelle: {{ cfg.quelle }}</p>
            </section>
          </div>
        </aside>
      </div>
    </template>
  </div>
</template>

<style scoped>
.tool { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.bar { display: flex; align-items: center; gap: 6px; padding: 5px 8px; border-bottom: 1px solid #000; }
.bar button { padding: 3px 9px; }
.bar button.on { background: #000; color: #fff; }
.variants { display: inline-flex; border: 1px solid #000; }
.variants button { border: none; border-right: 1px solid #000; }
.variants button:last-child { border-right: none; }
.sep { width: 1px; height: 20px; background: var(--line); margin: 0 4px; }
.save { font-size: 11px; color: var(--muted); margin-left: 6px; }
.save.fehler { color: var(--violation); }
.confirm { display: inline-flex; gap: 4px; align-items: center; }
.main { flex: 1; display: grid; min-height: 0; }
.viewarea { position: relative; min-width: 0; min-height: 0; }
.empty { display: flex; flex-direction: column; height: 100%; align-items: center; justify-content: center; gap: 8px; }
.help, .drawhint { position: absolute; left: 8px; top: 38px; background: rgba(255,255,255,.92); border: 1px solid var(--line); padding: 4px 8px;
  font-size: 11px; z-index: 3; }
.drawhint { border-color: #1565c0; display: flex; gap: 8px; align-items: center; }
.drawhint button { padding: 1px 8px; }
.legend .sw.bs { background: #8fb3d9; }
.legend { position: absolute; left: 8px; bottom: 8px; background: rgba(255,255,255,.92); border: 1px solid var(--line); padding: 3px 8px;
  font-size: 11px; display: flex; align-items: center; gap: 4px; z-index: 3; }
.sw { display: inline-block; width: 12px; height: 9px; margin-left: 8px; }
.sw:first-child { margin-left: 0; }
.sw.af { background: #8bd17c; } .sw.v { background: var(--violation); } .sw.p { background: var(--check); }
.sw.line { height: 3px; background: #000; } .sw.bg { height: 0; border-top: 2px dashed #1565c0; }
.schnitt { overflow: hidden; min-width: 0; min-height: 0; }
.viewarea { display: flex; flex-direction: column; }
.layerbar { display: flex; gap: 12px; padding: 5px 8px; border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.layerbar .check { display: flex; align-items: center; gap: 4px; font-size: 11px; }
.viewarea > .v3d { flex: 1; min-height: 0; height: auto; }
.pad { padding: 10px; }
.splitter { cursor: col-resize; background: #fff; border-left: 1px solid #000; }
.splitter:hover { background: var(--bg-soft); }
.props { overflow: auto; min-width: 0; display: flex; flex-direction: column; }
.result { padding: 10px 12px; border-bottom: 1px solid #000; display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
.result.bad strong { color: var(--violation); }
.findings { margin: 0; padding-left: 16px; font-size: 11px; }
.findings li.v { color: var(--violation); }
.kv .v { color: var(--violation); }
.kv .p { color: #b36200; }
.tabs { display: flex; border-bottom: 1px solid #000; }
.tabs button { flex: 1; border: none; border-right: 1px solid var(--line); padding: 6px; }
.tabs button:last-child { border-right: none; }
.tabs button.on { background: #000; color: #fff; }
.tabbody section { padding: 10px 12px; border-bottom: 1px solid var(--line); display: flex; flex-direction: column; gap: 6px; }
.tabbody h3 { font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin-top: 6px; }
.form { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 10px; align-items: end; }
.form .wide { grid-column: 1 / -1; }
.gl { margin-top: 6px; font-size: 11px; }
.gl td { padding: 2px 3px; vertical-align: middle; }
.gl tr.nohl { cursor: default; }
.gl input.nm { width: 58px; }
.gl :deep(input) { width: 46px; text-align: right; }
.gl input.nm { text-align: left; }
.gl td.art { color: var(--muted); white-space: nowrap; }
.gl td.p { color: #b36200; font-weight: 600; }
.gl td.btns { white-space: nowrap; text-align: right; }
.gbtn button { white-space: nowrap; }
.form4 { grid-template-columns: repeat(4, 1fr); }
.vgbox { display: flex; flex-direction: column; gap: 3px; font-size: 12px; border: 1px solid var(--line); border-left: 4px solid var(--ok, #4f9a42); padding: 6px 8px; margin: 6px 0; }
.vgbox.v { border-left-color: var(--violation); }
.vgbox.v strong { color: var(--violation); }
.vgbar { position: relative; height: 6px; background: #eee; }
.vgbar .fill { position: absolute; left: 0; top: 0; bottom: 0; background: #888; }
.vgbox.v .vgbar .fill { background: var(--violation); }
.vgbar .mark { position: absolute; top: -3px; bottom: -3px; width: 2px; background: #000; }
.calc { padding: 6px 0; font-size: 13px; color: var(--text); font-variant-numeric: tabular-nums; }
div.field { display: flex; flex-direction: column; gap: 3px; font-size: 11px; color: var(--muted); }
div.field.wide { font-size: 12px; color: var(--text); gap: 6px; }
div.field > button { align-self: flex-start; }
.gl button.mini { padding: 0 4px; font-size: 11px; min-width: 0; }
.field.check { flex-direction: row; align-items: center; gap: 6px; color: var(--text); font-size: 12px; }
.field.check input { width: auto; }
.actions { margin-top: 4px; }
.kv { border-collapse: collapse; width: 100%; }
.kv td { border-bottom: 1px solid var(--line); padding: 3px 0; vertical-align: top; }
.kv td:last-child { text-align: right; font-variant-numeric: tabular-nums; padding-left: 8px; }
.af td.verstoss { color: var(--violation); font-weight: 600; }
.af tr.s-verstoss td { color: var(--violation); }
.af td.nicht_geprueft { color: var(--check); }
.af tbody tr { cursor: help; }
.small { font-size: 11px; margin: 0; }
.warn { color: var(--check); }
.shapes ul { list-style: none; padding: 0; margin: 4px 0 8px; }
.shapes li { display: flex; gap: 6px; padding: 2px 0; border-bottom: 1px solid var(--line); }
p { margin: 0; }
</style>
