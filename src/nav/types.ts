import type { Fix, LngLat, Maneuver, Route } from '@/providers/types'

/** Where the driver is, projected onto the route they are following. */
export interface Snapped {
  /** The GPS fix pulled onto the route line. */
  position: LngLat
  /** Direction of the route at this point, degrees from north. */
  routeBearing: number
  /** Distance travelled along the route from its start, in metres. */
  distanceAlongMeters: number
  /** Perpendicular distance from the route, in metres. */
  lateralOffsetMeters: number
  /** Index of the route geometry vertex the driver is at or just past. */
  vertexIndex: number
  /** 0..1. Falls when the fix is far from the route or heading the wrong way. */
  confidence: number
}

export type RouteState = 'on-route' | 'suspect' | 'off-route' | 'arrived'

/** Progress along the active route, recomputed on every fix. */
export interface Progress {
  distanceAlongMeters: number
  remainingMeters: number
  remainingSeconds: number
  /** Epoch milliseconds. */
  etaMs: number
  /** Index of the maneuver the driver is currently approaching. */
  maneuverIndex: number
  distanceToManeuverMeters: number
  timeToManeuverSeconds: number
  /** 0..1 */
  fraction: number
}

/** Announcement urgency bands. Distances are derived from current speed. */
export type AnnouncementTier = 'far' | 'mid' | 'near' | 'now'

export interface Announcement {
  /** Stable key so the same tier of the same maneuver never fires twice. */
  key: string
  tier: AnnouncementTier
  maneuverIndex: number
  maneuver: Maneuver
  distanceMeters: number
  /** The text to speak. */
  text: string
  /** Lower number wins and cancels in-flight speech. */
  priority: number
}

/** Everything the UI needs for one position update. */
export interface NavTick {
  fix: Fix
  snapped: Snapped | null
  progress: Progress | null
  state: RouteState
  announcements: Announcement[]
  /** True when the engine wants a fresh route from the current position. */
  needsReroute: boolean
}

export interface NavOptions {
  /** Announcements and phrasing language. */
  language: 'vi' | 'en'
  /** Set false to run the engine silently (visual guidance only). */
  voice: boolean
}

export interface ActiveRoute {
  route: Route
  /** Cumulative distance to each geometry vertex; precomputed once. */
  cumulative: number[]
  /** Cumulative distance from route start to each maneuver. */
  maneuverDistances: number[]
  points: LngLat[]
}
