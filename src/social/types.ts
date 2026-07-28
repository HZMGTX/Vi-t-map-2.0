import type { LngLat } from '@/providers/types'

/**
 * Community reports, saved places and trip history.
 *
 * All local-first: everything works with no backend at all, which keeps the app
 * useful and free to run. A `SocialBackend` adapter can sync the same records
 * to a server when one exists.
 */

export type IncidentKind =
  | 'accident'
  | 'police'
  | 'jam'
  | 'flood'
  | 'hazard'
  | 'roadwork'
  | 'closure'
  | 'camera'

export interface IncidentReport {
  id: string
  kind: IncidentKind
  position: LngLat
  /** Direction of travel this affects; null means both. */
  bearing: number | null
  note: string | null
  roadName: string | null
  reportedAt: number
  expiresAt: number
  upvotes: number
  downvotes: number
  /** Merged duplicate reports of the same thing. */
  reportCount: number
  /** Anonymous per-install id, for rate limiting and self-vote prevention. */
  deviceId: string
  syncState: 'local' | 'pending' | 'synced'
}

export interface SavedPlace {
  id: string
  name: string
  address: string
  position: LngLat
  /** 'home' and 'work' get special treatment in the UI. */
  tag: 'home' | 'work' | 'favourite'
  savedAt: number
}

export interface Trip {
  id: string
  startedAt: number
  endedAt: number | null
  distanceMeters: number
  durationSeconds: number
  fromName: string | null
  toName: string | null
  profile: string
  /** Sampled breadcrumb, not every fix — enough to redraw the route. */
  path: LngLat[]
}
