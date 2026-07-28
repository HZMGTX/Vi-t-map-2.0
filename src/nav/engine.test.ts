import { describe, expect, it } from 'vitest'
import type { Fix, LngLat, Maneuver, Route } from '@/providers/types'
import { NavigationEngine } from './engine'
import { prepareRoute, snapToRoute } from './matcher'
import { OffRouteDetector, URBAN } from './offroute'
import { bearingDegrees, haversineMeters } from '@/lib/geo'

/**
 * A straight 2 km eastbound route with a right turn at 1 km, built so distances
 * are easy to reason about: at this latitude 0.001° of longitude is ~109 m.
 */
function buildRoute(): Route {
  const coords: [number, number][] = []
  for (let i = 0; i <= 20; i++) {
    coords.push([106.7 + i * 0.001, 10.77])
  }

  const maneuvers: Maneuver[] = [
    {
      type: 'depart',
      modifier: null,
      rawInstruction: 'Lái về phía đông.',
      streetName: 'Đường Số 1',
      exitNumber: null,
      position: { lng: 106.7, lat: 10.77 },
      distanceMeters: 1090,
      durationSeconds: 78,
      shapeIndex: 0,
      lanes: [],
    },
    {
      type: 'turn',
      modifier: 'right',
      rawInstruction: 'Rẽ phải vào Lê Thánh Tôn.',
      streetName: 'Lê Thánh Tôn',
      exitNumber: null,
      position: { lng: 106.71, lat: 10.77 },
      distanceMeters: 1090,
      durationSeconds: 78,
      shapeIndex: 10,
      lanes: [],
    },
    {
      type: 'arrive',
      modifier: null,
      rawInstruction: 'Bạn đã đến nơi.',
      streetName: null,
      exitNumber: null,
      position: { lng: 106.72, lat: 10.77 },
      distanceMeters: 0,
      durationSeconds: 0,
      shapeIndex: 20,
      lanes: [],
    },
  ]

  const geometry = { type: 'LineString' as const, coordinates: coords }
  const total = haversineMeters({ lng: 106.7, lat: 10.77 }, { lng: 106.72, lat: 10.77 })

  return {
    id: 'test-route',
    geometry,
    distanceMeters: Math.round(total),
    durationSeconds: 156,
    maneuvers,
    tollCostVnd: null,
    hasTolls: false,
    summary: 'Test',
  }
}

function fixAt(position: LngLat, timestamp: number, speed = 14, heading: number | null = 90): Fix {
  return { position, speed, heading, accuracy: 5, timestamp }
}

describe('snapToRoute', () => {
  const active = prepareRoute(buildRoute())

  it('snaps a point beside the route onto the line', () => {
    // ~55 m north of the route.
    const snapped = snapToRoute({ lng: 106.705, lat: 10.7705 }, active, null, {
      heading: 90,
      speed: 14,
      full: true,
    })
    expect(snapped).not.toBeNull()
    expect(snapped!.lateralOffsetMeters).toBeGreaterThan(40)
    expect(snapped!.lateralOffsetMeters).toBeLessThan(70)
    expect(snapped!.position.lat).toBeCloseTo(10.77, 4)
  })

  it('reports distance along the route', () => {
    const snapped = snapToRoute({ lng: 106.71, lat: 10.77 }, active, null, {
      heading: 90,
      speed: 14,
      full: true,
    })
    // Halfway along a ~2.19 km route.
    expect(snapped!.distanceAlongMeters).toBeGreaterThan(1000)
    expect(snapped!.distanceAlongMeters).toBeLessThan(1200)
  })

  it('loses confidence when travelling against the route bearing', () => {
    const withFlow = snapToRoute({ lng: 106.705, lat: 10.77 }, active, null, {
      heading: 90,
      speed: 20,
      full: true,
    })
    const against = snapToRoute({ lng: 106.705, lat: 10.77 }, active, null, {
      heading: 270,
      speed: 20,
      full: true,
    })
    // This is what stops the app snapping to the opposite carriageway of a
    // divided highway.
    expect(against!.confidence).toBeLessThan(withFlow!.confidence)
  })

  it('ignores heading disagreement at walking pace', () => {
    const slow = snapToRoute({ lng: 106.705, lat: 10.77 }, active, null, {
      heading: 270,
      speed: 1,
      full: true,
    })
    expect(slow!.confidence).toBeGreaterThan(0.9)
  })

  it('does not walk backwards on small GPS jitter', () => {
    const first = snapToRoute({ lng: 106.705, lat: 10.77 }, active, null, {
      heading: 90,
      speed: 14,
      full: true,
    })!
    // Nudge back ~11 m, well inside the noise clamp.
    const jittered = snapToRoute({ lng: 106.7049, lat: 10.77 }, active, first, {
      heading: 90,
      speed: 14,
    })!
    expect(jittered.distanceAlongMeters).toBe(first.distanceAlongMeters)
  })

  it('computes the route bearing as due east', () => {
    const snapped = snapToRoute({ lng: 106.705, lat: 10.77 }, active, null, {
      heading: 90,
      speed: 14,
      full: true,
    })!
    expect(snapped.routeBearing).toBeCloseTo(90, 0)
  })
})

describe('OffRouteDetector', () => {
  function snap(lateral: number): Parameters<OffRouteDetector['update']>[0] {
    return {
      position: { lng: 106.7, lat: 10.77 },
      routeBearing: 90,
      distanceAlongMeters: 100,
      lateralOffsetMeters: lateral,
      vertexIndex: 0,
      confidence: 1,
    }
  }

  it('stays on route while close to the line', () => {
    const d = new OffRouteDetector(URBAN)
    const r = d.update(snap(5), 14, 1000)
    expect(r.state).toBe('on-route')
    expect(r.requestReroute).toBe(false)
  })

  it('needs sustained deviation before declaring off route', () => {
    const d = new OffRouteDetector(URBAN)
    let t = 1000
    // Three consecutive bad fixes reach "suspect" but must not reroute yet.
    for (let i = 0; i < 3; i++) {
      const r = d.update(snap(60), 14, t)
      expect(r.requestReroute).toBe(false)
      t += 1000
    }
    expect(d.getState()).toBe('suspect')

    // Only after confirmMs does it commit.
    const later = d.update(snap(60), 14, t + URBAN.confirmMs)
    expect(later.state).toBe('off-route')
    expect(later.requestReroute).toBe(true)
  })

  it('recovers to on-route if the driver comes back', () => {
    const d = new OffRouteDetector(URBAN)
    let t = 1000
    for (let i = 0; i < 3; i++) {
      d.update(snap(60), 14, t)
      t += 1000
    }
    const back = d.update(snap(10), 14, t)
    expect(back.state).toBe('on-route')
  })

  it('never reroutes while stopped', () => {
    const d = new OffRouteDetector(URBAN)
    let t = 1000
    for (let i = 0; i < 4; i++) {
      d.update(snap(60), 0, t)
      t += 1000
    }
    // Stationary GPS drift must not trigger a reroute.
    const r = d.update(snap(60), 0, t + URBAN.confirmMs)
    expect(r.state).toBe('off-route')
    expect(r.requestReroute).toBe(false)
  })

  it('gives up after too many reroutes and asks for manual intervention', () => {
    const d = new OffRouteDetector(URBAN)
    const base = 1_000_000
    for (let i = 0; i < 4; i++) d.noteReroute(base + i * 1000)
    expect(d.needsManualReroute(base + 5000)).toBe(true)
  })
})

describe('NavigationEngine', () => {
  it('reports no progress before a route is started', () => {
    const engine = new NavigationEngine()
    const tick = engine.onFix(fixAt({ lng: 106.7, lat: 10.77 }, 1000))
    expect(tick.progress).toBeNull()
    expect(engine.isNavigating()).toBe(false)
  })

  it('tracks progress and shrinks the remaining distance along a drive', () => {
    const engine = new NavigationEngine()
    engine.start(buildRoute(), { language: 'vi', voice: true })

    const first = engine.onFix(fixAt({ lng: 106.7, lat: 10.77 }, 1000))
    const later = engine.onFix(fixAt({ lng: 106.715, lat: 10.77 }, 60_000))

    expect(first.progress!.remainingMeters).toBeGreaterThan(later.progress!.remainingMeters)
    expect(later.progress!.fraction).toBeGreaterThan(0.6)
  })

  it('announces the right turn exactly once per tier', () => {
    const engine = new NavigationEngine()
    engine.start(buildRoute(), { language: 'vi', voice: true })

    const spoken: string[] = []
    // Drive the whole route at 14 m/s, one fix per 0.0002° (~22 m).
    for (let i = 0; i <= 100; i++) {
      const tick = engine.onFix(fixAt({ lng: 106.7 + i * 0.0002, lat: 10.77 }, 1000 + i * 1600))
      tick.announcements.forEach((a) => spoken.push(a.key))
    }

    expect(spoken.length).toBeGreaterThan(0)
    // No (maneuver, tier) pair may repeat.
    expect(new Set(spoken).size).toBe(spoken.length)
    // The turn should have been announced in Vietnamese at some tier.
    expect(spoken.some((k) => k.includes(':1:'))).toBe(true)
  })

  it('speaks Vietnamese turn text', () => {
    const engine = new NavigationEngine()
    engine.start(buildRoute(), { language: 'vi', voice: true })

    const texts: string[] = []
    for (let i = 0; i <= 100; i++) {
      const tick = engine.onFix(fixAt({ lng: 106.7 + i * 0.0002, lat: 10.77 }, 1000 + i * 1600))
      tick.announcements.forEach((a) => texts.push(a.text))
    }

    expect(texts.some((t) => /rẽ phải/i.test(t))).toBe(true)
  })

  it('declares arrival at the end of the route', () => {
    const engine = new NavigationEngine()
    engine.start(buildRoute(), { language: 'vi', voice: true })
    engine.onFix(fixAt({ lng: 106.7, lat: 10.77 }, 1000))
    const tick = engine.onFix(fixAt({ lng: 106.72, lat: 10.77 }, 200_000))
    expect(tick.state).toBe('arrived')
    expect(tick.announcements[0]?.text).toBe('Bạn đã đến nơi')
  })

  it('requests a reroute after a sustained departure from the route', () => {
    const engine = new NavigationEngine()
    engine.start(buildRoute(), { language: 'vi', voice: true })
    engine.onFix(fixAt({ lng: 106.7, lat: 10.77 }, 0))

    let requested = false
    // Drive north, away from the eastbound route, for 20 seconds.
    for (let i = 1; i <= 20; i++) {
      const tick = engine.onFix(
        fixAt({ lng: 106.702, lat: 10.77 + i * 0.0005 }, i * 1000, 14, 0),
      )
      if (tick.needsReroute) requested = true
    }
    expect(requested).toBe(true)
  })

  it('is silent when voice is disabled', () => {
    const engine = new NavigationEngine()
    engine.start(buildRoute(), { language: 'vi', voice: false })
    const all: unknown[] = []
    for (let i = 0; i <= 60; i++) {
      const tick = engine.onFix(fixAt({ lng: 106.7 + i * 0.0002, lat: 10.77 }, 1000 + i * 1600))
      all.push(...tick.announcements)
    }
    expect(all).toHaveLength(0)
  })
})

describe('route geometry sanity', () => {
  it('builds an eastbound test route', () => {
    const r = buildRoute()
    const first = r.geometry.coordinates[0]!
    const last = r.geometry.coordinates[r.geometry.coordinates.length - 1]!
    expect(
      bearingDegrees({ lng: first[0]!, lat: first[1]! }, { lng: last[0]!, lat: last[1]! }),
    ).toBeCloseTo(90, 0)
  })
})
