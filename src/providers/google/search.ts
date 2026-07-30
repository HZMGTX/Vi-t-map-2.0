import type { LngLat, Place, SearchProvider, Suggestion } from '../types'
import { requireKey } from '../keys'

/**
 * Google Places (New) for search, Geocoding for reverse lookup.
 *
 * Two APIs because Places has no reverse-geocode: turning a coordinate into a
 * street address is the Geocoding API's job, and that is the call behind the
 * address line on a tapped building.
 *
 * The New Places API requires an explicit field mask on every request — omit it
 * and the call fails with 400 rather than returning defaults. Masks are kept
 * narrow deliberately: Places bills by the fields requested, and asking for
 * photos or opening hours on every keystroke would be expensive for data the
 * suggestion list never shows.
 */

const PLACES_BASE = 'https://places.googleapis.com/v1'
const GEOCODE_URL = 'https://maps.googleapis.com/maps/api/geocode/json'

/** Bias radius for type-ahead. Wide enough to cross a city, tight enough to rank. */
const BIAS_RADIUS_M = 50_000

const AUTOCOMPLETE_MASK = [
  'suggestions.placePrediction.placeId',
  'suggestions.placePrediction.structuredFormat',
  'suggestions.placePrediction.types',
  'suggestions.placePrediction.distanceMeters',
].join(',')

const PLACE_FIELDS = ['id', 'displayName', 'formattedAddress', 'location', 'primaryType'].join(',')

const SEARCH_TEXT_MASK = PLACE_FIELDS.split(',')
  .map((f) => `places.${f}`)
  .join(',')

interface PlacesLatLng {
  latitude?: number
  longitude?: number
}

interface PlaceResource {
  id?: string
  displayName?: { text?: string }
  formattedAddress?: string
  location?: PlacesLatLng
  primaryType?: string
}

interface AutocompleteResponse {
  suggestions?: {
    placePrediction?: {
      placeId?: string
      structuredFormat?: {
        mainText?: { text?: string }
        secondaryText?: { text?: string }
      }
      types?: string[]
      distanceMeters?: number
    }
  }[]
}

async function postPlaces<T>(
  path: string,
  body: unknown,
  fieldMask: string,
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(`${PLACES_BASE}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': requireKey('google'),
      'X-Goog-FieldMask': fieldMask,
    },
    body: JSON.stringify(body),
    signal,
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`Google Places ${path} ${res.status}: ${detail.slice(0, 200)}`)
  }
  return (await res.json()) as T
}

function locationBias(near: LngLat | undefined) {
  if (!near) return undefined
  return {
    circle: {
      center: { latitude: near.lat, longitude: near.lng },
      radius: BIAS_RADIUS_M,
    },
  }
}

function resourceToPlace(p: PlaceResource, fallbackId: string): Place | null {
  const lat = p.location?.latitude
  const lng = p.location?.longitude
  if (typeof lat !== 'number' || typeof lng !== 'number') return null
  return {
    id: p.id ?? fallbackId,
    name: p.displayName?.text ?? p.formattedAddress ?? '',
    address: p.formattedAddress ?? '',
    position: { lng, lat },
    category: p.primaryType ?? null,
  }
}

export const googleSearchProvider: SearchProvider = {
  id: 'google-search',

  async autocomplete(query, near, signal) {
    const q = query.trim()
    if (q.length < 2) return []

    const data = await postPlaces<AutocompleteResponse>(
      '/places:autocomplete',
      {
        input: q,
        languageCode: 'vi',
        regionCode: 'VN',
        // Confine results to Vietnam: a driver here searching "Cho Lon" wants
        // the district, not a restaurant in another country.
        includedRegionCodes: ['vn'],
        locationBias: locationBias(near),
        // Supplying an origin is what makes Google fill in distanceMeters.
        ...(near ? { origin: { latitude: near.lat, longitude: near.lng } } : {}),
      },
      AUTOCOMPLETE_MASK,
      signal,
    )

    return (data.suggestions ?? [])
      .map((s): Suggestion | null => {
        const p = s.placePrediction
        if (!p?.placeId) return null
        return {
          id: p.placeId,
          label: p.structuredFormat?.mainText?.text ?? '',
          subLabel: p.structuredFormat?.secondaryText?.text ?? '',
          // Autocomplete never returns coordinates; detail() resolves them.
          position: null,
          refId: p.placeId,
          distanceMeters:
            typeof p.distanceMeters === 'number' ? Math.round(p.distanceMeters) : null,
          category: p.types?.[0] ?? null,
        }
      })
      .filter((s): s is Suggestion => s !== null && s.label.length > 0)
  },

  async geocode(query, near, signal) {
    const data = await postPlaces<{ places?: PlaceResource[] }>(
      '/places:searchText',
      {
        textQuery: query.trim(),
        languageCode: 'vi',
        regionCode: 'VN',
        locationBias: locationBias(near),
      },
      SEARCH_TEXT_MASK,
      signal,
    )
    return (data.places ?? [])
      .map((p, i) => resourceToPlace(p, `google:search:${i}`))
      .filter((p): p is Place => p !== null)
  },

  async reverse(position, signal) {
    const url = new URL(GEOCODE_URL)
    url.searchParams.set('latlng', `${position.lat.toFixed(6)},${position.lng.toFixed(6)}`)
    url.searchParams.set('language', 'vi')
    url.searchParams.set('region', 'vn')
    url.searchParams.set('key', requireKey('google'))

    const res = await fetch(url, { signal })
    if (!res.ok) throw new Error(`Google geocode ${res.status}`)

    const data = (await res.json()) as {
      status?: string
      results?: {
        place_id?: string
        formatted_address?: string
        types?: string[]
        geometry?: { location?: { lat?: number; lng?: number } }
      }[]
    }
    // ZERO_RESULTS over water or unmapped land is normal, not a failure.
    if (data.status !== 'OK') return null

    const first = data.results?.[0]
    const lat = first?.geometry?.location?.lat
    const lng = first?.geometry?.location?.lng
    if (!first || typeof lat !== 'number' || typeof lng !== 'number') return null

    // Google's first result is the most specific — usually a street address,
    // which is exactly the granularity wanted for "which house is this".
    return {
      id: first.place_id ?? 'google:reverse',
      name: first.formatted_address?.split(',')[0]?.trim() ?? '',
      address: first.formatted_address ?? '',
      position: { lng, lat },
      category: first.types?.[0] ?? null,
    }
  },

  async detail(suggestion, signal) {
    if (!suggestion.refId) {
      return suggestion.position
        ? {
            id: suggestion.id,
            name: suggestion.label,
            address: suggestion.subLabel,
            position: suggestion.position,
            category: suggestion.category,
          }
        : null
    }

    const res = await fetch(`${PLACES_BASE}/places/${encodeURIComponent(suggestion.refId)}`, {
      headers: {
        'X-Goog-Api-Key': requireKey('google'),
        'X-Goog-FieldMask': PLACE_FIELDS,
        'Accept-Language': 'vi',
      },
      signal,
    })
    if (!res.ok) throw new Error(`Google place detail ${res.status}`)

    const place = (await res.json()) as PlaceResource
    return resourceToPlace(place, suggestion.id)
  },
}
