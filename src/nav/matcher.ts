import type { LngLat } from '@/providers/types'
import type { ActiveRoute, Snapped } from './types'
import { bearingDegrees, bearingDelta, cumulativeDistances, pointToSegment } from '@/lib/geo'

/**
 * Pulling the GPS fix onto the route.
 *
 * The naive approach — scan every segment of the polyline on every fix — is
 * O(n) per second against a route that can hold tens of thousands of vertices
 * for a Hanoi–Saigon trip. Instead we search only a window around the previous
 * match, located by binary search over the precomputed cumulative distances.
 * That keeps each tick to a few dozen segment tests.
 */

/** How far back and ahead of the last match to search, in metres. */
const WINDOW_BACK_M = 120
const WINDOW_AHEAD_M = 400

/**
 * Beyond this heading disagreement the fix probably belongs to a different road.
 * Divided highways in Vietnam often have wide medians, and snapping to the
 * opposite carriageway is the classic failure it prevents.
 */
const BEARING_GATE_DEG = 75

/** Speed below which device heading is too noisy to gate on. */
const HEADING_MIN_SPEED_MPS = 5

/**
 * If the windowed search can't find anything closer than this, assume we've lost
 * track of where the driver is and re-scan the whole route.
 */
const REACQUIRE_THRESHOLD_M = 150

export function prepareRoute(route: ActiveRoute['route']): ActiveRoute {
  const points: LngLat[] = route.geometry.coordinates.map((c) => ({
    lng: c[0] as number,
    lat: c[1] as number,
  }))
  const cumulative = cumulativeDistances(points)

  // Maneuvers carry a vertex index; converting once to a distance-along lets the
  // announcer work in metres without re-walking the geometry.
  const maneuverDistances = route.maneuvers.map((m) => {
    const idx = Math.min(Math.max(m.shapeIndex, 0), cumulative.length - 1)
    return cumulative[idx] ?? 0
  })

  return { route, cumulative, maneuverDistances, points }
}

/** First index whose cumulative distance is >= target. */
function lowerBound(cumulative: number[], target: number): number {
  let lo = 0
  let hi = cumulative.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if ((cumulative[mid] ?? 0) < target) lo = mid + 1
    else hi = mid
  }
  return lo
}

export interface SnapOptions {
  /** Device heading in degrees, or null when unknown/stationary. */
  heading: number | null
  /** Metres per second. */
  speed: number
  /** Search the entire route rather than a window. Used for the first fix. */
  full?: boolean
}

export function snapToRoute(
  raw: LngLat,
  active: ActiveRoute,
  previous: Snapped | null,
  options: SnapOptions,
): Snapped | null {
  const { points, cumulative } = active
  if (points.length < 2) return null

  let startIdx = 0
  let endIdx = points.length - 1

  if (!options.full && previous) {
    const from = Math.max(0, previous.distanceAlongMeters - WINDOW_BACK_M)
    const to = previous.distanceAlongMeters + WINDOW_AHEAD_M
    startIdx = Math.max(0, lowerBound(cumulative, from) - 1)
    endIdx = Math.min(points.length - 1, lowerBound(cumulative, to) + 1)
  }

  const scan = (from: number, to: number) => {
    let found: { dist: number; idx: number; t: number; closest: LngLat } | null = null
    for (let i = from; i < to; i++) {
      const a = points[i]!
      const b = points[i + 1]!
      const r = pointToSegment(raw, a, b)
      if (!found || r.distanceMeters < found.dist) {
        found = { dist: r.distanceMeters, idx: i, t: r.t, closest: r.closest }
      }
    }
    return found
  }

  let best = scan(startIdx, endIdx)

  // Re-acquisition: if the windowed search found nothing plausible, the fix is
  // probably not near where we last were — the app was backgrounded, the signal
  // dropped in a tunnel, or the vehicle was carried forward on a ferry. Fall
  // back to a full scan so navigation recovers instead of getting stuck.
  const windowed = !options.full && previous !== null
  if (windowed && (!best || best.dist > REACQUIRE_THRESHOLD_M)) {
    const full = scan(0, points.length - 1)
    if (full && (!best || full.dist < best.dist)) best = full
  }

  if (!best) return null

  const a = points[best.idx]!
  const b = points[best.idx + 1]!
  const segmentBearing = bearingDegrees(a, b)

  const segStart = cumulative[best.idx] ?? 0
  const segEnd = cumulative[best.idx + 1] ?? segStart
  const distanceAlong = segStart + (segEnd - segStart) * best.t

  // Heading agreement only means something once actually moving.
  let bearingAgreement = 1
  if (options.heading !== null && options.speed >= HEADING_MIN_SPEED_MPS) {
    const delta = Math.abs(bearingDelta(segmentBearing, options.heading))
    bearingAgreement = delta > BEARING_GATE_DEG ? 0.25 : 1 - delta / 180
  }

  const lateralFactor = Math.max(0, 1 - best.dist / 40)
  const confidence = Math.max(0, Math.min(1, lateralFactor * bearingAgreement))

  // GPS noise can nudge the match backwards; a real vehicle does not reverse
  // along its route. Small regressions are clamped, large ones are allowed
  // through so a genuine U-turn still registers.
  const regression = previous ? previous.distanceAlongMeters - distanceAlong : 0
  const clamped = regression > 0 && regression < 30 ? previous!.distanceAlongMeters : distanceAlong

  return {
    position: best.closest,
    routeBearing: segmentBearing,
    distanceAlongMeters: clamped,
    lateralOffsetMeters: best.dist,
    vertexIndex: best.idx,
    confidence,
  }
}
