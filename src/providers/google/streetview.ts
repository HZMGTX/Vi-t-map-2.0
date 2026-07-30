import type { LngLat, StreetViewPano, StreetViewProvider } from '../types'
import { getKey, requireKey } from '../keys'
import { bearingDegrees, haversineMeters } from '@/lib/geo'

/**
 * Street View — an actual photograph of the house you tapped.
 *
 * This is the one thing no amount of map data substitutes for. Footprint,
 * height and storey count describe a building; a photograph identifies it. When
 * someone says "let me see the house", this is what they mean.
 *
 * Coverage in Vietnam is good along roads in the major cities and thin in rural
 * areas and alleys, so every call is availability-checked first via the metadata
 * endpoint. That check is free — Google does not bill for metadata requests —
 * which means the UI can hide the panel entirely rather than showing a broken
 * image or a grey "no imagery" tile.
 */

const METADATA_URL = 'https://maps.googleapis.com/maps/api/streetview/metadata'
const IMAGE_URL = 'https://maps.googleapis.com/maps/api/streetview'
const EMBED_URL = 'https://www.google.com/maps/embed/v1/streetview'

/** How far to look for a camera position. Vietnamese alleys need the slack. */
const DEFAULT_RADIUS_M = 60

interface MetadataResponse {
  status: string
  pano_id?: string
  location?: { lat: number; lng: number }
  date?: string
  copyright?: string
}

/**
 * Field of view, narrowed as the camera gets further away.
 *
 * A fixed FOV either crops the building when the camera is close or leaves it a
 * speck when the camera is across a wide street. Narrowing with distance keeps
 * the subject roughly the same size in frame — the same thing a person does by
 * zooming.
 */
export function fieldOfView(distanceMeters: number): number {
  if (distanceMeters <= 15) return 90
  if (distanceMeters >= 80) return 45
  // Linear taper between the two, rounded to keep URLs cacheable.
  return Math.round(90 - ((distanceMeters - 15) / 65) * 45)
}

/**
 * Look slightly upward for close subjects so tall frontages aren't cut off at
 * the first floor.
 */
export function cameraPitch(distanceMeters: number): number {
  return distanceMeters <= 25 ? 10 : 0
}

export const googleStreetViewProvider: StreetViewProvider = {
  id: 'google-streetview',
  attribution: '© <a href="https://www.google.com/maps">Google</a>',

  async lookup(position, radiusMeters = DEFAULT_RADIUS_M, signal) {
    const key = getKey('google')
    if (!key) return null

    const url = new URL(METADATA_URL)
    url.searchParams.set('location', `${position.lat.toFixed(6)},${position.lng.toFixed(6)}`)
    url.searchParams.set('radius', String(Math.round(radiusMeters)))
    // Exclude user-contributed spheres: they are often indoors or misaligned,
    // and an interior shot is not what someone asking to see a house wants.
    url.searchParams.set('source', 'outdoor')
    url.searchParams.set('key', key)

    const res = await fetch(url, { signal })
    if (!res.ok) return null

    const data = (await res.json()) as MetadataResponse
    // Google answers 200 with a status field; ZERO_RESULTS is the normal "no
    // imagery here" case and is not an error worth surfacing.
    if (data.status !== 'OK' || !data.pano_id || !data.location) return null

    return {
      id: data.pano_id,
      position: { lng: data.location.lng, lat: data.location.lat },
      date: data.date ?? null,
      copyright: data.copyright ?? null,
    }
  },

  imageUrl(pano: StreetViewPano, target: LngLat, size) {
    const distance = haversineMeters(pano.position, target)
    const url = new URL(IMAGE_URL)
    // Cap at Google's documented maximum for the static endpoint.
    url.searchParams.set('size', `${Math.min(size.width, 640)}x${Math.min(size.height, 640)}`)
    url.searchParams.set('pano', pano.id)
    // Aim the camera from where it stands at the building, not at a compass
    // direction — this is what makes the photo show the right house.
    url.searchParams.set('heading', bearingDegrees(pano.position, target).toFixed(1))
    url.searchParams.set('pitch', String(cameraPitch(distance)))
    url.searchParams.set('fov', String(fieldOfView(distance)))
    url.searchParams.set('return_error_code', 'true')
    url.searchParams.set('key', requireKey('google'))
    return url.toString()
  },

  embedUrl(pano: StreetViewPano, target: LngLat) {
    const distance = haversineMeters(pano.position, target)
    const url = new URL(EMBED_URL)
    url.searchParams.set('pano', pano.id)
    url.searchParams.set('heading', bearingDegrees(pano.position, target).toFixed(1))
    url.searchParams.set('pitch', String(cameraPitch(distance)))
    url.searchParams.set('fov', String(fieldOfView(distance)))
    url.searchParams.set('key', requireKey('google'))
    return url.toString()
  },
}
