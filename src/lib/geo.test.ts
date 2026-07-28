import { describe, expect, it } from 'vitest'
import {
  bearingDegrees,
  bearingDelta,
  cumulativeDistances,
  decodePolyline,
  haversineMeters,
  metersToKmString,
  pointToSegment,
} from './geo'

const HCMC = { lng: 106.7009, lat: 10.7769 }
const HANOI = { lng: 105.8542, lat: 21.0285 }

describe('haversineMeters', () => {
  it('measures the HCMC–Hanoi great circle to within 1%', () => {
    // Published straight-line distance is roughly 1,140 km.
    const d = haversineMeters(HCMC, HANOI)
    expect(d).toBeGreaterThan(1_130_000)
    expect(d).toBeLessThan(1_150_000)
  })

  it('is zero for identical points', () => {
    expect(haversineMeters(HCMC, HCMC)).toBe(0)
  })
})

describe('bearingDegrees', () => {
  it('points north from HCMC to Hanoi', () => {
    const b = bearingDegrees(HCMC, HANOI)
    expect(b).toBeGreaterThan(330)
    expect(b).toBeLessThan(360)
  })

  it('returns 90 for due east', () => {
    expect(bearingDegrees({ lng: 0, lat: 0 }, { lng: 1, lat: 0 })).toBeCloseTo(90, 1)
  })
})

describe('bearingDelta', () => {
  it('takes the short way around the compass', () => {
    expect(bearingDelta(350, 10)).toBe(20)
    expect(bearingDelta(10, 350)).toBe(-20)
    expect(bearingDelta(0, 180)).toBe(180)
  })
})

describe('decodePolyline', () => {
  it('decodes precision-5 polylines', () => {
    // Canonical example from Google's polyline documentation.
    const pts = decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5)
    expect(pts).toHaveLength(3)
    expect(pts[0]!.lat).toBeCloseTo(38.5, 5)
    expect(pts[0]!.lng).toBeCloseTo(-120.2, 5)
    expect(pts[2]!.lat).toBeCloseTo(43.252, 5)
  })

  it('treats precision 6 differently from 5', () => {
    // Valhalla uses 6; decoding with 5 would inflate coordinates tenfold, which
    // is a silent and catastrophic bug worth pinning down.
    const encoded = '_p~iF~ps|U'
    const p5 = decodePolyline(encoded, 5)[0]!
    const p6 = decodePolyline(encoded, 6)[0]!
    expect(p5.lat).toBeCloseTo(p6.lat * 10, 4)
  })
})

describe('pointToSegment', () => {
  const a = { lng: 106.7, lat: 10.77 }
  const b = { lng: 106.71, lat: 10.77 }

  it('returns zero distance for a point on the segment', () => {
    const r = pointToSegment({ lng: 106.705, lat: 10.77 }, a, b)
    expect(r.distanceMeters).toBeLessThan(1)
    expect(r.t).toBeCloseTo(0.5, 1)
  })

  it('clamps to the segment start when the point lies behind it', () => {
    const r = pointToSegment({ lng: 106.69, lat: 10.77 }, a, b)
    expect(r.t).toBe(0)
  })

  it('clamps to the segment end when the point lies beyond it', () => {
    const r = pointToSegment({ lng: 106.72, lat: 10.77 }, a, b)
    expect(r.t).toBe(1)
  })

  it('handles a degenerate zero-length segment without dividing by zero', () => {
    const r = pointToSegment({ lng: 106.705, lat: 10.77 }, a, a)
    expect(Number.isFinite(r.distanceMeters)).toBe(true)
    expect(r.t).toBe(0)
  })

  it('measures perpendicular offset in metres', () => {
    // 0.001° of latitude is about 111 m.
    const r = pointToSegment({ lng: 106.705, lat: 10.771 }, a, b)
    expect(r.distanceMeters).toBeGreaterThan(100)
    expect(r.distanceMeters).toBeLessThan(120)
  })
})

describe('cumulativeDistances', () => {
  it('starts at zero and increases monotonically', () => {
    const cum = cumulativeDistances([
      { lng: 106.7, lat: 10.77 },
      { lng: 106.71, lat: 10.77 },
      { lng: 106.72, lat: 10.77 },
    ])
    expect(cum[0]).toBe(0)
    expect(cum[1]!).toBeGreaterThan(0)
    expect(cum[2]!).toBeGreaterThan(cum[1]!)
  })
})

describe('metersToKmString', () => {
  it('rounds short distances to 10 m', () => {
    expect(metersToKmString(583)).toBe('580 m')
  })

  it('switches to kilometres past 1 km', () => {
    expect(metersToKmString(5500)).toBe('5.5 km')
  })

  it('drops the decimal for long distances', () => {
    expect(metersToKmString(120_000)).toBe('120 km')
  })
})
