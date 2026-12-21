<script setup lang="ts">
// Karte (Leaflet). Kacheln kommen über das Backend, nie direkt von den Diensten.
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { latLngToUtm, utmToLatLng } from '../../geo'
import type { Scene } from '../../stores/umgebung'

const props = defineProps<{
  land: string
  center: [number, number] | null          // UTM
  bbox: [number, number, number, number] | null
  parcel: GeoJSON.Geometry | null           // UTM
  luftbild: boolean
  drawing: boolean
  scene: Scene | null
  hidden: string[]
  lineDraw?: boolean                         // Schnittlinie zeichnen
  line?: [[number, number], [number, number]] | null   // UTM, Blick nach links von A nach B
}>()
const emit = defineEmits<{ (e: 'bbox', b: [number, number, number, number]): void; (e: 'drawn'): void
  (e: 'line', l: [[number, number], [number, number]]): void }>()

const el = ref<HTMLDivElement>()
let map: L.Map
let dop: L.TileLayer
const rect = L.rectangle([[0, 0], [0, 0]], { color: '#000', weight: 1.5, fill: false, dashArray: '6 4' })
const parcelLayer = L.layerGroup()
const hiddenLayer = L.layerGroup()
const attribution = ref({ basemap: '', luftbild: '' })

function utmPolyToLatLngs(rings: number[][][]): L.LatLngExpression[][] {
  return rings.map(r => r.map(([e, n]) => utmToLatLng(e, n)))
}

function drawParcel() {
  parcelLayer.clearLayers()
  const g = props.parcel
  if (!g) return
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []
  for (const p of polys as number[][][][]) L.polygon(utmPolyToLatLngs(p), { color: '#000', weight: 2, fillOpacity: 0.05 }).addTo(parcelLayer)
}

function drawBbox() {
  if (!props.bbox) { rect.remove(); return }
  const [e0, n0, e1, n1] = props.bbox
  rect.setBounds(L.latLngBounds(utmToLatLng(e0, n0), utmToLatLng(e1, n1)))
  rect.addTo(map)
}

function drawHidden() {
  hiddenLayer.clearLayers()
  const s = props.scene
  if (!s) return
  for (const b of s.gebaeude) {
    if (!props.hidden.includes(b.id) || !b.umring) continue
    const ll = b.umring.map(([x, y]) => utmToLatLng(x + s.nullpunkt.E, y + s.nullpunkt.N))
    L.polygon(ll, { color: '#b58900', weight: 1.5, fillColor: '#ffd700', fillOpacity: 0.6 })
      .bindTooltip(`ausgeblendet: ${b.adresse || b.funktion || b.id}`).addTo(hiddenLayer)
  }
}

// ---- Schnittlinie
const lineLayer = L.layerGroup()
function drawLine() {
  lineLayer.clearLayers()
  const l = props.line
  if (!l) return
  const [a, b] = l, len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const v = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len], k = Math.min(8, len / 6)
  const style = { color: '#000', weight: 2.5, dashArray: '14 4 3 4' }
  L.polyline([utmToLatLng(...a), utmToLatLng(...b)], style).addTo(lineLayer)
  // Blickrichtung an beiden Enden
  for (const [p, t] of [[a, 'A'], [b, 'A′']] as const) {
    L.polyline([utmToLatLng(...p), utmToLatLng(p[0] + v[0] * k, p[1] + v[1] * k)], { color: '#000', weight: 3 }).addTo(lineLayer)
    L.marker(utmToLatLng(p[0] - v[0] * 3, p[1] - v[1] * 3), { icon: L.divIcon({ className: 'schnitt-label', html: t, iconSize: [24, 14] }) }).addTo(lineLayer)
  }
}

// ---- Rechteck aufziehen, Linie zeichnen
let start: L.LatLng | null = null
const temp = L.rectangle([[0, 0], [0, 0]], { color: '#000', weight: 1, fillOpacity: 0.05 })
const tempLine = L.polyline([], { color: '#000', weight: 2, dashArray: '6 4' })
function onDown(e: L.LeafletMouseEvent) { if (!props.drawing && !props.lineDraw) return; start = e.latlng; map.dragging.disable() }
function onMove(e: L.LeafletMouseEvent) {
  if (!start) return
  if (props.lineDraw) {
    const a = latLngToUtm(start.lat, start.lng), b = latLngToUtm(e.latlng.lat, e.latlng.lng)
    tempLine.setLatLngs([start, e.latlng]).addTo(map)
    tempLine.bindTooltip(`${Math.hypot(b[0] - a[0], b[1] - a[1]).toFixed(0)} m`, { permanent: true }).openTooltip(e.latlng)
    return
  }
  temp.setBounds(L.latLngBounds(start, e.latlng)).addTo(map)
  const a = latLngToUtm(start.lat, start.lng), b = latLngToUtm(e.latlng.lat, e.latlng.lng)
  temp.bindTooltip(`${Math.abs(b[0] - a[0]).toFixed(0)} × ${Math.abs(b[1] - a[1]).toFixed(0)} m`, { permanent: true }).openTooltip()
}
function onUp(e: L.LeafletMouseEvent) {
  if (!start) return
  const a = latLngToUtm(start.lat, start.lng), b = latLngToUtm(e.latlng.lat, e.latlng.lng)
  start = null; temp.remove(); tempLine.remove(); map.dragging.enable()
  if (props.lineDraw) {
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 5) emit('line', [a, b])
    emit('drawn')
    return
  }
  emit('bbox', [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])])
  emit('drawn')
}

function centerUtm(): [number, number] {
  const c = map.getCenter()
  return latLngToUtm(c.lat, c.lng)
}
function flyTo(e: number, n: number, zoom = 17) { map.setView(utmToLatLng(e, n), zoom) }
defineExpose({ centerUtm, flyTo })

onMounted(async () => {
  map = L.map(el.value!, { zoomControl: true, maxZoom: 21, attributionControl: true })
  L.tileLayer('/api/tiles/basemap/grau/{z}/{x}/{y}.png', { maxNativeZoom: 19, maxZoom: 21 }).addTo(map)
  dop = L.tileLayer(`/api/tiles/dop/${props.land}/{z}/{x}/{y}.jpg`, { minZoom: 14, maxZoom: 21, maxNativeZoom: 20 })
  parcelLayer.addTo(map); hiddenLayer.addTo(map); lineLayer.addTo(map)
  map.on('mousedown', onDown); map.on('mousemove', onMove); map.on('mouseup', onUp)
  if (props.center) flyTo(...props.center)
  else map.setView([51.0, 7.5], 8)
  drawParcel(); drawBbox(); drawHidden(); drawLine()
  try {
    attribution.value = await (await fetch(`/api/kartenvermerk/${props.land}`)).json()
    map.attributionControl.setPrefix(false).addAttribution(attribution.value.basemap)
  } catch { /* Vermerk folgt beim nächsten Laden */ }
  if (props.luftbild) dop.addTo(map)
})
onBeforeUnmount(() => map?.remove())

watch(() => props.luftbild, v => {
  if (v) { dop.addTo(map); map.attributionControl.addAttribution(attribution.value.luftbild) }
  else { dop.remove(); map.attributionControl.removeAttribution(attribution.value.luftbild) }
})
watch(() => props.land, l => dop?.setUrl(`/api/tiles/dop/${l}/{z}/{x}/{y}.jpg`))
watch(() => props.center, c => { if (c) flyTo(...c) })
watch(() => props.parcel, drawParcel)
watch(() => props.bbox, drawBbox)
watch(() => [props.scene, props.hidden], drawHidden)
watch(() => [props.drawing, props.lineDraw], () => { el.value!.style.cursor = props.drawing || props.lineDraw ? 'crosshair' : '' })
watch(() => props.line, drawLine)
</script>

<template><div ref="el" class="map"></div></template>

<style scoped>
.map { width: 100%; height: 100%; background: #eee; }
:deep(.schnitt-label) { font: 700 12px Helvetica, Arial, sans-serif; color: #000; text-align: center; text-shadow: 0 0 3px #fff, 0 0 3px #fff; }
</style>
