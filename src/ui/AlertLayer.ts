import type { GeoJSONSource, Map as MapLibreMap } from 'maplibre-gl'
import type { Alert } from '@/alerts/types'

/**
 * Alert pins on the map.
 *
 * Only alerts already filtered to the vehicle's vicinity are fed in, rather
 * than the whole national database. Pushing ~7,000 features at the GPU on every
 * tick would cost far more than it shows — the driver can only act on what is
 * within a kilometre or so anyway.
 *
 * Confidence drives opacity, so an unconfirmed community report is visibly
 * weaker than a corroborated one instead of looking equally authoritative.
 */

const SOURCE = 'vm-alerts'
const LAYER_HALO = 'vm-alerts-halo'
const LAYER_DOT = 'vm-alerts-dot'

const COLOURS: Record<string, string> = {
  speed_camera: '#dc2626',
  red_light_camera: '#ea580c',
  mobile_check: '#7c3aed',
  railway_crossing: '#0891b2',
  tunnel: '#475569',
  school_zone: '#ca8a04',
  residential_zone: '#65a30d',
  no_overtaking: '#be123c',
  accident_blackspot: '#f59e0b',
  toll_gate: '#0d9488',
  speed_limit: '#64748b',
}

function empty(): GeoJSON.FeatureCollection {
  return { type: 'FeatureCollection', features: [] }
}

export function ensureAlertLayers(map: MapLibreMap): void {
  if (!map.getSource(SOURCE)) {
    map.addSource(SOURCE, { type: 'geojson', data: empty() })
  }

  if (!map.getLayer(LAYER_HALO)) {
    map.addLayer({
      id: LAYER_HALO,
      type: 'circle',
      source: SOURCE,
      paint: {
        'circle-radius': 13,
        'circle-color': ['get', 'colour'],
        'circle-opacity': ['*', 0.18, ['get', 'confidence']],
      },
    })
  }

  if (!map.getLayer(LAYER_DOT)) {
    map.addLayer({
      id: LAYER_DOT,
      type: 'circle',
      source: SOURCE,
      paint: {
        'circle-radius': 6,
        'circle-color': ['get', 'colour'],
        // Never fully transparent: a faint pin still has to be seen.
        'circle-opacity': ['+', 0.45, ['*', 0.55, ['get', 'confidence']]],
        'circle-stroke-width': 2,
        'circle-stroke-color': '#ffffff',
      },
    })
  }
}

export function setAlerts(map: MapLibreMap, alerts: Alert[]): void {
  ensureAlertLayers(map)

  const source = map.getSource(SOURCE) as GeoJSONSource | undefined
  source?.setData({
    type: 'FeatureCollection',
    features: alerts.map((a) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [a.position.lng, a.position.lat] },
      properties: {
        id: a.id,
        kind: a.kind,
        colour: COLOURS[a.kind] ?? '#dc2626',
        confidence: a.confidence,
        source: a.source,
      },
    })),
  })
}

export function clearAlerts(map: MapLibreMap): void {
  const source = map.getSource(SOURCE) as GeoJSONSource | undefined
  source?.setData(empty())
}
