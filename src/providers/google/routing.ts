import type {
  LngLat,
  Maneuver,
  ManeuverModifier,
  ManeuverType,
  Route,
  RouteProfile,
  RouteRequest,
  RoutingProvider,
} from '../types'
import { requireKey } from '../keys'
import { decodePolyline } from '@/lib/geo'

/**
 * Google Routes API (`directions/v2:computeRoutes`).
 *
 * Two things make this worth having alongside Vietmap: live traffic is folded
 * into the ETA rather than bolted on, and `TWO_WHEELER` is a genuine motorbike
 * mode that Google supports in Vietnam — not a car route with a different icon.
 *
 * The gap is trucks. Routes has no truck or container mode at all, so heavy
 * vehicles must route through Vietmap or Valhalla. That is declared in
 * `profiles` so the UI hides the options rather than silently returning a car
 * route for a container lorry, which is how you send a 40-tonne vehicle down a
 * street it cannot leave.
 */

const ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes'

const FIELD_MASK = [
  'routes.duration',
  'routes.distanceMeters',
  'routes.description',
  'routes.legs.steps.navigationInstruction',
  'routes.legs.steps.polyline.encodedPolyline',
  'routes.legs.steps.distanceMeters',
  'routes.legs.steps.staticDuration',
  'routes.travelAdvisory.tollInfo',
].join(',')

const TRAVEL_MODE: Partial<Record<RouteProfile, string>> = {
  car: 'DRIVE',
  motorbike: 'TWO_WHEELER',
  foot: 'WALK',
  bicycle: 'BICYCLE',
}

/** Google's maneuver enum → our (type, modifier). */
const MANEUVER_TABLE: Record<string, { type: ManeuverType; modifier: ManeuverModifier }> = {
  DEPART: { type: 'depart', modifier: null },
  NAME_CHANGE: { type: 'continue', modifier: null },
  STRAIGHT: { type: 'continue', modifier: 'straight' },
  TURN_LEFT: { type: 'turn', modifier: 'left' },
  TURN_RIGHT: { type: 'turn', modifier: 'right' },
  TURN_SLIGHT_LEFT: { type: 'turn', modifier: 'slight-left' },
  TURN_SLIGHT_RIGHT: { type: 'turn', modifier: 'slight-right' },
  TURN_SHARP_LEFT: { type: 'turn', modifier: 'sharp-left' },
  TURN_SHARP_RIGHT: { type: 'turn', modifier: 'sharp-right' },
  UTURN_LEFT: { type: 'uturn', modifier: 'uturn' },
  UTURN_RIGHT: { type: 'uturn', modifier: 'uturn' },
  RAMP_LEFT: { type: 'ramp', modifier: 'left' },
  RAMP_RIGHT: { type: 'ramp', modifier: 'right' },
  MERGE: { type: 'merge', modifier: null },
  FORK_LEFT: { type: 'fork', modifier: 'left' },
  FORK_RIGHT: { type: 'fork', modifier: 'right' },
  ROUNDABOUT_LEFT: { type: 'roundabout', modifier: 'left' },
  ROUNDABOUT_RIGHT: { type: 'roundabout', modifier: 'right' },
  FERRY: { type: 'ferry', modifier: null },
  FERRY_TRAIN: { type: 'ferry', modifier: null },
}

interface RoutesStep {
  navigationInstruction?: { maneuver?: string; instructions?: string }
  polyline?: { encodedPolyline?: string }
  distanceMeters?: number
  /** Protobuf duration, e.g. "312s". */
  staticDuration?: string
}

interface RoutesLeg {
  steps?: RoutesStep[]
}

interface RoutesRoute {
  duration?: string
  distanceMeters?: number
  description?: string
  legs?: RoutesLeg[]
  travelAdvisory?: {
    tollInfo?: {
      estimatedPrice?: {
        currencyCode?: string
        units?: string
        nanos?: number
      }[]
    }
  }
}

/** "312s" → 312. Google returns durations as protobuf duration strings. */
export function parseDuration(value: string | undefined): number {
  if (!value) return 0
  const seconds = Number.parseFloat(value.replace(/s$/, ''))
  return Number.isFinite(seconds) ? Math.round(seconds) : 0
}

/**
 * Google puts the street name inside an HTML instruction sentence rather than a
 * dedicated field, so it has to be recovered from the text. Worth doing: the
 * street name is what turns "rẽ phải" into "rẽ phải vào Lê Thánh Tôn", which is
 * the difference between a usable instruction and a guess.
 */
export function streetFromInstruction(instruction: string | undefined): string | null {
  if (!instruction) return null
  const text = instruction
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  // Vietnamese ("vào X", "lên X") and English ("onto X", "on X") connectors.
  const match = text.match(/\b(?:vào|lên|onto|on to|on)\s+(.+)$/i)
  const captured = match?.[1]?.trim()
  if (!captured) return null
  // Trim a trailing clause: "vào Lê Thánh Tôn rồi đi thẳng".
  const cleaned = captured
    .split(/\s+(?:rồi|sau đó|then|and)\s+/i)[0]
    ?.replace(/[.,]$/, '')
    .trim()
  return cleaned && cleaned.length > 0 ? cleaned : null
}

/** Toll price arrives as units + nanos in a currency; we surface VND only. */
function tollVnd(route: RoutesRoute): number | null {
  const price = route.travelAdvisory?.tollInfo?.estimatedPrice?.find(
    (p) => p.currencyCode === 'VND',
  )
  if (!price) return null
  const units = Number.parseFloat(price.units ?? '0')
  if (!Number.isFinite(units)) return null
  return Math.round(units + (price.nanos ?? 0) / 1e9)
}

function convertRoute(route: RoutesRoute, id: string): Route | null {
  const coords: [number, number][] = []
  const maneuvers: Maneuver[] = []

  for (const leg of route.legs ?? []) {
    for (const step of leg.steps ?? []) {
      const encoded = step.polyline?.encodedPolyline
      if (!encoded) continue

      // Google encodes at precision 5, unlike Valhalla's 6.
      const points = decodePolyline(encoded, 5)
      if (points.length === 0) continue

      // Consecutive steps share a vertex: this step's points[0] is the same
      // coordinate as the previous step's last. Appending it again would leave a
      // zero-length segment that the map matcher later has to divide by.
      const isFirstStep = coords.length === 0

      // The maneuver happens at this step's first vertex. For the opening step
      // that vertex is about to become index 0; for every later step it is the
      // shared vertex already sitting at the end of `coords`.
      const shapeIndex = isFirstStep ? 0 : coords.length - 1

      for (let i = isFirstStep ? 0 : 1; i < points.length; i++) {
        coords.push([points[i]!.lng, points[i]!.lat])
      }

      const raw = step.navigationInstruction?.maneuver
      // An unrecognised or absent maneuver becomes "carry on", which is the only
      // safe default: inventing a turn is worse than staying quiet.
      const mapped: { type: ManeuverType; modifier: ManeuverModifier } = (raw
        ? MANEUVER_TABLE[raw]
        : undefined) ?? { type: 'continue', modifier: null }
      const first = points[0]!

      maneuvers.push({
        type: mapped.type,
        modifier: mapped.modifier,
        rawInstruction: step.navigationInstruction?.instructions ?? '',
        streetName: streetFromInstruction(step.navigationInstruction?.instructions),
        // Routes reports roundabout exits only inside the instruction text.
        exitNumber: null,
        position: { lng: first.lng, lat: first.lat },
        distanceMeters: Math.round(step.distanceMeters ?? 0),
        durationSeconds: parseDuration(step.staticDuration),
        shapeIndex,
        lanes: [],
      })
    }
  }

  if (coords.length < 2) return null

  // Routes omits a terminal arrival step, so the engine gets no "you have
  // arrived" without one being synthesised here.
  const last = coords[coords.length - 1]!
  maneuvers.push({
    type: 'arrive',
    modifier: null,
    rawInstruction: '',
    streetName: null,
    exitNumber: null,
    position: { lng: last[0], lat: last[1] },
    distanceMeters: 0,
    durationSeconds: 0,
    shapeIndex: coords.length - 1,
    lanes: [],
  })

  const toll = tollVnd(route)
  return {
    id,
    geometry: { type: 'LineString', coordinates: coords },
    distanceMeters: Math.round(route.distanceMeters ?? 0),
    durationSeconds: parseDuration(route.duration),
    maneuvers,
    tollCostVnd: toll,
    hasTolls: (route.travelAdvisory?.tollInfo?.estimatedPrice?.length ?? 0) > 0,
    summary: route.description ?? maneuvers.find((m) => m.streetName)?.streetName ?? 'Tuyến đường',
  }
}

function waypoint(p: LngLat) {
  return { location: { latLng: { latitude: p.lat, longitude: p.lng } } }
}

export const googleRoutingProvider: RoutingProvider = {
  id: 'google-routing',
  // No truck or container: Routes has no such travel mode. Declared honestly so
  // the UI does not offer a profile that would silently return a car route.
  profiles: ['car', 'motorbike', 'foot', 'bicycle'] as const,

  async route(request: RouteRequest, signal?: AbortSignal): Promise<Route[]> {
    if (request.waypoints.length < 2) return []

    const mode = TRAVEL_MODE[request.profile]
    if (!mode) {
      throw new Error(
        `Google Routes has no travel mode for "${request.profile}". ` +
          'Use the Vietmap or open routing provider for heavy vehicles.',
      )
    }

    const origin = request.waypoints[0]!
    const destination = request.waypoints[request.waypoints.length - 1]!
    const intermediates = request.waypoints.slice(1, -1).map(waypoint)

    // Traffic-aware routing is only accepted for motorised modes; sending it for
    // WALK or BICYCLE is rejected outright.
    const trafficAware = mode === 'DRIVE' || mode === 'TWO_WHEELER'

    const res = await fetch(ROUTES_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': requireKey('google'),
        'X-Goog-FieldMask': FIELD_MASK,
      },
      body: JSON.stringify({
        origin: waypoint(origin),
        destination: waypoint(destination),
        ...(intermediates.length > 0 ? { intermediates } : {}),
        travelMode: mode,
        ...(trafficAware ? { routingPreference: 'TRAFFIC_AWARE' } : {}),
        computeAlternativeRoutes: request.alternatives,
        routeModifiers: {
          avoidTolls: request.preferences.avoidTolls,
          avoidHighways: request.preferences.avoidHighways,
          avoidFerries: request.preferences.avoidFerries,
        },
        languageCode: request.language,
        units: 'METRIC',
      }),
      signal,
    })

    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error(`Google Routes ${res.status}: ${detail.slice(0, 200)}`)
    }

    const data = (await res.json()) as { routes?: RoutesRoute[] }
    return (data.routes ?? [])
      .map((r, i) => convertRoute(r, i === 0 ? 'primary' : `alt-${i}`))
      .filter((r): r is Route => r !== null)
  },
}

export const __test = { convertRoute, tollVnd }
