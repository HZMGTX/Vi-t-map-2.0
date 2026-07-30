import type {
  LngLat,
  Maneuver,
  ManeuverModifier,
  ManeuverType,
  Place,
  ProviderBundle,
  Route,
  RouteProfile,
  RouteRequest,
  RoutingProvider,
  SearchProvider,
  Suggestion,
  TileProvider,
} from '../types'
import { decodePolyline, haversineMeters, toPositions } from '@/lib/geo'
import { requireKey as requireSharedKey } from '../keys'

/**
 * Vietmap (maps.vietmap.vn) implementation.
 *
 * Activated with VITE_MAP_PROVIDER=vietmap + VITE_VIETMAP_API_KEY. Everything
 * behind the same four interfaces as the open stack, so switching providers
 * changes no consumer code.
 *
 * Vietmap's routing service is GraphHopper-derived, so its instruction shape
 * (`paths[].instructions[]` with a numeric `sign` and an `interval` pair) is
 * quite different from Valhalla's. Normalising both into our own `Maneuver` is
 * exactly the job this layer exists to do.
 *
 * Note their API key must not be treated as a secret in a pure client build —
 * anything shipped to a browser is public. For production, proxy these calls
 * through a backend and restrict the key by referrer.
 */

const BASE = 'https://maps.vietmap.vn/api'

/** GraphHopper `sign` → our (type, modifier). */
const SIGN_TABLE: Record<number, { type: ManeuverType; modifier: ManeuverModifier }> = {
  [-98]: { type: 'uturn', modifier: 'uturn' },
  [-8]: { type: 'uturn', modifier: 'uturn' },
  [-7]: { type: 'keep', modifier: 'left' },
  [-3]: { type: 'turn', modifier: 'sharp-left' },
  [-2]: { type: 'turn', modifier: 'left' },
  [-1]: { type: 'turn', modifier: 'slight-left' },
  0: { type: 'continue', modifier: 'straight' },
  1: { type: 'turn', modifier: 'slight-right' },
  2: { type: 'turn', modifier: 'right' },
  3: { type: 'turn', modifier: 'sharp-right' },
  4: { type: 'arrive', modifier: null },
  5: { type: 'continue', modifier: null },
  6: { type: 'roundabout', modifier: null },
  7: { type: 'keep', modifier: 'right' },
  8: { type: 'uturn', modifier: 'uturn' },
}

const VEHICLE: Record<RouteProfile, string> = {
  car: 'car',
  motorbike: 'motorcycle',
  truck: 'truck',
  container: 'container',
  foot: 'foot',
  bicycle: 'bike',
}

/**
 * Read through the shared key store rather than the build environment directly,
 * so a key pasted into Settings takes effect without a rebuild.
 */
function requireKey(): string {
  return requireSharedKey('vietmap')
}

// ---------------------------------------------------------------------------
// Tiles
// ---------------------------------------------------------------------------

export const vietmapTileProvider: TileProvider = {
  id: 'vietmap-tiles',
  attribution: '© <a href="https://maps.vietmap.vn">VietMap</a>',
  getStyle(theme) {
    const style = theme === 'night' ? 'dark' : 'light'
    return `${BASE}/maps/${style}/styles.json?apikey=${requireKey()}`
  },
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

interface VietmapPlaceRow {
  ref_id?: string
  display?: string
  name?: string
  address?: string
  lat?: number
  lng?: number
  categories?: string[]
  distance?: number
}

function rowToSuggestion(r: VietmapPlaceRow, i: number): Suggestion {
  const position =
    typeof r.lat === 'number' && typeof r.lng === 'number' ? { lng: r.lng, lat: r.lat } : null
  return {
    id: r.ref_id ?? `vietmap:${i}`,
    label: r.name ?? r.display ?? '',
    subLabel: r.address ?? '',
    position,
    // Vietmap's autocomplete returns a ref_id that must be resolved via
    // /place/v4 to obtain coordinates — hence the two-step detail() call.
    refId: r.ref_id ?? null,
    distanceMeters: typeof r.distance === 'number' ? Math.round(r.distance) : null,
    category: r.categories?.[0] ?? null,
  }
}

function rowToPlace(r: VietmapPlaceRow, fallbackId: string): Place | null {
  if (typeof r.lat !== 'number' || typeof r.lng !== 'number') return null
  return {
    id: r.ref_id ?? fallbackId,
    name: r.name ?? r.display ?? '',
    address: r.address ?? '',
    position: { lng: r.lng, lat: r.lat },
    category: r.categories?.[0] ?? null,
  }
}

async function getJson<T>(path: string, params: Record<string, string>, signal?: AbortSignal) {
  const url = new URL(`${BASE}${path}`)
  url.searchParams.set('apikey', requireKey())
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)

  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`Vietmap ${path} ${res.status}`)
  return (await res.json()) as T
}

export const vietmapSearchProvider: SearchProvider = {
  id: 'vietmap-search',

  async autocomplete(query, near, signal) {
    const q = query.trim()
    if (q.length < 2) return []
    const params: Record<string, string> = { text: q }
    if (near) params.focus = `${near.lat},${near.lng}`
    const rows = await getJson<VietmapPlaceRow[]>('/autocomplete/v4', params, signal)
    return (rows ?? []).map(rowToSuggestion)
  },

  async geocode(query, near, signal) {
    const params: Record<string, string> = { text: query.trim() }
    if (near) params.focus = `${near.lat},${near.lng}`
    const rows = await getJson<VietmapPlaceRow[]>('/geocode/v4', params, signal)
    return (rows ?? [])
      .map((r, i) => rowToPlace(r, `vietmap:geocode:${i}`))
      .filter((p): p is Place => p !== null)
  },

  async reverse(position, signal) {
    const rows = await getJson<VietmapPlaceRow[]>(
      '/reverse/v4',
      { lat: position.lat.toFixed(6), lng: position.lng.toFixed(6) },
      signal,
    )
    const first = rows?.[0]
    return first ? rowToPlace(first, 'vietmap:reverse') : null
  },

  async detail(suggestion, signal) {
    if (!suggestion.refId) {
      return suggestion.position
        ? {
            id: suggestion.id,
            name: suggestion.label,
            address: suggestion.subLabel,
            position: suggestion.position,
            category: suggestion.category,
          }
        : null
    }
    const row = await getJson<VietmapPlaceRow>('/place/v4', { refid: suggestion.refId }, signal)
    return row ? rowToPlace(row, suggestion.id) : null
  },
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

interface GhInstruction {
  text?: string
  street_name?: string
  distance?: number
  time?: number
  sign?: number
  interval?: [number, number]
  exit_number?: number
}

interface GhPath {
  points?: string
  distance?: number
  time?: number
  instructions?: GhInstruction[]
  points_encoded?: boolean
  toll?: number
}

function convertPath(path: GhPath, id: string): Route | null {
  if (!path.points) return null

  // GraphHopper/Vietmap encode at precision 5, unlike Valhalla's 6.
  const points = decodePolyline(path.points, 5)
  if (points.length < 2) return null
  const coords = toPositions(points)

  const maneuvers: Maneuver[] = (path.instructions ?? []).map((ins) => {
    const mapped = SIGN_TABLE[ins.sign ?? 0] ?? {
      type: 'continue' as const,
      modifier: null,
    }
    const shapeIndex = ins.interval?.[0] ?? 0
    const at = coords[shapeIndex]
    return {
      type: mapped.type,
      modifier: mapped.modifier,
      rawInstruction: ins.text ?? '',
      streetName: ins.street_name ?? null,
      exitNumber: typeof ins.exit_number === 'number' ? ins.exit_number : null,
      position: { lng: at?.[0] ?? 0, lat: at?.[1] ?? 0 },
      distanceMeters: Math.round(ins.distance ?? 0),
      // GraphHopper reports milliseconds where Valhalla reports seconds.
      durationSeconds: Math.round((ins.time ?? 0) / 1000),
      shapeIndex,
      lanes: [],
    }
  })

  return {
    id,
    geometry: { type: 'LineString', coordinates: coords },
    distanceMeters: Math.round(path.distance ?? 0),
    durationSeconds: Math.round((path.time ?? 0) / 1000),
    maneuvers,
    // Unlike Valhalla, Vietmap prices tolls — this is one of the concrete wins
    // from supplying a key.
    tollCostVnd: typeof path.toll === 'number' ? path.toll : null,
    hasTolls: typeof path.toll === 'number' && path.toll > 0,
    summary: maneuvers.find((m) => m.streetName)?.streetName ?? 'Tuyến đường',
  }
}

export const vietmapRoutingProvider: RoutingProvider = {
  id: 'vietmap-routing',
  profiles: ['car', 'motorbike', 'truck', 'container', 'foot', 'bicycle'] as const,

  async route(request: RouteRequest, signal?: AbortSignal): Promise<Route[]> {
    if (request.waypoints.length < 2) return []

    const url = new URL(`${BASE}/route/v4`)
    url.searchParams.set('apikey', requireKey())
    url.searchParams.set('vehicle', VEHICLE[request.profile])
    url.searchParams.set('points_encoded', 'true')
    for (const w of request.waypoints) {
      url.searchParams.append('point', `${w.lat},${w.lng}`)
    }
    if (request.preferences.avoidTolls) url.searchParams.set('avoid', 'toll')

    const res = await fetch(url, { signal })
    if (!res.ok) throw new Error(`Vietmap route ${res.status}`)

    const data = (await res.json()) as { paths?: GhPath[] }
    return (data.paths ?? [])
      .map((p, i) => convertPath(p, i === 0 ? 'primary' : `alt-${i}`))
      .filter((r): r is Route => r !== null)
  },
}

// ---------------------------------------------------------------------------
// Bundle
// ---------------------------------------------------------------------------

export function createVietmapBundle(): ProviderBundle {
  return {
    name: 'vietmap',
    tiles: vietmapTileProvider,
    search: vietmapSearchProvider,
    routing: vietmapRoutingProvider,
    // Vietmap does publish a traffic layer on some plans; wire it when the
    // account tier is known rather than guessing at the endpoint shape.
    traffic: null,
    // Vietmap has no street-level photography; the composition in
    // src/providers/index.ts pairs their data with Google's imagery.
    streetView: null,
  }
}

/** Exported for the distance-sorting fallback used when the API omits `distance`. */
export function distanceFrom(a: LngLat, b: LngLat): number {
  return haversineMeters(a, b)
}
