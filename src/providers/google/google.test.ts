import { describe, expect, it } from 'vitest'
import { __test as routingTest, parseDuration, streetFromInstruction } from './routing'
import { cameraPitch, fieldOfView } from './streetview'
import { __test as sessionTest } from './session'

/**
 * Encode a polyline the way Google does, so the route converter can be tested
 * against realistic input rather than a hand-written coordinate array. Takes
 * [lat, lng] pairs because that is the order the wire format uses.
 */
function encodePolyline(points: [number, number][], precision = 5): string {
  const factor = 10 ** precision
  let prevLat = 0
  let prevLng = 0
  let out = ''

  const chunk = (value: number) => {
    let v = value < 0 ? ~(value << 1) : value << 1
    let s = ''
    while (v >= 0x20) {
      s += String.fromCharCode((0x20 | (v & 0x1f)) + 63)
      v >>= 5
    }
    return s + String.fromCharCode(v + 63)
  }

  for (const [lat, lng] of points) {
    const la = Math.round(lat * factor)
    const ln = Math.round(lng * factor)
    out += chunk(la - prevLat) + chunk(ln - prevLng)
    prevLat = la
    prevLng = ln
  }
  return out
}

describe('parseDuration', () => {
  it('reads protobuf duration strings', () => {
    expect(parseDuration('312s')).toBe(312)
    expect(parseDuration('0s')).toBe(0)
  })

  it('rounds fractional seconds', () => {
    expect(parseDuration('12.4s')).toBe(12)
    expect(parseDuration('12.6s')).toBe(13)
  })

  it('treats missing or malformed values as zero rather than NaN', () => {
    // A NaN duration would propagate into the ETA and render as "NaN phút".
    expect(parseDuration(undefined)).toBe(0)
    expect(parseDuration('soon')).toBe(0)
  })
})

describe('streetFromInstruction', () => {
  it('pulls the street out of a Vietnamese instruction', () => {
    expect(streetFromInstruction('Rẽ phải vào Lê Thánh Tôn')).toBe('Lê Thánh Tôn')
  })

  it('pulls the street out of an English instruction', () => {
    expect(streetFromInstruction('Turn right onto Nguyen Hue')).toBe('Nguyen Hue')
  })

  it('strips the HTML Google wraps around road names', () => {
    expect(streetFromInstruction('Turn left onto <b>Pasteur</b>')).toBe('Pasteur')
  })

  it('drops a trailing clause so the spoken name stays short', () => {
    expect(streetFromInstruction('Rẽ phải vào Lê Lợi rồi đi thẳng')).toBe('Lê Lợi')
  })

  it('returns null when there is no street to name', () => {
    expect(streetFromInstruction('Đi thẳng')).toBeNull()
    expect(streetFromInstruction(undefined)).toBeNull()
    expect(streetFromInstruction('')).toBeNull()
  })
})

describe('convertRoute', () => {
  // Two steps that share their junction vertex, which is how the Routes API
  // always returns consecutive steps.
  const route = {
    duration: '600s',
    distanceMeters: 1500,
    description: 'Lê Lợi',
    legs: [
      {
        steps: [
          {
            navigationInstruction: {
              maneuver: 'DEPART',
              instructions: 'Đi về hướng Lê Lợi',
            },
            polyline: {
              encodedPolyline: encodePolyline([
                [10.0, 106.0],
                [10.001, 106.0],
                [10.002, 106.0],
              ]),
            },
            distanceMeters: 220,
            staticDuration: '60s',
          },
          {
            navigationInstruction: {
              maneuver: 'TURN_RIGHT',
              instructions: 'Rẽ phải vào Pasteur',
            },
            polyline: {
              encodedPolyline: encodePolyline([
                [10.002, 106.0],
                [10.002, 106.001],
              ]),
            },
            distanceMeters: 110,
            staticDuration: '30s',
          },
        ],
      },
    ],
  }

  it('stitches step geometry without repeating the shared junction vertex', () => {
    const converted = routingTest.convertRoute(route, 'primary')!
    // 3 + 2 points with one shared vertex = 4, not 5. A duplicated point would
    // become a zero-length segment that the map matcher divides by.
    expect(converted.geometry.coordinates).toHaveLength(4)
    expect(converted.geometry.coordinates[2]).toEqual([106, 10.002])
  })

  it('anchors each maneuver to the vertex it actually happens at', () => {
    const converted = routingTest.convertRoute(route, 'primary')!
    expect(converted.maneuvers[0]!.shapeIndex).toBe(0)
    // The right turn happens at the shared vertex, index 2 — not index 3, which
    // is where the second step's own points start being appended.
    expect(converted.maneuvers[1]!.shapeIndex).toBe(2)
    expect(converted.maneuvers[1]!.type).toBe('turn')
    expect(converted.maneuvers[1]!.modifier).toBe('right')
    expect(converted.maneuvers[1]!.streetName).toBe('Pasteur')
  })

  it('synthesises an arrival, which Routes never sends', () => {
    const converted = routingTest.convertRoute(route, 'primary')!
    const last = converted.maneuvers[converted.maneuvers.length - 1]!
    expect(last.type).toBe('arrive')
    // Without this the engine would never announce "bạn đã đến nơi".
    expect(last.shapeIndex).toBe(converted.geometry.coordinates.length - 1)
  })

  it('falls back to continue for an unknown maneuver rather than inventing a turn', () => {
    const odd = {
      ...route,
      legs: [
        {
          steps: [
            {
              navigationInstruction: {
                maneuver: 'SOMETHING_NEW',
                instructions: 'x',
              },
              polyline: {
                encodedPolyline: encodePolyline([
                  [10.0, 106.0],
                  [10.001, 106.0],
                ]),
              },
              distanceMeters: 10,
              staticDuration: '5s',
            },
          ],
        },
      ],
    }
    const converted = routingTest.convertRoute(odd, 'primary')!
    expect(converted.maneuvers[0]!.type).toBe('continue')
    expect(converted.maneuvers[0]!.modifier).toBeNull()
  })

  it('rejects a route with too little geometry to follow', () => {
    expect(routingTest.convertRoute({ legs: [{ steps: [] }] }, 'primary')).toBeNull()
  })

  it('reads a VND toll price and ignores other currencies', () => {
    expect(
      routingTest.tollVnd({
        travelAdvisory: {
          tollInfo: {
            estimatedPrice: [
              { currencyCode: 'USD', units: '3' },
              { currencyCode: 'VND', units: '75000' },
            ],
          },
        },
      }),
    ).toBe(75000)

    expect(routingTest.tollVnd({})).toBeNull()
  })
})

describe('street view framing', () => {
  it('widens for close subjects and narrows for distant ones', () => {
    // A fixed field of view either crops a nearby frontage or leaves a distant
    // one a speck; these bounds keep the building a similar size in frame.
    expect(fieldOfView(5)).toBe(90)
    expect(fieldOfView(200)).toBe(45)
    expect(fieldOfView(50)).toBeGreaterThan(45)
    expect(fieldOfView(50)).toBeLessThan(90)
  })

  it('tapers monotonically between the two limits', () => {
    for (let d = 15; d < 80; d += 5) {
      expect(fieldOfView(d)).toBeGreaterThanOrEqual(fieldOfView(d + 5))
    }
  })

  it('looks up only for close subjects, so tall frontages are not cut off', () => {
    expect(cameraPitch(10)).toBeGreaterThan(0)
    expect(cameraPitch(60)).toBe(0)
  })
})

describe('tile session spec', () => {
  it('asks for the road map with night styling applied', () => {
    const body = sessionTest.requestBody({
      variant: 'roadmap',
      theme: 'night',
      language: 'vi-VN',
      region: 'VN',
      hideBuildings: true,
    })
    expect(body.mapType).toBe('roadmap')
    expect(Array.isArray(body.styles)).toBe(true)
  })

  it('composites road labels over imagery for hybrid', () => {
    const body = sessionTest.requestBody({
      variant: 'hybrid',
      theme: 'day',
      language: 'vi-VN',
      region: 'VN',
      hideBuildings: false,
    })
    expect(body.mapType).toBe('satellite')
    expect(body.layerTypes).toEqual(['layerRoadmap'])
  })

  it('sends no styles for imagery, which Google rejects them on', () => {
    const body = sessionTest.requestBody({
      variant: 'satellite',
      theme: 'night',
      region: 'VN',
      language: 'vi-VN',
      hideBuildings: true,
    })
    expect(body.styles).toBeUndefined()
  })

  it('keys the cache separately per variant and theme', () => {
    const base = {
      language: 'vi-VN',
      region: 'VN',
      hideBuildings: true,
    } as const
    const day = sessionTest.cacheKey({
      ...base,
      variant: 'roadmap',
      theme: 'day',
    })
    const night = sessionTest.cacheKey({
      ...base,
      variant: 'roadmap',
      theme: 'night',
    })
    const satellite = sessionTest.cacheKey({
      ...base,
      variant: 'satellite',
      theme: 'day',
    })
    // Sharing a token across these would serve a day map at night.
    expect(new Set([day, night, satellite]).size).toBe(3)
  })
})
