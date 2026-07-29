import type { Map as MapLibreMap } from 'maplibre-gl'

/**
 * 3D buildings.
 *
 * The base style ships a serviceable extrusion layer — one flat grey, 80%
 * opacity, popping in abruptly at zoom 14. This replaces it with something that
 * actually reads as a city:
 *
 *  - **Height-graded colour.** A single grey makes a dense district look like a
 *    slab. Grading from warm low-rise through to cool towers lets you read the
 *    skyline's shape at a glance, which is the whole point of tilting the map.
 *  - **Vertical gradient.** Walls darken toward the ground, which is what gives
 *    the extrusions apparent depth rather than looking like flat cutouts.
 *  - **Smooth emergence.** Height and opacity interpolate over a zoom range
 *    instead of snapping on, so zooming in feels continuous rather than jumpy.
 *  - **Starts earlier.** Extrusions begin at zoom 15 rather than waiting until
 *    the street is filling the screen.
 *
 * OpenMapTiles gives `render_height` and `render_min_height` per building;
 * `render_min_height` is what makes building parts (a tower on a podium) stack
 * correctly instead of all starting from the ground.
 */

export const BUILDINGS_LAYER = 'vm-buildings-3d'

/** Layer ids in the base style that we take over from. */
const BASE_BUILDING_LAYERS = ['building-3d', 'building-top', 'building']

/** Height bands, in metres, and their colours. */
const DAY_RAMP: [number, string][] = [
  [0, '#e8e0d5'],
  [8, '#dcd3c6'],
  [16, '#cbc4bb'],
  [30, '#b9bcc0'],
  [60, '#a3aec0'],
  [120, '#8b9db8'],
  [250, '#7489ad'],
]

/**
 * Deliberately much darker than the day ramp, and compressed into a narrow
 * range. A wall of brightly lit extrusions at night reflects off the windscreen
 * and wrecks the driver's dark adaptation — the map has to stay readable
 * without becoming a light source.
 */
const NIGHT_RAMP: [number, string][] = [
  [0, '#161d2e'],
  [8, '#1a2235'],
  [16, '#1f283f'],
  [30, '#243049'],
  [60, '#2a3754'],
  [120, '#303f60'],
  [250, '#37476d'],
]

function colourExpression(ramp: [number, string][]): unknown {
  const stops: unknown[] = ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 3]]
  for (const [height, colour] of ramp) stops.push(height, colour)
  return stops
}

export function addBuildings(map: MapLibreMap, theme: 'day' | 'night'): void {
  // The style may not expose a building source at all (e.g. the raster
  // fallback), in which case there is nothing to extrude.
  const style = map.getStyle()
  const hasBuildingSource = style.layers?.some(
    (l) => 'source-layer' in l && l['source-layer'] === 'building',
  )
  if (!hasBuildingSource) return

  const sourceLayerOwner = style.layers?.find(
    (l) => 'source-layer' in l && l['source-layer'] === 'building',
  )
  const source = sourceLayerOwner && 'source' in sourceLayerOwner ? sourceLayerOwner.source : null
  if (!source || typeof source !== 'string') return

  // Hide the base style's own building layers so ours isn't drawn on top of a
  // duplicate, which would z-fight and double the opacity.
  for (const id of BASE_BUILDING_LAYERS) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none')
  }

  if (map.getLayer(BUILDINGS_LAYER)) map.removeLayer(BUILDINGS_LAYER)

  const ramp = theme === 'night' ? NIGHT_RAMP : DAY_RAMP

  map.addLayer({
    id: BUILDINGS_LAYER,
    type: 'fill-extrusion',
    source,
    'source-layer': 'building',
    minzoom: 14,
    paint: {
      'fill-extrusion-color': colourExpression(ramp) as never,
      // Grow from flat to full height across a zoom step so buildings rise into
      // view instead of appearing all at once.
      'fill-extrusion-height': [
        'interpolate',
        ['linear'],
        ['zoom'],
        14.5,
        0,
        16,
        ['coalesce', ['get', 'render_height'], 3],
      ] as never,
      'fill-extrusion-base': [
        'interpolate',
        ['linear'],
        ['zoom'],
        14.5,
        0,
        16,
        ['coalesce', ['get', 'render_min_height'], 0],
      ] as never,
      'fill-extrusion-opacity': [
        'interpolate',
        ['linear'],
        ['zoom'],
        14.5,
        0,
        15.5,
        theme === 'night' ? 0.9 : 0.92,
      ] as never,
      // Shades walls toward the ground — this is what sells the depth.
      'fill-extrusion-vertical-gradient': true,
    },
  })
}

export function removeBuildings(map: MapLibreMap): void {
  if (map.getLayer(BUILDINGS_LAYER)) map.removeLayer(BUILDINGS_LAYER)
  for (const id of BASE_BUILDING_LAYERS) {
    if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'visible')
  }
}

/** What a tapped building is, for the inspector popup. */
export interface BuildingInfo {
  name: string | null
  heightMeters: number | null
  minHeightMeters: number | null
  /** Estimated storeys, at roughly 3.2 m each. */
  floors: number | null
}

export function buildingAt(map: MapLibreMap, point: { x: number; y: number }): BuildingInfo | null {
  if (!map.getLayer(BUILDINGS_LAYER)) return null

  // Query a small box rather than a single pixel — hitting a thin roof edge
  // exactly is hard on a touchscreen, let alone in a moving vehicle.
  const pad = 4
  const features = map.queryRenderedFeatures(
    [
      [point.x - pad, point.y - pad],
      [point.x + pad, point.y + pad],
    ],
    { layers: [BUILDINGS_LAYER] },
  )
  const feature = features[0]
  if (!feature) return null

  const props = feature.properties ?? {}
  const height = typeof props.render_height === 'number' ? props.render_height : null
  const minHeight = typeof props.render_min_height === 'number' ? props.render_min_height : null

  return {
    name: typeof props.name === 'string' ? props.name : null,
    heightMeters: height,
    minHeightMeters: minHeight,
    floors: height !== null && height > 0 ? Math.max(1, Math.round(height / 3.2)) : null,
  }
}
