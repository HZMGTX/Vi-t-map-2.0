import type {
  MapTheme,
  MapVariant,
  ProviderBundle,
  RoutingProvider,
  SearchProvider,
  StreetViewProvider,
  TileProvider,
} from './types'
import { openTileProvider } from './open/tiles'
import { openVectorTileProvider } from './open/vector'
import { openSearchProvider } from './open/search'
import { openRoutingProvider } from './open/routing'
import { vietmapRoutingProvider, vietmapSearchProvider, vietmapTileProvider } from './vietmap'
import { googleTileProvider } from './google/tiles'
import { googleSearchProvider } from './google/search'
import { googleRoutingProvider } from './google/routing'
import { googleStreetViewProvider } from './google/streetview'
import { hasKey, onKeysChanged, type KeyName } from './keys'

export * from './types'
export { getKey, setKey, hasKey, isKeyFromEnv, onKeysChanged, type KeyName } from './keys'

/**
 * Provider selection.
 *
 * Each capability is chosen independently. That is not over-engineering, it is
 * the actual requirement: no single provider is best at everything here. Google
 * has the imagery and the only street-level photography of Vietnam worth having;
 * Vietmap has the addresses, the POI database and truck routing; the open stack
 * has no key requirement and therefore always works.
 *
 * Two layers of decision live here. A *preference* is what the user picked. An
 * *effective* provider is what they actually get, which downgrades to the open
 * stack whenever the required key is absent. Keeping them separate means the
 * settings UI can show "Google — key needed" rather than silently reverting the
 * user's choice and looking broken.
 */

export type SourceName = 'google' | 'vietmap' | 'open'

/** Which key, if any, a source needs before it can be used. */
const REQUIRED_KEY: Record<SourceName, KeyName | null> = {
  google: 'google',
  vietmap: 'vietmap',
  open: null,
}

export function isSourceAvailable(source: SourceName): boolean {
  const key = REQUIRED_KEY[source]
  return key === null || hasKey(key)
}

/**
 * Which basemap the open stack draws.
 *
 * Vector is the default because it is what makes 3D buildings, true night
 * styling and tap-to-inspect possible — raster tiles are flat pictures. Raster
 * remains available as a fallback for very old WebViews that struggle with
 * vector rendering, which some cheap car head units do.
 */
export type Basemap = 'vector' | 'raster'

export interface SourceSelection {
  tiles: SourceName
  search: SourceName
  routing: SourceName
  /** Street-level photography. Only Google has usable coverage in Vietnam. */
  streetView: 'google' | 'none'
  /** What the basemap depicts. Ignored by providers with no imagery. */
  variant: MapVariant
  /** Open-stack basemap rendering mode. */
  basemap: Basemap
}

/**
 * The shipped default: Google draws the map and photographs the houses, Vietmap
 * answers "where is this address" and "how do I drive there". Everything else —
 * camera and speed alerts, car mode, offline regions, voice guidance — is this
 * app's own and does not come from a provider at all.
 */
export const DEFAULT_SELECTION: SourceSelection = {
  tiles: 'google',
  search: 'vietmap',
  routing: 'vietmap',
  streetView: 'google',
  variant: 'roadmap',
  basemap: 'vector',
}

const SELECTION_KEY = 'vietmap.sources'
const LEGACY_BASEMAP_KEY = 'vietmap.basemap'

function readSelection(): SourceSelection {
  if (typeof localStorage === 'undefined') return DEFAULT_SELECTION

  const stored = localStorage.getItem(SELECTION_KEY)
  if (!stored) {
    // Carry across the standalone basemap setting from before selection existed,
    // so an existing install doesn't silently flip back to vector.
    const legacy = localStorage.getItem(LEGACY_BASEMAP_KEY)
    return legacy === 'raster' ? { ...DEFAULT_SELECTION, basemap: 'raster' } : DEFAULT_SELECTION
  }

  try {
    // Merge over the defaults so a selection saved by an older build — one
    // without `variant`, say — gains new fields instead of yielding undefined.
    return {
      ...DEFAULT_SELECTION,
      ...(JSON.parse(stored) as Partial<SourceSelection>),
    }
  } catch {
    return DEFAULT_SELECTION
  }
}

export function getSelection(): SourceSelection {
  return readSelection()
}

const selectionListeners = new Set<(selection: SourceSelection) => void>()

export function setSelection(patch: Partial<SourceSelection>): SourceSelection {
  const next = { ...readSelection(), ...patch }
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(SELECTION_KEY, JSON.stringify(next))
  }
  cached = null
  for (const listener of selectionListeners) listener(next)
  return next
}

export function onSelectionChanged(listener: (selection: SourceSelection) => void): () => void {
  selectionListeners.add(listener)
  return () => selectionListeners.delete(listener)
}

/** Back-compat helpers for the open-stack basemap toggle. */
export function getBasemap(): Basemap {
  return readSelection().basemap
}

export function setBasemap(basemap: Basemap): void {
  setSelection({ basemap })
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

/**
 * What the user gets, after accounting for missing keys.
 *
 * A preference for a key-gated source that has no key falls back to `open`
 * rather than failing. A driver with a stale config should get a working map,
 * not a blank screen.
 */
export interface EffectiveSources {
  tiles: SourceName
  search: SourceName
  routing: SourceName
  streetView: 'google' | 'none'
}

function effective(source: SourceName): SourceName {
  return isSourceAvailable(source) ? source : 'open'
}

export function getEffectiveSources(): EffectiveSources {
  const selection = readSelection()
  return {
    tiles: effective(selection.tiles),
    search: effective(selection.search),
    routing: effective(selection.routing),
    streetView: selection.streetView === 'google' && hasKey('google') ? 'google' : 'none',
  }
}

function tileProviderFor(source: SourceName, basemap: Basemap): TileProvider {
  if (source === 'google') return googleTileProvider
  if (source === 'vietmap') return vietmapTileProvider
  return basemap === 'raster' ? openTileProvider : openVectorTileProvider
}

function searchProviderFor(source: SourceName): SearchProvider {
  if (source === 'google') return googleSearchProvider
  if (source === 'vietmap') return vietmapSearchProvider
  return openSearchProvider
}

function routingProviderFor(source: SourceName): RoutingProvider {
  if (source === 'google') return googleRoutingProvider
  if (source === 'vietmap') return vietmapRoutingProvider
  return openRoutingProvider
}

function streetViewProviderFor(source: 'google' | 'none'): StreetViewProvider | null {
  return source === 'google' ? googleStreetViewProvider : null
}

let cached: ProviderBundle | null = null

// A key being added or removed can change every effective source, so the bundle
// is dropped rather than left pointing at the open fallbacks.
onKeysChanged(() => {
  cached = null
})

export function getProviders(): ProviderBundle {
  if (cached) return cached

  const selection = readSelection()
  const sources = getEffectiveSources()

  cached = {
    name: `${sources.tiles}+${sources.search}+${sources.routing}`,
    tiles: tileProviderFor(sources.tiles, selection.basemap),
    search: searchProviderFor(sources.search),
    routing: routingProviderFor(sources.routing),
    // No provider here exposes traffic as segment geometry: Google folds live
    // traffic into its ETAs rather than publishing a flow feed over REST, and
    // Vietmap's flow layer is plan-dependent. Null keeps the traffic control
    // hidden rather than showing one that never populates.
    traffic: null,
    streetView: streetViewProviderFor(sources.streetView),
  }
  return cached
}

/**
 * Resolve a map style, doing any async warm-up the provider needs and falling
 * back to the open vector basemap if that fails.
 *
 * Google's tiles cannot be described synchronously — a session token has to be
 * fetched first — and that request can fail for reasons the user needs to hear
 * about: an unrestricted key, a referrer restriction that excludes this origin,
 * or billing not enabled on the Cloud project. Rather than leave the map blank,
 * this degrades to the open basemap and reports why.
 */
export async function resolveStyle(
  theme: MapTheme,
  variant?: MapVariant,
): Promise<{
  style: unknown
  attribution: string
  source: SourceName
  error: string | null
}> {
  const selection = readSelection()
  const sources = getEffectiveSources()
  const wanted = variant ?? selection.variant
  const provider = tileProviderFor(sources.tiles, selection.basemap)

  // A provider that can't draw the requested variant gets the road map instead.
  const supported = provider.variants?.includes(wanted) ? wanted : 'roadmap'

  try {
    await provider.warmUp?.(theme, supported)
    return {
      style: provider.getStyle(theme, supported),
      attribution: provider.attribution,
      source: sources.tiles,
      error: null,
    }
  } catch (err) {
    const fallback = openVectorTileProvider
    return {
      style: fallback.getStyle(theme),
      attribution: fallback.attribution,
      source: 'open',
      error: (err as Error).message,
    }
  }
}

/** Test seam — lets unit tests swap in fakes. */
export function __setProvidersForTest(bundle: ProviderBundle | null): void {
  cached = bundle
}
