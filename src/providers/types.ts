/**
 * The provider abstraction.
 *
 * Every piece of external map data the app consumes — tiles, search, routing,
 * traffic — is reached through one of the four interfaces below. Nothing in the
 * UI or the navigation engine may import a concrete provider directly.
 *
 * This is what makes the Vietmap migration an environment-variable change
 * rather than a rewrite: `src/providers/index.ts` picks an implementation at
 * startup, and every consumer keeps talking to the same shapes.
 */

import type { LineString } from 'geojson'

// ---------------------------------------------------------------------------
// Geometry primitives
// ---------------------------------------------------------------------------

export interface LngLat {
  lng: number
  lat: number
}

/** [west, south, east, north] */
export type BBox = [number, number, number, number]

/** A GPS sample from the device, normalised across web and native sources. */
export interface Fix {
  position: LngLat
  /** metres/second, or null when the platform can't supply it */
  speed: number | null
  /** degrees clockwise from true north, or null when stationary/unknown */
  heading: number | null
  /** horizontal accuracy in metres */
  accuracy: number
  /** epoch milliseconds */
  timestamp: number
}

// ---------------------------------------------------------------------------
// Tiles
// ---------------------------------------------------------------------------

export type MapTheme = 'day' | 'night'

/**
 * What the basemap depicts, independent of day/night styling.
 *
 * `satellite` and `hybrid` are the reason this exists: looking at an actual
 * photograph of a roof is the fastest way to identify a specific house, and no
 * amount of vector styling substitutes for it.
 */
export type MapVariant = 'roadmap' | 'satellite' | 'hybrid' | 'terrain'

export interface TileProvider {
  readonly id: string
  /**
   * Returns either a style URL or a full MapLibre StyleSpecification. Typed as
   * `unknown` here so this module stays free of a maplibre-gl import; the map
   * component narrows it.
   *
   * `variant` may be ignored by providers that only offer a road map; callers
   * must consult `variants` before offering the choice.
   */
  getStyle(theme: MapTheme, variant?: MapVariant): string | unknown
  /** Variants this provider can render. Absent means roadmap only. */
  readonly variants?: readonly MapVariant[]
  /**
   * Optional async preparation that must complete before `getStyle` returns a
   * usable style — Google's tile endpoints require a session token obtained by
   * a round trip. Callers await this for the exact theme/variant they are about
   * to request.
   */
  warmUp?(theme: MapTheme, variant?: MapVariant): Promise<void>
  /** Attribution that must be displayed. Non-negotiable for OSM/ODbL data. */
  readonly attribution: string
}

// ---------------------------------------------------------------------------
// Street-level imagery
// ---------------------------------------------------------------------------

/** A panorama location — where the camera stood, not where the subject is. */
export interface StreetViewPano {
  id: string
  position: LngLat
  /** Capture date as "YYYY-MM" where the provider reports it. */
  date: string | null
  copyright: string | null
}

/**
 * Street-level photography.
 *
 * Separate from `TileProvider` because coverage and licensing differ: a map can
 * come from one source while the photograph of a given house comes from
 * another, and most providers have no street-level imagery at all.
 */
export interface StreetViewProvider {
  readonly id: string
  readonly attribution: string
  /** Nearest imagery to `position`, or null when there is none in range. */
  lookup(
    position: LngLat,
    radiusMeters?: number,
    signal?: AbortSignal,
  ): Promise<StreetViewPano | null>
  /** A still image shot from `pano`, aimed at `target`. */
  imageUrl(pano: StreetViewPano, target: LngLat, size: { width: number; height: number }): string
  /** An interactive, draggable panorama aimed at `target`. */
  embedUrl(pano: StreetViewPano, target: LngLat): string
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

export interface Suggestion {
  id: string
  /** Primary display line, e.g. "Chợ Bến Thành" */
  label: string
  /** Secondary line, e.g. "Quận 1, Thành phố Hồ Chí Minh" */
  subLabel: string
  /** Present when the provider returns coordinates inline (Photon does). */
  position: LngLat | null
  /** Opaque handle for providers that require a second call (Vietmap ref_id). */
  refId: string | null
  /** Straight-line metres from the bias point, when one was supplied. */
  distanceMeters: number | null
  category: string | null
}

export interface Place {
  id: string
  name: string
  address: string
  position: LngLat
  category: string | null
}

export interface SearchProvider {
  readonly id: string
  /** Type-ahead. Implementations must tolerate being called on every keystroke. */
  autocomplete(query: string, near?: LngLat, signal?: AbortSignal): Promise<Suggestion[]>
  /** Resolve free text to concrete places. */
  geocode(query: string, near?: LngLat, signal?: AbortSignal): Promise<Place[]>
  /** Coordinates to address. Used for "drop a pin" and for trip start labels. */
  reverse(position: LngLat, signal?: AbortSignal): Promise<Place | null>
  /**
   * Resolve a Suggestion that arrived without coordinates. Providers that
   * always inline coordinates may return the suggestion's own position.
   */
  detail(suggestion: Suggestion, signal?: AbortSignal): Promise<Place | null>
}

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

/**
 * Motorbike is a first-class profile, not an afterthought — it is the dominant
 * vehicle in Vietnam and routes differently from cars (alley access, bridge and
 * expressway restrictions). This is the main reason the default open routing
 * engine is Valhalla rather than OSRM, which has no motorcycle costing.
 */
export type RouteProfile = 'car' | 'motorbike' | 'truck' | 'container' | 'foot' | 'bicycle'

export interface RoutePreferences {
  avoidTolls: boolean
  avoidHighways: boolean
  avoidFerries: boolean
}

export interface RouteRequest {
  waypoints: LngLat[]
  profile: RouteProfile
  preferences: RoutePreferences
  /** Ask the provider for alternates. Providers may return fewer. */
  alternatives: boolean
  /** BCP-47 tag used for the provider's own instruction text. */
  language: string
}

export type ManeuverType =
  | 'depart'
  | 'arrive'
  | 'turn'
  | 'merge'
  | 'fork'
  | 'roundabout'
  | 'exit-roundabout'
  | 'ramp'
  | 'keep'
  | 'uturn'
  | 'continue'
  | 'ferry'

export type ManeuverModifier =
  | 'left'
  | 'slight-left'
  | 'sharp-left'
  | 'right'
  | 'slight-right'
  | 'sharp-right'
  | 'straight'
  | 'uturn'
  | null

/** A lane at a junction, used for lane-guidance rendering. */
export interface Lane {
  /** Directions this lane permits, e.g. ['straight', 'right']. */
  indications: string[]
  /** True when following this lane keeps you on the route. */
  valid: boolean
}

export interface Maneuver {
  type: ManeuverType
  modifier: ManeuverModifier
  /** Provider-supplied text. The app prefers its own Vietnamese phrasing. */
  rawInstruction: string
  /** Street being turned onto, when known. Drives "rẽ phải vào Lê Thánh Tôn". */
  streetName: string | null
  /** Exit number for roundabouts/ramps, when known. */
  exitNumber: number | null
  position: LngLat
  /** Distance from this maneuver to the next, in metres. */
  distanceMeters: number
  /** Time from this maneuver to the next, in seconds. */
  durationSeconds: number
  /** Index into the route geometry's coordinate array where this maneuver begins. */
  shapeIndex: number
  lanes: Lane[]
}

export interface Route {
  id: string
  geometry: LineString
  distanceMeters: number
  durationSeconds: number
  maneuvers: Maneuver[]
  /** Toll cost in VND when the provider supplies it. Vietmap does; Valhalla doesn't. */
  tollCostVnd: number | null
  /** True when this route has any tolled segment. */
  hasTolls: boolean
  /** Provider-assigned summary, e.g. "QL1A". */
  summary: string
}

export interface RoutingProvider {
  readonly id: string
  /** Supported profiles; the UI hides the rest. */
  readonly profiles: readonly RouteProfile[]
  route(request: RouteRequest, signal?: AbortSignal): Promise<Route[]>
}

// ---------------------------------------------------------------------------
// Traffic
// ---------------------------------------------------------------------------

export type CongestionLevel = 'free' | 'light' | 'moderate' | 'heavy' | 'blocked'

export interface TrafficSegment {
  id: string
  geometry: LineString
  level: CongestionLevel
  /** Observed speed in km/h, when known. */
  speedKph: number | null
}

export interface TrafficProvider {
  readonly id: string
  flow(bbox: BBox, signal?: AbortSignal): Promise<TrafficSegment[]>
}

// ---------------------------------------------------------------------------
// Bundle
// ---------------------------------------------------------------------------

/**
 * The active set of implementations.
 *
 * Each slot is chosen independently, so a Google basemap can sit under Vietmap
 * search and routing. Mixing is the normal case, not an edge case: no single
 * provider is best at everything in Vietnam.
 */
export interface ProviderBundle {
  readonly name: string
  readonly tiles: TileProvider
  readonly search: SearchProvider
  readonly routing: RoutingProvider
  /** Null when the active provider has no traffic feed. */
  readonly traffic: TrafficProvider | null
  /** Null when no street-level imagery source is configured. */
  readonly streetView: StreetViewProvider | null
}
