import { describe, expect, it } from 'vitest'
import type { Fix } from '@/providers/types'
import { AlertIndex } from './index'
import { AlertDetector } from './detector'
import type { Alert } from './types'

function alert(partial: Partial<Alert> & Pick<Alert, 'id' | 'kind' | 'position'>): Alert {
  return {
    bearing: null,
    speedLimitKph: null,
    name: null,
    source: 'osm',
    confidence: 0.8,
    updatedAt: 0,
    ...partial,
  }
}

function fix(lng: number, lat: number, speed = 14, heading: number | null = 90): Fix {
  return { position: { lng, lat }, speed, heading, accuracy: 5, timestamp: 0 }
}

// 0.001° of longitude here is ~109 m.
const ORIGIN = { lng: 106.7, lat: 10.77 }

describe('AlertIndex', () => {
  it('finds alerts within the radius and excludes those beyond it', () => {
    const index = new AlertIndex([
      alert({ id: 'near', kind: 'speed_camera', position: { lng: 106.7009, lat: 10.77 } }),
      alert({ id: 'far', kind: 'speed_camera', position: { lng: 106.75, lat: 10.77 } }),
    ])

    const hits = index.query(ORIGIN, 500)
    expect(hits.map((h) => h.alert.id)).toEqual(['near'])
  })

  it('returns results sorted by distance', () => {
    const index = new AlertIndex([
      alert({ id: 'b', kind: 'speed_camera', position: { lng: 106.7018, lat: 10.77 } }),
      alert({ id: 'a', kind: 'speed_camera', position: { lng: 106.7005, lat: 10.77 } }),
    ])
    expect(index.query(ORIGIN, 900).map((h) => h.alert.id)).toEqual(['a', 'b'])
  })

  it('filters out alerts facing the opposite direction of travel', () => {
    const index = new AlertIndex([
      alert({
        id: 'oncoming',
        kind: 'speed_camera',
        position: { lng: 106.7009, lat: 10.77 },
        // Faces west; we are driving east.
        bearing: 270,
      }),
    ])

    // This is the divided-highway case: without the filter every camera on the
    // opposite carriageway would fire.
    expect(index.query(ORIGIN, 500, 90)).toHaveLength(0)
    expect(index.query(ORIGIN, 500, 270)).toHaveLength(1)
  })

  it('keeps direction-agnostic alerts regardless of heading', () => {
    const index = new AlertIndex([
      alert({ id: 'both', kind: 'railway_crossing', position: { lng: 106.7009, lat: 10.77 } }),
    ])
    expect(index.query(ORIGIN, 500, 90)).toHaveLength(1)
    expect(index.query(ORIGIN, 500, 270)).toHaveLength(1)
  })

  it('supports adding and removing alerts at runtime', () => {
    const index = new AlertIndex()
    const a = alert({ id: 'x', kind: 'speed_camera', position: { lng: 106.7005, lat: 10.77 } })

    index.insert(a)
    expect(index.size).toBe(1)
    expect(index.query(ORIGIN, 500)).toHaveLength(1)

    index.remove('x')
    expect(index.size).toBe(0)
    expect(index.query(ORIGIN, 500)).toHaveLength(0)
  })

  it('replaces rather than duplicates when the same id is inserted twice', () => {
    const index = new AlertIndex()
    index.insert(alert({ id: 'x', kind: 'speed_camera', position: { lng: 106.7005, lat: 10.77 } }))
    index.insert(alert({ id: 'x', kind: 'speed_camera', position: { lng: 106.7006, lat: 10.77 } }))
    expect(index.size).toBe(1)
    expect(index.query(ORIGIN, 900)).toHaveLength(1)
  })
})

describe('AlertDetector', () => {
  it('announces a camera once and then respects the cooldown', () => {
    const index = new AlertIndex([
      alert({ id: 'cam', kind: 'speed_camera', position: { lng: 106.7018, lat: 10.77 } }),
    ])
    const detector = new AlertDetector(index)

    const first = detector.detect(fix(106.7, 10.77), 1000)
    expect(first.announcements).toHaveLength(1)

    // Immediately after, the same camera must not fire again.
    const second = detector.detect(fix(106.7001, 10.77), 2000)
    expect(second.announcements).toHaveLength(0)
  })

  it('does not speak alerts below the confidence floor', () => {
    const index = new AlertIndex([
      alert({
        id: 'unsure',
        kind: 'speed_camera',
        position: { lng: 106.7018, lat: 10.77 },
        // Below the 0.5 floor for cameras: shown, never spoken.
        confidence: 0.3,
      }),
    ])
    const detector = new AlertDetector(index)
    const result = detector.detect(fix(106.7, 10.77), 1000)

    expect(result.announcements).toHaveLength(0)
    expect(result.active).toHaveLength(1)
  })

  it('never speaks speed limits, which drive the roundel instead', () => {
    const index = new AlertIndex([
      alert({
        id: 'limit',
        kind: 'speed_limit',
        position: { lng: 106.7005, lat: 10.77 },
        speedLimitKph: 50,
      }),
    ])
    const detector = new AlertDetector(index)
    const result = detector.detect(fix(106.7, 10.77), 1000)

    expect(result.announcements).toHaveLength(0)
    expect(result.currentSpeedLimitKph).toBe(50)
  })

  it('reports over-speed only after it has been sustained', () => {
    const index = new AlertIndex([
      alert({
        id: 'limit',
        kind: 'speed_limit',
        position: { lng: 106.7005, lat: 10.77 },
        speedLimitKph: 50,
      }),
    ])
    const detector = new AlertDetector(index)

    // 25 m/s == 90 km/h, well over the 50 limit.
    const immediate = detector.detect(fix(106.7, 10.77, 25), 1000)
    expect(immediate.overSpeed).toBe(false)

    // A brief overtake should not trigger it...
    const brief = detector.detect(fix(106.7, 10.77, 25), 3000)
    expect(brief.overSpeed).toBe(false)

    // ...but a sustained excess should.
    const sustained = detector.detect(fix(106.7, 10.77, 25), 6000)
    expect(sustained.overSpeed).toBe(true)
  })

  it('clears over-speed once back under the limit', () => {
    const index = new AlertIndex([
      alert({
        id: 'limit',
        kind: 'speed_limit',
        position: { lng: 106.7005, lat: 10.77 },
        speedLimitKph: 50,
      }),
    ])
    const detector = new AlertDetector(index)

    detector.detect(fix(106.7, 10.77, 25), 1000)
    expect(detector.detect(fix(106.7, 10.77, 25), 6000).overSpeed).toBe(true)
    // 12 m/s == 43 km/h, under the limit.
    expect(detector.detect(fix(106.7, 10.77, 12), 7000).overSpeed).toBe(false)
  })

  it('tolerates a small margin over the limit without warning', () => {
    const index = new AlertIndex([
      alert({
        id: 'limit',
        kind: 'speed_limit',
        position: { lng: 106.7005, lat: 10.77 },
        speedLimitKph: 50,
      }),
    ])
    const detector = new AlertDetector(index)

    // 14.5 m/s == 52.2 km/h — within the 5% + 2 km/h tolerance.
    detector.detect(fix(106.7, 10.77, 14.5), 1000)
    expect(detector.detect(fix(106.7, 10.77, 14.5), 8000).overSpeed).toBe(false)
  })

  it('enforces a global gap so a dense stretch is not a monologue', () => {
    const index = new AlertIndex([
      alert({ id: 'a', kind: 'speed_camera', position: { lng: 106.7018, lat: 10.77 } }),
      alert({ id: 'b', kind: 'railway_crossing', position: { lng: 106.7019, lat: 10.77 } }),
    ])
    const detector = new AlertDetector(index)

    const first = detector.detect(fix(106.7, 10.77), 1000)
    expect(first.announcements).toHaveLength(1)

    // A second, different alert one second later must still wait.
    const second = detector.detect(fix(106.7001, 10.77), 2000)
    expect(second.announcements).toHaveLength(0)
  })

  it('scales the look-ahead with speed', () => {
    const index = new AlertIndex([
      // ~1.3 km ahead. The slow look-ahead floor is 300 m; at 33 m/s the
      // window opens to ~1.5 km, so only the fast case should see it.
      alert({ id: 'distant', kind: 'speed_camera', position: { lng: 106.712, lat: 10.77 } }),
    ])

    const slow = new AlertDetector(index).detect(fix(106.7, 10.77, 5), 1000)
    expect(slow.active).toHaveLength(0)

    const fast = new AlertDetector(index).detect(fix(106.7, 10.77, 33), 1000)
    expect(fast.active).toHaveLength(1)
  })

  it('returns nothing when the database is empty', () => {
    const detector = new AlertDetector(new AlertIndex())
    const result = detector.detect(fix(106.7, 10.77), 1000)
    expect(result.active).toHaveLength(0)
    expect(result.announcements).toHaveLength(0)
    expect(result.currentSpeedLimitKph).toBeNull()
  })
})
