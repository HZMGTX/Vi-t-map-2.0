import { describe, expect, it } from 'vitest'
import { computeTheme } from './useDayNight'

// Ho Chi Minh City. Vietnam has no DST, and ICT is a fixed UTC+7, so a UTC
// instant maps to a predictable local time.
const HCMC = { lng: 106.7009, lat: 10.7769 }
const HANOI = { lng: 105.8542, lat: 21.0285 }

describe('computeTheme', () => {
  it('is day at local noon', () => {
    // 05:00Z == 12:00 ICT
    expect(computeTheme(new Date('2026-07-28T05:00:00Z'), HCMC)).toBe('day')
  })

  it('is night at local midnight', () => {
    // 17:00Z == 00:00 ICT next day
    expect(computeTheme(new Date('2026-07-28T17:00:00Z'), HCMC)).toBe('night')
  })

  it('is night in the small hours', () => {
    // 22:00Z == 05:00 ICT — before sunrise even with the pre-roll.
    expect(computeTheme(new Date('2026-07-27T22:00:00Z'), HCMC)).toBe('night')
  })

  it('is day in mid-afternoon', () => {
    // 08:00Z == 15:00 ICT
    expect(computeTheme(new Date('2026-07-28T08:00:00Z'), HCMC)).toBe('day')
  })

  it('is night late in the evening', () => {
    // 14:00Z == 21:00 ICT — well after sunset year-round in Vietnam.
    expect(computeTheme(new Date('2026-07-28T14:00:00Z'), HCMC)).toBe('night')
  })

  it('agrees between the north and south of the country at midday', () => {
    const at = new Date('2026-01-15T05:00:00Z')
    expect(computeTheme(at, HANOI)).toBe('day')
    expect(computeTheme(at, HCMC)).toBe('day')
  })

  it('handles both solstices without throwing', () => {
    for (const iso of ['2026-06-21T05:00:00Z', '2026-12-21T05:00:00Z']) {
      expect(['day', 'night']).toContain(computeTheme(new Date(iso), HANOI))
    }
  })
})
