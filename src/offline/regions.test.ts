import { describe, expect, it } from 'vitest'
import { countTiles, estimateBytes, formatBytes, REGIONS, tileRange, tilesForRegion } from './regions'

describe('tileRange', () => {
  it('covers the whole world at zoom 0 with a single tile', () => {
    const r = tileRange([-180, -85, 180, 85], 0)
    expect(r).toEqual({ minX: 0, maxX: 1, minY: 0, maxY: 0 })
  })

  it('places Vietnamese cities in the correct slippy-map tiles at zoom 10', () => {
    // Ho Chi Minh City centre.
    const hcmc = tileRange([106.7, 10.77, 106.71, 10.78], 10)
    expect(hcmc.minX).toBe(815)
    expect(hcmc.maxY).toBe(481)

    // Hanoi sits north and slightly west, so a lower x and a lower y.
    const hanoi = tileRange([105.85, 21.03, 105.86, 21.04], 10)
    expect(hanoi.minX).toBe(813)
    expect(hanoi.maxY).toBe(450)
    expect(hanoi.maxY).toBeLessThan(hcmc.maxY)
  })

  it('produces a wider range at higher zoom', () => {
    const low = tileRange([106.5, 10.6, 106.9, 10.95], 10)
    const high = tileRange([106.5, 10.6, 106.9, 10.95], 14)
    expect(high.maxX - high.minX).toBeGreaterThan(low.maxX - low.minX)
  })

  it('orders y from north to south', () => {
    const r = tileRange([106.5, 10.6, 106.9, 10.95], 12)
    // Higher latitude means a lower tile y, so minY corresponds to the north
    // edge and must not exceed maxY.
    expect(r.minY).toBeLessThanOrEqual(r.maxY)
  })
})

describe('tilesForRegion', () => {
  it('builds URLs from the template across the zoom range', () => {
    const region = {
      id: 'test',
      nameVi: 'Test',
      nameEn: 'Test',
      bbox: [106.7, 10.77, 106.72, 10.79] as [number, number, number, number],
      minZoom: 12,
      maxZoom: 13,
    }

    const urls = tilesForRegion(region, 'https://tiles/{z}/{x}/{y}.png')

    expect(urls.length).toBe(countTiles(region))
    expect(urls.every((u) => /^https:\/\/tiles\/\d+\/\d+\/\d+\.png$/.test(u))).toBe(true)
    expect(urls.some((u) => u.includes('/12/'))).toBe(true)
    expect(urls.some((u) => u.includes('/13/'))).toBe(true)
  })

  it('produces no duplicate tile URLs', () => {
    const region = REGIONS.find((r) => r.id === 'danang')!
    const urls = tilesForRegion(region, '{z}/{x}/{y}')
    expect(new Set(urls).size).toBe(urls.length)
  })
})

describe('region definitions', () => {
  it('gives every region a well-formed bbox', () => {
    for (const region of REGIONS) {
      const [west, south, east, north] = region.bbox
      expect(west).toBeLessThan(east)
      expect(south).toBeLessThan(north)
      // Everything should sit inside Vietnam's rough extent.
      expect(west).toBeGreaterThan(101)
      expect(east).toBeLessThan(110)
      expect(south).toBeGreaterThan(8)
      expect(north).toBeLessThan(24)
    }
  })

  it('has a sane zoom range for every region', () => {
    for (const region of REGIONS) {
      expect(region.minZoom).toBeLessThanOrEqual(region.maxZoom)
      expect(region.maxZoom).toBeLessThanOrEqual(16)
    }
  })

  it('keeps every city region to a size a phone can hold', () => {
    for (const region of REGIONS) {
      // Under 1 GB. The country overview is deliberately shallow for this reason.
      expect(estimateBytes(region)).toBeLessThan(1024 ** 3)
    }
  })

  it('uses unique ids', () => {
    expect(new Set(REGIONS.map((r) => r.id)).size).toBe(REGIONS.length)
  })
})

describe('formatBytes', () => {
  it('scales the unit to the magnitude', () => {
    expect(formatBytes(500 * 1024)).toBe('500 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5 MB')
    expect(formatBytes(2 * 1024 ** 3)).toBe('2.0 GB')
  })
})
