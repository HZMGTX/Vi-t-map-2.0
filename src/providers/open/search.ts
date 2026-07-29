import type { LngLat, Place, SearchProvider, Suggestion } from '../types'
import { haversineMeters } from '@/lib/geo'

/**
 * Photon (Komoot) for type-ahead + Nominatim for reverse geocoding.
 *
 * Photon is used for autocomplete because it is built for prefix search, returns
 * coordinates inline (so no second round-trip), and — verified against the live
 * service — handles Vietnamese without diacritics: "Ben Thanh" returns
 * "Chợ Bến Thành, Thành phố Hồ Chí Minh". That accent-insensitivity matters a
 * lot for drivers typing on a phone keyboard.
 *
 * Nominatim handles reverse because Photon's reverse endpoint is less precise
 * for house numbers.
 *
 * Both are free public instances with strict rate limits — development only.
 */

const PHOTON = 'https://photon.komoot.io/api'
const NOMINATIM = 'https://nominatim.openstreetmap.org/reverse'

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] }
  properties?: Record<string, unknown>
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null
}

/** Build the secondary line from whichever admin fields the record happens to carry. */
function buildSubLabel(p: Record<string, unknown>): string {
  const parts = [
    str(p.street),
    str(p.district),
    str(p.city) ?? str(p.county),
    str(p.state),
    str(p.country),
  ].filter((x): x is string => x !== null)

  // De-duplicate: Photon often repeats the city in two fields.
  return [...new Set(parts)].join(', ')
}

function featureToSuggestion(f: PhotonFeature, index: number, near?: LngLat): Suggestion | null {
  const coords = f.geometry?.coordinates
  const p = f.properties ?? {}
  const name = str(p.name) ?? str(p.street) ?? str(p.city)
  if (!name) return null

  const position: LngLat | null =
    Array.isArray(coords) && coords.length === 2 && typeof coords[0] === 'number'
      ? { lng: coords[0], lat: coords[1] }
      : null

  const osmId = str(p.osm_id) ?? String(p.osm_id ?? index)

  return {
    id: `photon:${p.osm_type ?? 'x'}:${osmId}:${index}`,
    label: name,
    subLabel: buildSubLabel(p),
    position,
    refId: null,
    distanceMeters: position && near ? Math.round(haversineMeters(near, position)) : null,
    category: str(p.osm_value),
  }
}

async function photonSearch(
  query: string,
  near: LngLat | undefined,
  limit: number,
  signal: AbortSignal | undefined,
): Promise<Suggestion[]> {
  const url = new URL(PHOTON)
  url.searchParams.set('q', query)
  url.searchParams.set('limit', String(limit))
  // Bias toward the driver's current position so nearby matches rank first.
  if (near) {
    url.searchParams.set('lat', near.lat.toFixed(6))
    url.searchParams.set('lon', near.lng.toFixed(6))
  }

  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`Photon ${res.status}`)
  const data = (await res.json()) as { features?: PhotonFeature[] }

  return (data.features ?? [])
    .map((f, i) => featureToSuggestion(f, i, near))
    .filter((s): s is Suggestion => s !== null)
}

function suggestionToPlace(s: Suggestion): Place | null {
  if (!s.position) return null
  return {
    id: s.id,
    name: s.label,
    address: s.subLabel,
    position: s.position,
    category: s.category,
  }
}

export const openSearchProvider: SearchProvider = {
  id: 'photon+nominatim',

  async autocomplete(query, near, signal) {
    const q = query.trim()
    if (q.length < 2) return []
    return photonSearch(q, near, 8, signal)
  },

  async geocode(query, near, signal) {
    const q = query.trim()
    if (q.length === 0) return []
    const suggestions = await photonSearch(q, near, 10, signal)
    return suggestions.map(suggestionToPlace).filter((p): p is Place => p !== null)
  },

  async reverse(position, signal) {
    const url = new URL(NOMINATIM)
    url.searchParams.set('lat', position.lat.toFixed(6))
    url.searchParams.set('lon', position.lng.toFixed(6))
    url.searchParams.set('format', 'jsonv2')
    url.searchParams.set('zoom', '18')

    const res = await fetch(url, {
      signal,
      // Nominatim rejects requests without an identifying User-Agent/Referer.
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) return null

    const data = (await res.json()) as {
      display_name?: string
      name?: string
      address?: Record<string, string>
    }
    const display = str(data.display_name)
    if (!display) return null

    const parts = display.split(',').map((s) => s.trim())
    const name = str(data.name) ?? parts[0] ?? display

    return {
      id: `nominatim:${position.lat.toFixed(5)},${position.lng.toFixed(5)}`,
      name,
      address: parts.slice(1).join(', ') || display,
      position,
      category: null,
    }
  },

  async detail(suggestion) {
    // Photon inlines coordinates, so there is nothing further to fetch. The
    // Vietmap provider overrides this with a real place-detail call.
    return suggestionToPlace(suggestion)
  },
}
