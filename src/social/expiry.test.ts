import { describe, expect, it } from 'vitest'
import {
  applyVote,
  confidenceFor,
  DECAY,
  expiresAtFor,
  isLive,
  merge,
  shouldMerge,
} from './expiry'
import type { IncidentReport } from './types'

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const T0 = 1_800_000_000_000

function report(partial: Partial<IncidentReport> = {}): IncidentReport {
  return {
    id: 'r1',
    kind: 'jam',
    position: { lng: 106.7, lat: 10.77 },
    bearing: null,
    note: null,
    roadName: null,
    reportedAt: T0,
    expiresAt: expiresAtFor(partial.kind ?? 'jam', T0),
    upvotes: 0,
    downvotes: 0,
    reportCount: 1,
    deviceId: 'device-a',
    syncState: 'local',
    ...partial,
  }
}

describe('expiresAtFor', () => {
  it('gives short-lived kinds a short life', () => {
    // A police sighting is stale within the hour; roadworks are not.
    expect(expiresAtFor('police', T0) - T0).toBe(DECAY.police.baseMs)
    expect(expiresAtFor('roadwork', T0) - T0).toBeGreaterThan(expiresAtFor('police', T0) - T0)
  })

  it('extends life with confirmations', () => {
    const base = expiresAtFor('jam', T0)
    const confirmed = expiresAtFor('jam', T0, 3)
    expect(confirmed).toBeGreaterThan(base)
  })

  it('caps however many confirmations arrive', () => {
    const absurd = expiresAtFor('jam', T0, 1000)
    expect(absurd - T0).toBe(DECAY.jam.maxMs)
  })

  it('never expires cameras, which are infrastructure', () => {
    expect(expiresAtFor('camera', T0)).toBe(Number.POSITIVE_INFINITY)
  })

  it('ignores negative net votes when computing life', () => {
    expect(expiresAtFor('jam', T0, -5)).toBe(expiresAtFor('jam', T0, 0))
  })
})

describe('isLive', () => {
  it('is live before expiry and dead after', () => {
    const r = report({ kind: 'jam' })
    expect(isLive(r, T0 + MINUTE)).toBe(true)
    expect(isLive(r, T0 + 2 * HOUR)).toBe(false)
  })

  it('is killed by enough downvotes even before expiry', () => {
    const r = report({ kind: 'jam', downvotes: DECAY.jam.killThreshold })
    expect(isLive(r, T0 + MINUTE)).toBe(false)
  })

  it('survives downvotes that are cancelled out by upvotes', () => {
    const r = report({ kind: 'jam', downvotes: 2, upvotes: 2 })
    expect(isLive(r, T0 + MINUTE)).toBe(true)
  })

  it('keeps a camera alive indefinitely unless denied', () => {
    expect(isLive(report({ kind: 'camera' }), T0 + 365 * 24 * HOUR)).toBe(true)
    expect(
      isLive(report({ kind: 'camera', downvotes: DECAY.camera.killThreshold }), T0 + MINUTE),
    ).toBe(false)
  })
})

describe('confidenceFor', () => {
  it('starts a lone unconfirmed report low', () => {
    // Deliberately below the threshold at which alerts are spoken.
    expect(confidenceFor(report())).toBeLessThan(0.5)
  })

  it('rises with upvotes and independent sightings', () => {
    const lone = confidenceFor(report())
    const confirmed = confidenceFor(report({ upvotes: 3, reportCount: 3 }))
    expect(confirmed).toBeGreaterThan(lone)
  })

  it('falls with downvotes', () => {
    expect(confidenceFor(report({ downvotes: 2 }))).toBeLessThan(confidenceFor(report()))
  })

  it('stays within 0..0.95', () => {
    expect(confidenceFor(report({ upvotes: 500, reportCount: 500 }))).toBeLessThanOrEqual(0.95)
    expect(confidenceFor(report({ downvotes: 500 }))).toBeGreaterThanOrEqual(0)
  })
})

describe('applyVote', () => {
  it('records an upvote and pushes expiry out', () => {
    const before = report({ kind: 'jam' })
    const after = applyVote(before, 1)
    expect(after.upvotes).toBe(1)
    expect(after.expiresAt).toBeGreaterThan(before.expiresAt)
  })

  it('records a downvote without extending life', () => {
    const before = report({ kind: 'jam' })
    const after = applyVote(before, -1)
    expect(after.downvotes).toBe(1)
    expect(after.expiresAt).toBeLessThanOrEqual(before.expiresAt)
  })
})

describe('merge', () => {
  it('merges same-kind reports that are close in space and time', () => {
    const a = report()
    const b = report({ id: 'r2', reportedAt: T0 + MINUTE })
    expect(shouldMerge(a, b, 30)).toBe(true)
  })

  it('does not merge different kinds', () => {
    expect(shouldMerge(report({ kind: 'jam' }), report({ kind: 'flood' }), 10)).toBe(false)
  })

  it('does not merge reports that are far apart', () => {
    expect(shouldMerge(report(), report({ id: 'r2' }), 500)).toBe(false)
  })

  it('does not merge reports separated by a long gap', () => {
    const later = report({ id: 'r2', reportedAt: T0 + 30 * MINUTE })
    expect(shouldMerge(report(), later, 10)).toBe(false)
  })

  it('treats an independent sighting as a confirmation', () => {
    const existing = report({ kind: 'jam' })
    const merged = merge(existing, report({ id: 'r2', reportedAt: T0 + MINUTE }))
    expect(merged.reportCount).toBe(2)
    // More corroboration means it should outlive the original.
    expect(merged.expiresAt).toBeGreaterThan(existing.expiresAt)
    expect(confidenceFor(merged)).toBeGreaterThan(confidenceFor(existing))
  })
})
