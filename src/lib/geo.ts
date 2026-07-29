import type { LngLat } from '@/providers/types'

const EARTH_RADIUS_M = 6_371_008.8
const DEG = Math.PI / 180

/** Great-circle distance in metres. */
export function haversineMeters(a: LngLat, b: LngLat): number {
  const dLat = (b.lat - a.lat) * DEG
  const dLng = (b.lng - a.lng) * DEG
  const lat1 = a.lat * DEG
  const lat2 = b.lat * DEG

  const h =
    Math.sin(dLat / 2) ** 2 + Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2)
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Initial bearing from `a` to `b`, in degrees clockwise from true north. */
export function bearingDegrees(a: LngLat, b: LngLat): number {
  const lat1 = a.lat * DEG
  const lat2 = b.lat * DEG
  const dLng = (b.lng - a.lng) * DEG

  const y = Math.sin(dLng) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng)
  return (Math.atan2(y, x) / DEG + 360) % 360
}

/** Smallest signed difference between two bearings, in (-180, 180]. */
export function bearingDelta(from: number, to: number): number {
  const d = (((to - from) % 360) + 360) % 360
  // Normalise to the half-open range so an exact half-turn reports +180 rather
  // than -180; callers compare against a symmetric threshold either way, but a
  // function should honour its stated range.
  return d > 180 ? d - 360 : d
}

/**
 * Decode a Google/Valhalla encoded polyline.
 *
 * Valhalla uses precision 6 (1e6); the classic Google format uses 5. Passing the
 * wrong precision silently yields coordinates off by a factor of ten, so the
 * caller must be explicit.
 */
export function decodePolyline(encoded: string, precision: 5 | 6): LngLat[] {
  const factor = 10 ** precision
  const out: LngLat[] = []
  let index = 0
  let lat = 0
  let lng = 0

  while (index < encoded.length) {
    let result = 0
    let shift = 0
    let byte: number

    do {
      byte = encoded.charCodeAt(index++) - 63
      result |= (byte & 0x1f) << shift
      shift += 5
    } while (byte >= 0x20)
    lat += result & 1 ? ~(result >> 1) : result >> 1

    result = 0
    shift = 0
    do {
      byte = encoded.charCodeAt(index++) - 63
      result |= (byte & 0x1f) << shift
      shift += 5
    } while (byte >= 0x20)
    lng += result & 1 ? ~(result >> 1) : result >> 1

    out.push({ lat: lat / factor, lng: lng / factor })
  }

  return out
}

/** Convert to the [lng, lat] tuples GeoJSON and MapLibre expect. */
export function toPositions(points: LngLat[]): [number, number][] {
  return points.map((p) => [p.lng, p.lat])
}

/**
 * Perpendicular distance from `p` to segment `a`→`b`, plus the closest point and
 * how far along the segment it falls (0..1).
 *
 * Uses an equirectangular projection local to the segment. Over the tens of
 * metres a route segment spans this is accurate to well under a metre, and it
 * avoids the cost of a full geodesic solution on every GPS tick.
 */
export function pointToSegment(
  p: LngLat,
  a: LngLat,
  b: LngLat,
): { distanceMeters: number; closest: LngLat; t: number } {
  const latRef = (a.lat + b.lat) / 2
  const mPerDegLat = 111_132.92 - 559.82 * Math.cos(2 * latRef * DEG)
  const mPerDegLng = 111_412.84 * Math.cos(latRef * DEG) - 93.5 * Math.cos(3 * latRef * DEG)

  const ax = 0
  const ay = 0
  const bx = (b.lng - a.lng) * mPerDegLng
  const by = (b.lat - a.lat) * mPerDegLat
  const px = (p.lng - a.lng) * mPerDegLng
  const py = (p.lat - a.lat) * mPerDegLat

  const dx = bx - ax
  const dy = by - ay
  const lenSq = dx * dx + dy * dy

  // Degenerate segment (duplicate coordinates appear in real route geometry).
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq))

  const cx = t * dx
  const cy = t * dy
  const distanceMeters = Math.hypot(px - cx, py - cy)

  return {
    distanceMeters,
    closest: { lng: a.lng + (cx / mPerDegLng || 0), lat: a.lat + (cy / mPerDegLat || 0) },
    t,
  }
}

/** Cumulative distance along a polyline, in metres. `out[i]` = distance to point i. */
export function cumulativeDistances(points: LngLat[]): number[] {
  const out = new Array<number>(points.length)
  out[0] = 0
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1]!
    const cur = points[i]!
    out[i] = out[i - 1]! + haversineMeters(prev, cur)
  }
  return out
}

export function metersToKmString(meters: number): string {
  if (meters < 1000) return `${Math.round(meters / 10) * 10} m`
  return `${(meters / 1000).toFixed(meters < 10_000 ? 1 : 0)} km`
}

export function secondsToDurationString(seconds: number): string {
  const total = Math.round(seconds / 60)
  const h = Math.floor(total / 60)
  const m = total % 60
  return h > 0 ? `${h} giờ ${m} phút` : `${m} phút`
}
