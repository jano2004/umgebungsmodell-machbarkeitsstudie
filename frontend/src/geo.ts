import proj4 from 'proj4'

proj4.defs('EPSG:25832', '+proj=utm +zone=32 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs +type=crs')

/** EPSG:25832 -> [lat, lon] für Leaflet */
export function utmToLatLng(e: number, n: number): [number, number] {
  const [lon, lat] = proj4('EPSG:25832', 'EPSG:4326', [e, n])
  return [lat, lon]
}
/** [lat, lon] -> EPSG:25832 [E, N] */
export function latLngToUtm(lat: number, lon: number): [number, number] {
  return proj4('EPSG:4326', 'EPSG:25832', [lon, lat]) as [number, number]
}
export function decodeF32(b64: string): Float32Array {
  if (!b64) return new Float32Array()
  const bin = atob(b64)
  const buf = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i)
  return new Float32Array(buf.buffer)
}
