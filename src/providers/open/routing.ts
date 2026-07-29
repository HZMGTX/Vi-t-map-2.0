import type {
  Lane,
  Maneuver,
  ManeuverModifier,
  ManeuverType,
  Route,
  RouteProfile,
  RouteRequest,
  RoutingProvider,
} from '../types'
import { decodePolyline, toPositions } from '@/lib/geo'

/**
 * Valhalla (FOSSGIS public instance).
 *
 * Chosen over OSRM for three reasons that matter specifically in Vietnam:
 *  1. It has a real `motorcycle` costing model — motorbikes are the dominant
 *     vehicle here and route differently from cars. OSRM has no such profile.
 *  2. It has `truck` costing, covering S2's freight use case.
 *  3. It emits instructions in Vietnamese natively when asked for `vi-VN`,
 *     e.g. "Rẽ phải vào Lê Thánh Tôn." — verified against the live service.
 *
 * Public instance = development only; production needs self-hosting.
 */

const VALHALLA = 'https://valhalla1.openstreetmap.de/route'

/** App profile → Valhalla costing model. */
const COSTING: Record<RouteProfile, string> = {
  car: 'auto',
  motorbike: 'motorcycle',
  truck: 'truck',
  // Valhalla has no container class; truck with heavier defaults is the closest.
  container: 'truck',
  foot: 'pedestrian',
  bicycle: 'bicycle',
}

/**
 * Valhalla's maneuver `type` is a numeric enum. Mapping it to our own
 * (type, modifier) pair keeps the rest of the app independent of Valhalla's
 * numbering, which is what lets the Vietmap adapter slot in unchanged.
 */
const MANEUVER_TABLE: Record<number, { type: ManeuverType; modifier: ManeuverModifier }> = {
  0: { type: 'continue', modifier: null },
  1: { type: 'depart', modifier: null },
  2: { type: 'depart', modifier: 'right' },
  3: { type: 'depart', modifier: 'left' },
  4: { type: 'arrive', modifier: null },
  5: { type: 'arrive', modifier: 'right' },
  6: { type: 'arrive', modifier: 'left' },
  7: { type: 'continue', modifier: 'straight' },
  8: { type: 'continue', modifier: 'straight' },
  9: { type: 'turn', modifier: 'slight-right' },
  10: { type: 'turn', modifier: 'right' },
  11: { type: 'turn', modifier: 'sharp-right' },
  12: { type: 'uturn', modifier: 'uturn' },
  13: { type: 'uturn', modifier: 'uturn' },
  14: { type: 'turn', modifier: 'sharp-left' },
  15: { type: 'turn', modifier: 'left' },
  16: { type: 'turn', modifier: 'slight-left' },
  17: { type: 'ramp', modifier: 'straight' },
  18: { type: 'ramp', modifier: 'right' },
  19: { type: 'ramp', modifier: 'left' },
  20: { type: 'ramp', modifier: 'right' },
  21: { type: 'ramp', modifier: 'left' },
  22: { type: 'keep', modifier: 'straight' },
  23: { type: 'keep', modifier: 'right' },
  24: { type: 'keep', modifier: 'left' },
  25: { type: 'merge', modifier: 'straight' },
  26: { type: 'roundabout', modifier: null },
  27: { type: 'exit-roundabout', modifier: null },
  28: { type: 'ferry', modifier: null },
  29: { type: 'ferry', modifier: null },
  37: { type: 'arrive', modifier: null },
  38: { type: 'merge', modifier: 'right' },
  39: { type: 'merge', modifier: 'left' },
}

interface ValhallaManeuver {
  type?: number
  instruction?: string
  verbal_pre_transition_instruction?: string
  street_names?: string[]
  begin_shape_index?: number
  length?: number
  time?: number
  toll?: boolean
  roundabout_exit_count?: number
  lanes?: { directions?: string[]; valid?: boolean; active?: boolean }[]
  sign?: { exit_number_elements?: { text?: string }[] }
}

interface ValhallaLeg {
  shape?: string
  maneuvers?: ValhallaManeuver[]
  summary?: { length?: number; time?: number; has_toll?: boolean }
}

interface ValhallaTrip {
  legs?: ValhallaLeg[]
  summary?: { length?: number; time?: number; has_toll?: boolean }
}

function parseExitNumber(m: ValhallaManeuver): number | null {
  if (typeof m.roundabout_exit_count === 'number') return m.roundabout_exit_count
  const text = m.sign?.exit_number_elements?.[0]?.text
  if (!text) return null
  const n = Number.parseInt(text, 10)
  return Number.isFinite(n) ? n : null
}

function parseLanes(m: ValhallaManeuver): Lane[] {
  if (!Array.isArray(m.lanes)) return []
  return m.lanes.map((l) => ({
    indications: Array.isArray(l.directions) ? l.directions : [],
    // Valhalla marks the lane(s) that keep you on route as valid/active.
    valid: l.valid === true || l.active === true,
  }))
}

function convertTrip(trip: ValhallaTrip, id: string): Route | null {
  const legs = trip.legs ?? []
  if (legs.length === 0) return null

  const coords: [number, number][] = []
  const maneuvers: Maneuver[] = []

  for (const leg of legs) {
    if (!leg.shape) continue

    // Valhalla encodes shapes at precision 6. Using 5 here would place the route
    // in the wrong hemisphere-scale position — worth being explicit about.
    const points = decodePolyline(leg.shape, 6)
    // Shape indices in each leg are leg-local; offset them as legs concatenate.
    const offset = coords.length
    coords.push(...toPositions(points))

    for (const m of leg.maneuvers ?? []) {
      const mapped = MANEUVER_TABLE[m.type ?? 0] ?? { type: 'continue' as const, modifier: null }
      const streets = m.street_names ?? []

      maneuvers.push({
        type: mapped.type,
        modifier: mapped.modifier,
        // Valhalla already localises this when `language` is set, so a Vietnamese
        // request yields Vietnamese text with no translation layer needed.
        rawInstruction: m.instruction ?? '',
        streetName: streets[0] ?? null,
        exitNumber: parseExitNumber(m),
        position: {
          lng: coords[offset + (m.begin_shape_index ?? 0)]?.[0] ?? 0,
          lat: coords[offset + (m.begin_shape_index ?? 0)]?.[1] ?? 0,
        },
        // Valhalla reports km and seconds; the app works in metres throughout.
        distanceMeters: Math.round((m.length ?? 0) * 1000),
        durationSeconds: m.time ?? 0,
        shapeIndex: offset + (m.begin_shape_index ?? 0),
        lanes: parseLanes(m),
      })
    }
  }

  if (coords.length < 2) return null

  const summary = trip.summary ?? {}
  const first = maneuvers[0]?.streetName
  const last = maneuvers[maneuvers.length - 2]?.streetName

  return {
    id,
    geometry: { type: 'LineString', coordinates: coords },
    distanceMeters: Math.round((summary.length ?? 0) * 1000),
    durationSeconds: summary.time ?? 0,
    maneuvers,
    // Valhalla flags that tolls exist but never prices them. Reporting null
    // rather than 0 keeps "unknown" distinct from "free" — the Vietmap provider
    // fills in a real VND figure.
    tollCostVnd: null,
    hasTolls: summary.has_toll === true,
    summary: [first, last].filter(Boolean).join(' → ') || 'Tuyến đường',
  }
}

export const openRoutingProvider: RoutingProvider = {
  id: 'valhalla',
  profiles: ['car', 'motorbike', 'truck', 'container', 'foot', 'bicycle'] as const,

  async route(request: RouteRequest, signal?: AbortSignal): Promise<Route[]> {
    if (request.waypoints.length < 2) return []

    const costing = COSTING[request.profile]
    const avoid = request.preferences

    // Valhalla expresses avoidance as penalties/toggles on the costing model.
    const costingOptions: Record<string, unknown> = {
      use_tolls: avoid.avoidTolls ? 0 : 0.5,
      use_ferry: avoid.avoidFerries ? 0 : 0.5,
    }
    if (avoid.avoidHighways) costingOptions.use_highways = 0

    const body = {
      locations: request.waypoints.map((w) => ({ lat: w.lat, lon: w.lng })),
      costing,
      costing_options: { [costing]: costingOptions },
      directions_options: { units: 'kilometers', language: request.language },
      alternates: request.alternatives ? 2 : 0,
    }

    const url = new URL(VALHALLA)
    url.searchParams.set('json', JSON.stringify(body))

    const res = await fetch(url, { signal })
    if (!res.ok) throw new Error(`Valhalla ${res.status}`)

    const data = (await res.json()) as { trip?: ValhallaTrip; alternates?: { trip?: ValhallaTrip }[] }

    const routes: Route[] = []
    if (data.trip) {
      const r = convertTrip(data.trip, 'primary')
      if (r) routes.push(r)
    }
    data.alternates?.forEach((alt, i) => {
      if (!alt.trip) return
      const r = convertTrip(alt.trip, `alt-${i}`)
      if (r) routes.push(r)
    })

    return routes
  },
}
