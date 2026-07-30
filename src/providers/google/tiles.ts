import type { MapTheme, MapVariant, TileProvider } from '../types'
import { getKey, requireKey } from '../keys'
import { getSession, type SessionSpec } from './session'

/**
 * Google basemap, served through the Map Tiles API.
 *
 * Google's tiles are consumed as a plain raster source rather than through the
 * Maps JavaScript SDK. That is a deliberate trade: the SDK would bring Google's
 * own renderer and force every custom layer this app draws — 3D building
 * extrusions, the route line, alert pins, the vehicle puck — to be rewritten
 * against a second, less capable rendering API. Keeping one MapLibre renderer
 * means the Google basemap slots in underneath everything already built.
 *
 * Licensing note, stated plainly because it matters: the Map Tiles API is a
 * REST tile service and this is a supported way to consume it, but Google's
 * terms require their attribution to stay visible and forbid compositing their
 * tiles with a different base map. This app satisfies both — Google is the sole
 * base map when selected, and the viewport attribution is fetched and shown.
 */

const TILE_BASE = 'https://tile.googleapis.com/v1/2dtiles'
const VIEWPORT_URL = 'https://tile.googleapis.com/tile/v1/viewport'

/** Sessions resolved by warmUp, so getStyle can stay synchronous. */
const sessions = new Map<string, string>()

function specFor(theme: MapTheme, variant: MapVariant): SessionSpec {
  return {
    variant,
    theme,
    // Vietnamese labels on the basemap itself, matching the rest of the UI.
    language: 'vi-VN',
    region: 'VN',
    // Only the road map draws 3D extrusions on top; over imagery the footprints
    // are already visible in the photograph.
    hideBuildings: variant === 'roadmap',
  }
}

function specKey(spec: SessionSpec): string {
  return `${spec.variant}:${spec.theme}`
}

/** True when this variant shows photography rather than drawn cartography. */
export function isImagery(variant: MapVariant): boolean {
  return variant === 'satellite' || variant === 'hybrid'
}

export const googleTileProvider: TileProvider = {
  id: 'google-tiles',
  attribution: '© <a href="https://www.google.com/maps">Google</a>',
  variants: ['roadmap', 'satellite', 'hybrid', 'terrain'] as const,

  async warmUp(theme, variant = 'roadmap') {
    const spec = specFor(theme, variant)
    const key = specKey(spec)
    if (sessions.has(key)) return
    sessions.set(key, await getSession(spec))
  },

  getStyle(theme: MapTheme, variant: MapVariant = 'roadmap') {
    const spec = specFor(theme, variant)
    const session = sessions.get(specKey(spec))
    if (!session) {
      throw new Error(
        `google-tiles: warmUp(${theme}, ${variant}) must resolve before getStyle. ` +
          'Use resolveStyle() in src/providers rather than calling getStyle directly.',
      )
    }

    const url =
      `${TILE_BASE}/{z}/{x}/{y}` +
      `?session=${encodeURIComponent(session)}&key=${encodeURIComponent(requireKey('google'))}`

    // Imagery is dark by nature, so night styling is a no-op over it; the
    // background colour still matters for the brief moment before tiles land.
    const background = isImagery(variant) ? '#0b1020' : theme === 'night' ? '#1f2430' : '#e8eaed'

    return {
      version: 8,
      // Glyphs are needed by the app's own symbol layers (alert pins), which
      // survive the basemap swap. Google's raster tiles carry their own labels.
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: {
        google: {
          type: 'raster',
          tiles: [url],
          // Google returns 512px images for these tile coordinates when
          // scaleFactor2x is set. Declaring 256 keeps the geographic scale
          // correct and spends the extra pixels on sharpness, the standard
          // retina-raster arrangement.
          tileSize: 256,
          maxzoom: 22,
          attribution: '© Google',
        },
      },
      layers: [
        {
          id: 'background',
          type: 'background',
          paint: { 'background-color': background },
        },
        {
          id: 'google-basemap',
          type: 'raster',
          source: 'google',
          paint: { 'raster-opacity': 1 },
        },
      ],
    }
  },
}

/**
 * Google requires that the data-provider credits for the visible area be shown,
 * and they change as you pan — imagery over Vietnam is not always Google's own.
 * Returns the credit string, or null when it cannot be fetched.
 */
export async function viewportAttribution(
  theme: MapTheme,
  variant: MapVariant,
  bounds: { north: number; south: number; east: number; west: number },
  zoom: number,
  signal?: AbortSignal,
): Promise<string | null> {
  const key = getKey('google')
  if (!key) return null

  const session = sessions.get(specKey(specFor(theme, variant)))
  if (!session) return null

  const url = new URL(VIEWPORT_URL)
  url.searchParams.set('session', session)
  url.searchParams.set('key', key)
  url.searchParams.set('zoom', String(Math.round(zoom)))
  url.searchParams.set('north', bounds.north.toFixed(6))
  url.searchParams.set('south', bounds.south.toFixed(6))
  url.searchParams.set('east', bounds.east.toFixed(6))
  url.searchParams.set('west', bounds.west.toFixed(6))

  try {
    const res = await fetch(url, { signal })
    if (!res.ok) return null
    const data = (await res.json()) as { copyright?: string }
    return data.copyright ?? null
  } catch {
    // Attribution is best-effort; the static "© Google" credit remains shown.
    return null
  }
}

/** Test seam. */
export function __clearSessions(): void {
  sessions.clear()
}
