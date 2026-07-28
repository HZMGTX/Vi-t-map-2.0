import type { Fix, LngLat } from '@/providers/types'

/**
 * Geolocation, normalised.
 *
 * The web and native (Capacitor) sources differ enough that the rest of the app
 * should never touch `navigator.geolocation` directly. Everything downstream
 * consumes `Fix` objects from a `LocationSource`.
 *
 * A `SimulatedSource` lives alongside the real one because navigation cannot be
 * developed or tested by actually driving — replaying a route is the only
 * practical way to exercise the engine.
 */

export type GeolocationErrorKind = 'permission-denied' | 'unavailable' | 'timeout' | 'unsupported'

export interface LocationSource {
  readonly id: string
  start(onFix: (fix: Fix) => void, onError: (kind: GeolocationErrorKind) => void): void
  stop(): void
}

function toFix(p: GeolocationPosition): Fix {
  return {
    position: { lng: p.coords.longitude, lat: p.coords.latitude },
    speed: typeof p.coords.speed === 'number' ? p.coords.speed : null,
    // `heading` is null when stationary on most devices; the nav engine derives
    // a bearing from consecutive fixes in that case rather than spinning the puck.
    heading: typeof p.coords.heading === 'number' ? p.coords.heading : null,
    accuracy: p.coords.accuracy,
    timestamp: p.timestamp,
  }
}

function mapError(err: GeolocationPositionError): GeolocationErrorKind {
  switch (err.code) {
    case err.PERMISSION_DENIED:
      return 'permission-denied'
    case err.TIMEOUT:
      return 'timeout'
    default:
      return 'unavailable'
  }
}

export class BrowserLocationSource implements LocationSource {
  readonly id = 'browser'
  private watchId: number | null = null

  start(onFix: (fix: Fix) => void, onError: (kind: GeolocationErrorKind) => void): void {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      onError('unsupported')
      return
    }
    this.stop()
    this.watchId = navigator.geolocation.watchPosition(
      (p) => onFix(toFix(p)),
      (e) => onError(mapError(e)),
      {
        enableHighAccuracy: true,
        // A stale fix is worse than none while navigating.
        maximumAge: 2000,
        timeout: 15000,
      },
    )
  }

  stop(): void {
    if (this.watchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(this.watchId)
    }
    this.watchId = null
  }
}

/**
 * Replays a fixed list of coordinates at a chosen speed. Drives development,
 * unit tests, and the demo mode — no GPS hardware needed.
 */
export class SimulatedLocationSource implements LocationSource {
  readonly id = 'simulated'
  private timer: ReturnType<typeof setInterval> | null = null
  private index = 0

  constructor(
    private readonly path: LngLat[],
    private readonly speedMps = 14,
    private readonly tickMs = 1000,
  ) {}

  start(onFix: (fix: Fix) => void): void {
    this.stop()
    this.index = 0
    this.timer = setInterval(() => {
      const current = this.path[this.index]
      if (!current) {
        this.stop()
        return
      }
      const next = this.path[this.index + 1] ?? current
      onFix({
        position: current,
        speed: this.speedMps,
        heading: bearing(current, next),
        accuracy: 5,
        timestamp: Date.now(),
      })
      this.index += 1
    }, this.tickMs)
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer)
    this.timer = null
  }
}

function bearing(a: LngLat, b: LngLat): number {
  const rad = Math.PI / 180
  const y = Math.sin((b.lng - a.lng) * rad) * Math.cos(b.lat * rad)
  const x =
    Math.cos(a.lat * rad) * Math.sin(b.lat * rad) -
    Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lng - a.lng) * rad)
  return (Math.atan2(y, x) / rad + 360) % 360
}

/**
 * Picks the right source for wherever the app is running.
 *
 * Inside the native shell this is the Capacitor plugin, which keeps delivering
 * fixes with the screen off; in a browser it is `watchPosition`, which does not.
 * Nothing upstream needs to know which one it got.
 */
export async function createLocationSource(): Promise<LocationSource> {
  const { isNative, NativeLocationSource } = await import('./native')
  return isNative() ? new NativeLocationSource() : new BrowserLocationSource()
}

/** One-shot position request, used to centre the map on first load. */
export function getCurrentPosition(): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('unsupported'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(toFix(p)),
      (e) => reject(new Error(mapError(e))),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
    )
  })
}
