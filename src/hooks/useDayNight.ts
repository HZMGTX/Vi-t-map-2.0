import { useEffect } from 'react'
import { useAppStore } from '@/store'
import type { LngLat, MapTheme } from '@/providers/types'

/**
 * Automatic day/night switching.
 *
 * Uses a compact solar-position calculation rather than a dependency: we only
 * need sunrise/sunset to the nearest few minutes. Vietnam sits between roughly
 * 8°N and 23°N, where twilight is short (about 20–25 minutes), so the theme
 * flips with a modest pre-roll either side.
 */

const PREROLL_MINUTES = 25

/** Sunrise/sunset in fractional hours UTC for a date and location. */
function solarEvents(date: Date, coord: LngLat): { sunrise: number; sunset: number } | null {
  const rad = Math.PI / 180
  const start = Date.UTC(date.getUTCFullYear(), 0, 0)
  const dayOfYear = Math.floor((date.getTime() - start) / 86_400_000)

  // Solar declination (Cooper's equation).
  const declination = 23.45 * rad * Math.sin(((360 / 365) * (dayOfYear - 81)) * rad)
  const latRad = coord.lat * rad

  const cosHourAngle = -Math.tan(latRad) * Math.tan(declination)
  // Polar day/night — cannot happen in Vietnam, but the guard keeps the
  // function correct if it is ever reused elsewhere.
  if (cosHourAngle < -1 || cosHourAngle > 1) return null

  const hourAngle = Math.acos(cosHourAngle) / rad
  const solarNoonUtc = 12 - coord.lng / 15

  return {
    sunrise: solarNoonUtc - hourAngle / 15,
    sunset: solarNoonUtc + hourAngle / 15,
  }
}

export function computeTheme(now: Date, coord: LngLat): MapTheme {
  const events = solarEvents(now, coord)
  if (!events) return 'day'

  const hoursUtc = now.getUTCHours() + now.getUTCMinutes() / 60
  const preroll = PREROLL_MINUTES / 60

  const isDay = hoursUtc >= events.sunrise - preroll && hoursUtc <= events.sunset + preroll
  return isDay ? 'day' : 'night'
}

export function useDayNight(): void {
  const themeMode = useAppStore((s) => s.themeMode)
  const theme = useAppStore((s) => s.theme)

  useEffect(() => {
    if (themeMode !== 'auto') {
      useAppStore.getState().setTheme(themeMode)
      return
    }

    const apply = () => {
      const coord = useAppStore.getState().fix?.position ?? { lng: 106.7, lat: 10.78 }
      useAppStore.getState().setTheme(computeTheme(new Date(), coord))
    }

    apply()
    // Re-evaluate every 10 minutes; the transition only needs minute accuracy.
    const timer = setInterval(apply, 10 * 60 * 1000)
    return () => clearInterval(timer)
  }, [themeMode])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
}
