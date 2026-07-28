import { describe, expect, it } from 'vitest'
import { parseAlertFile } from './index'

describe('parseAlertFile', () => {
  it('decodes the compact columnar format', () => {
    const alerts = parseAlertFile({
      version: 2,
      generatedAt: '2026-07-28T09:00:00.000Z',
      kinds: ['speed_camera', 'railway_crossing'],
      sources: ['osm', 'community'],
      rows: [
        ['osm:node:1', 0, 10.7769, 106.7009, 90, 60, 0, 0.75, 'Cam A'],
        ['community:2', 1, 10.78, 106.71, null, null, 1, 0.3, null],
      ],
    })

    expect(alerts).toHaveLength(2)

    expect(alerts[0]).toEqual({
      id: 'osm:node:1',
      kind: 'speed_camera',
      position: { lat: 10.7769, lng: 106.7009 },
      bearing: 90,
      speedLimitKph: 60,
      name: 'Cam A',
      source: 'osm',
      confidence: 0.75,
      updatedAt: Date.parse('2026-07-28T09:00:00.000Z'),
    })

    expect(alerts[1]?.kind).toBe('railway_crossing')
    expect(alerts[1]?.source).toBe('community')
    expect(alerts[1]?.bearing).toBeNull()
    expect(alerts[1]?.name).toBeNull()
  })

  it('skips rows whose kind or source index is out of range', () => {
    const alerts = parseAlertFile({
      version: 2,
      kinds: ['speed_camera'],
      sources: ['osm'],
      rows: [
        ['ok', 0, 10.77, 106.7, null, null, 0, 0.8, null],
        // Dangling indices would otherwise produce alerts with undefined kinds.
        ['bad-kind', 9, 10.77, 106.7, null, null, 0, 0.8, null],
        ['bad-source', 0, 10.77, 106.7, null, null, 9, 0.8, null],
      ],
    })
    expect(alerts.map((a) => a.id)).toEqual(['ok'])
  })

  it('skips rows with non-numeric coordinates', () => {
    const alerts = parseAlertFile({
      version: 2,
      kinds: ['speed_camera'],
      sources: ['osm'],
      rows: [['broken', 0, null, 106.7, null, null, 0, 0.8, null]],
    })
    expect(alerts).toHaveLength(0)
  })

  it('still reads the older object-per-alert format', () => {
    const alerts = parseAlertFile({
      version: 1,
      alerts: [
        {
          id: 'legacy',
          kind: 'speed_camera',
          position: { lat: 10.77, lng: 106.7 },
          bearing: null,
          speedLimitKph: null,
          name: null,
          source: 'osm',
          confidence: 0.75,
          updatedAt: 0,
        },
      ],
    })
    expect(alerts.map((a) => a.id)).toEqual(['legacy'])
  })

  it('returns nothing for an unrecognised payload', () => {
    expect(parseAlertFile({})).toEqual([])
    expect(parseAlertFile({ rows: 'not an array' })).toEqual([])
  })
})
