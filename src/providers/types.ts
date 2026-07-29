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

export interface TileProvider {
  readonly id: string
  /**
   * Returns either a style URL or a full MapLibre StyleSpecification. Typed as
   * `unknown` here so this module stays free of a maplibre-gl import; the map
   * component narrows it.
   */
  getStyle(theme: MapTheme): string | unknown
  /** Attribution that must be displayed. Non-negotiable for OSM/ODbL data. */
  readonly attribution: string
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

export interface ProviderBundle {
  readonly name: string
  readonly tiles: TileProvider
  readonly search: SearchProvider
  readonly routing: RoutingProvider
  /** Null when the active provider has no traffic feed. */
  readonly traffic: TrafficProvider | null
}
