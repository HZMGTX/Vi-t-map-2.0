import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'
import type { Route } from '@/providers/types'

/**
 * Draws routes on the map.
 *
 * Each route is rendered as two stacked lines — a dark casing beneath a
 * coloured fill — which is what makes a route legible over both pale streets
 * and dark satellite-style basemaps. Alternatives render underneath in grey so
 * the chosen route always reads as primary.
 */

const SOURCE_ALTERNATIVES = 'vm-routes-alt'
const SOURCE_ACTIVE = 'vm-route-active'

const LAYERS = [
  'vm-alt-casing',
  'vm-alt-line',
  'vm-active-casing',
  'vm-active-line',
] as const

function emptyCollection(): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: [] }
}

export function ensureRouteLayers(map: MapLibreMap): void {
  if (!map.getSource(SOURCE_ALTERNATIVES)) {
    map.addSource(SOURCE_ALTERNATIVES, { type: 'geojson', data: emptyCollection() })
  }
  if (!map.getSource(SOURCE_ACTIVE)) {
    map.addSource(SOURCE_ACTIVE, { type: 'geojson', data: emptyCollection() })
  }

  if (!map.getLayer('vm-alt-casing')) {
    map.addLayer({
      id: 'vm-alt-casing',
      type: 'line',
      source: SOURCE_ALTERNATIVES,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#1f2937', 'line-width': 9, 'line-opacity': 0.45 },
    })
  }
  if (!map.getLayer('vm-alt-line')) {
    map.addLayer({
      id: 'vm-alt-line',
      type: 'line',
      source: SOURCE_ALTERNATIVES,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#94a3b8', 'line-width': 5.5, 'line-opacity': 0.9 },
    })
  }
  if (!map.getLayer('vm-active-casing')) {
    map.addLayer({
      id: 'vm-active-casing',
      type: 'line',
      source: SOURCE_ACTIVE,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#0b3d91', 'line-width': 12 },
    })
  }
  if (!map.getLayer('vm-active-line')) {
    map.addLayer({
      id: 'vm-active-line',
      type: 'line',
      source: SOURCE_ACTIVE,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#2f80ff', 'line-width': 7 },
    })
  }
}

export function setRoutes(map: MapLibreMap, routes: Route[], activeId: string | null): void {
  ensureRouteLayers(map)

  const active = routes.find((r) => r.id === activeId) ?? routes[0] ?? null
  const alternatives = routes.filter((r) => r.id !== active?.id)

  const toFeature = (r: Route): GeoJSON.Feature => ({
    type: 'Feature',
    geometry: r.geometry,
    properties: { id: r.id },
  })

  const altSource = map.getSource(SOURCE_ALTERNATIVES) as GeoJSONSource | undefined
  altSource?.setData({ type: 'FeatureCollection', features: alternatives.map(toFeature) })

  const activeSource = map.getSource(SOURCE_ACTIVE) as GeoJSONSource | undefined
  activeSource?.setData({
    type: 'FeatureCollection',
    features: active ? [toFeature(active)] : [],
  })
}

export function clearRoutes(map: MapLibreMap): void {
  for (const source of [SOURCE_ALTERNATIVES, SOURCE_ACTIVE]) {
    const s = map.getSource(source) as GeoJSONSource | undefined
    s?.setData(emptyCollection())
  }
}

export function removeRouteLayers(map: MapLibreMap): void {
  for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id)
  for (const id of [SOURCE_ALTERNATIVES, SOURCE_ACTIVE]) {
    if (map.getSource(id)) map.removeSource(id)
  }
}

/** Fit the camera to a route with room for the guidance chrome. */
export function fitRoute(map: MapLibreMap, route: Route): void {
  const coords = route.geometry.coordinates
  if (coords.length === 0) return

  let minLng = Infinity
  let minLat = Infinity
  let maxLng = -Infinity
  let maxLat = -Infinity

  for (const c of coords) {
    const lng = c[0] as number
    const lat = c[1] as number
    if (lng < minLng) minLng = lng
    if (lat < minLat) minLat = lat
    if (lng > maxLng) maxLng = lng
    if (lat > maxLat) maxLat = lat
  }

  map.fitBounds(
    [
      [minLng, minLat],
      [maxLng, maxLat],
    ],
    // Generous bottom padding so the route isn't hidden behind the trip sheet.
    { padding: { top: 90, bottom: 260, left: 60, right: 60 }, duration: 800 },
  )
}
