import type { ProviderBundle } from './types'
import { openTileProvider } from './open/tiles'
import { openVectorTileProvider } from './open/vector'
import { openSearchProvider } from './open/search'
import { openRoutingProvider } from './open/routing'
import { createVietmapBundle } from './vietmap'

export * from './types'

/**
 * Provider selection.
 *
 * This is the only place in the app that knows which concrete implementation is
 * in use. Everything else takes a `ProviderBundle`. Adding a Vietmap key and
 * setting VITE_MAP_PROVIDER=vietmap switches tiles, search and routing together
 * with no other code change.
 */

export type ProviderName = 'open' | 'vietmap'

/**
 * Which basemap the open stack draws.
 *
 * Vector is the default because it is what makes 3D buildings, true night
 * styling and tap-to-inspect possible — raster tiles are flat pictures. Raster
 * remains available as a fallback for very old WebViews that struggle with
 * vector rendering, which some cheap car head units do.
 */
export type Basemap = 'vector' | 'raster'

const BASEMAP_KEY = 'vietmap.basemap'

export function getBasemap(): Basemap {
  if (typeof localStorage === 'undefined') return 'vector'
  return localStorage.getItem(BASEMAP_KEY) === 'raster' ? 'raster' : 'vector'
}

export function setBasemap(basemap: Basemap): void {
  if (typeof localStorage !== 'undefined') localStorage.setItem(BASEMAP_KEY, basemap)
  cached = null
}

function createOpenBundle(): ProviderBundle {
  return {
    name: 'open',
    tiles: getBasemap() === 'raster' ? openTileProvider : openVectorTileProvider,
    search: openSearchProvider,
    routing: openRoutingProvider,
    // There is no free live-traffic feed for Vietnam. Returning null — rather
    // than an empty provider — lets the UI hide the traffic control entirely
    // instead of showing one that never populates.
    traffic: null,
  }
}

let cached: ProviderBundle | null = null

export function getProviders(): ProviderBundle {
  if (cached) return cached

  const requested = (import.meta.env.VITE_MAP_PROVIDER ?? 'open') as ProviderName

  if (requested === 'vietmap') {
    if (!import.meta.env.VITE_VIETMAP_API_KEY) {
      // Fail soft: a missing key should not leave the driver with a blank
      // screen. Warn loudly and carry on with the open stack.
      console.warn(
        '[providers] VITE_MAP_PROVIDER=vietmap but VITE_VIETMAP_API_KEY is unset; ' +
          'falling back to the open stack.',
      )
      cached = createOpenBundle()
      return cached
    }
    cached = createVietmapBundle()
    return cached
  }

  cached = createOpenBundle()
  return cached
}

/** Test seam — lets unit tests swap in fakes. */
export function __setProvidersForTest(bundle: ProviderBundle | null): void {
  cached = bundle
}
