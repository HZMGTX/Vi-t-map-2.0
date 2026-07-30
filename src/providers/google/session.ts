import type { MapTheme, MapVariant } from '../types'
import { requireKey } from '../keys'

/**
 * Google Map Tiles session tokens.
 *
 * Unlike every other tile service in this app, Google's 2D tile endpoint will
 * not serve a tile from a key alone: you first POST a session description and
 * receive a token that encodes the map type, language, region and styling. Every
 * subsequent tile URL carries that token.
 *
 * Tokens are valid for about two weeks, so they are cached in localStorage and
 * reused across reloads. Fetching a fresh one per page load would be a wasted
 * round trip on the critical path before the map can draw anything.
 */

const CREATE_SESSION_URL = 'https://tile.googleapis.com/v1/createSession'
const CACHE_PREFIX = 'vietmap.gsession.'
/** Refresh this far ahead of expiry so a long session never fails mid-drive. */
const REFRESH_MARGIN_MS = 60 * 60 * 1000

/**
 * Night styling for the road map.
 *
 * Google returns a daylight map by default; these are style rules in the same
 * shape the Maps JS API uses. The palette is matched to the app's own night
 * theme so switching basemap source doesn't change how night looks.
 */
const NIGHT_STYLES = [
  { elementType: 'geometry', stylers: [{ color: '#1f2430' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#9aa4b8' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#1f2430' }] },
  {
    featureType: 'road',
    elementType: 'geometry',
    stylers: [{ color: '#2b3140' }],
  },
  {
    featureType: 'road.arterial',
    elementType: 'geometry',
    stylers: [{ color: '#333a4d' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'geometry',
    stylers: [{ color: '#4a4030' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#f3d19c' }],
  },
  {
    featureType: 'water',
    elementType: 'geometry',
    stylers: [{ color: '#141a24' }],
  },
  {
    featureType: 'poi',
    elementType: 'geometry',
    stylers: [{ color: '#242b38' }],
  },
  {
    featureType: 'poi.park',
    elementType: 'geometry',
    stylers: [{ color: '#1d2b23' }],
  },
  {
    featureType: 'transit',
    elementType: 'geometry',
    stylers: [{ color: '#2b3140' }],
  },
] as const

/**
 * The app draws its own 3D building extrusions from vector data. Where those are
 * shown, Google's flat building fills underneath would double up and misalign,
 * so they are styled out of the raster tiles.
 */
const HIDE_BUILDINGS = [
  {
    featureType: 'landscape.man_made',
    elementType: 'geometry.fill',
    stylers: [{ visibility: 'off' }],
  },
] as const

export interface SessionSpec {
  variant: MapVariant
  theme: MapTheme
  language: string
  region: string
  /** Suppress Google's own building fills, for when 3D extrusions are drawn. */
  hideBuildings: boolean
}

interface SessionResponse {
  session: string
  /** Unix seconds, as a string. */
  expiry: string
  tileWidth: number
  tileHeight: number
  imageFormat: string
}

interface CachedSession {
  session: string
  /** Epoch milliseconds. */
  expiresAt: number
}

/** Google's own map-type names, which don't all match ours. */
function requestBody(spec: SessionSpec): Record<string, unknown> {
  const mapType =
    spec.variant === 'satellite' || spec.variant === 'hybrid'
      ? 'satellite'
      : spec.variant === 'terrain'
        ? 'terrain'
        : 'roadmap'

  const body: Record<string, unknown> = {
    mapType,
    language: spec.language,
    region: spec.region,
    // 2x tiles: head units and phones are both high-DPI, and Google charges per
    // session rather than per pixel, so there is no reason to serve a soft map.
    scale: 'scaleFactor2x',
    highDpi: true,
  }

  // Hybrid is satellite imagery with the road layer composited on top.
  if (spec.variant === 'hybrid') body.layerTypes = ['layerRoadmap']

  const styles = [
    ...(spec.theme === 'night' && mapType === 'roadmap' ? NIGHT_STYLES : []),
    ...(spec.hideBuildings && mapType === 'roadmap' ? HIDE_BUILDINGS : []),
  ]
  // Google rejects `styles` on satellite/terrain, and an empty array is a no-op
  // that only makes the cache key noisier.
  if (styles.length > 0) body.styles = styles

  return body
}

function cacheKey(spec: SessionSpec): string {
  return (
    CACHE_PREFIX +
    [spec.variant, spec.theme, spec.language, spec.region, spec.hideBuildings ? 'nb' : 'b'].join(
      ':',
    )
  )
}

function readCache(key: string): string | null {
  if (typeof localStorage === 'undefined') return null
  const raw = localStorage.getItem(key)
  if (!raw) return null
  try {
    const cached = JSON.parse(raw) as CachedSession
    if (cached.expiresAt - REFRESH_MARGIN_MS > Date.now()) return cached.session
  } catch {
    // Corrupt entry: fall through and mint a new one.
  }
  localStorage.removeItem(key)
  return null
}

function writeCache(key: string, session: string, expirySeconds: number): void {
  if (typeof localStorage === 'undefined') return
  const entry: CachedSession = { session, expiresAt: expirySeconds * 1000 }
  try {
    localStorage.setItem(key, JSON.stringify(entry))
  } catch {
    // Storage full or blocked — the token still works for this page load.
  }
}

/** In-flight requests, so a burst of callers shares one round trip. */
const pending = new Map<string, Promise<string>>()

export async function getSession(spec: SessionSpec): Promise<string> {
  const key = cacheKey(spec)

  const cached = readCache(key)
  if (cached) return cached

  const existing = pending.get(key)
  if (existing) return existing

  const request = (async () => {
    const url = `${CREATE_SESSION_URL}?key=${encodeURIComponent(requireKey('google'))}`
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody(spec)),
    })

    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error(`Google createSession ${res.status}: ${detail.slice(0, 200)}`)
    }

    const data = (await res.json()) as SessionResponse
    if (!data.session) throw new Error('Google createSession returned no session token')

    const expirySeconds = Number(data.expiry)
    if (Number.isFinite(expirySeconds)) writeCache(key, data.session, expirySeconds)

    return data.session
  })()

  pending.set(key, request)
  try {
    return await request
  } finally {
    pending.delete(key)
  }
}

/** Test seam: drop cached tokens so a spec can be re-requested. */
export function __clearSessionCache(): void {
  pending.clear()
  if (typeof localStorage === 'undefined') return
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(CACHE_PREFIX)) localStorage.removeItem(key)
  }
}

export const __test = { requestBody, cacheKey }
