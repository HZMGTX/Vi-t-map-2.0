import type { LngLat } from '@/providers/types'

/**
 * Driver alerts — the feature VietMap Live is built around.
 *
 * Every alert carries its provenance and a confidence score, because the data
 * comes from four very different sources and the UI has to be honest about
 * which. OpenStreetMap holds roughly 46 speed cameras for the whole of Vietnam
 * against the ~3,000 a commercial product advertises, so pretending all alerts
 * are equally trustworthy would be misleading.
 */

export type AlertKind =
  | 'speed_camera'
  | 'red_light_camera'
  | 'mobile_check'
  | 'speed_limit'
  | 'railway_crossing'
  | 'tunnel'
  | 'school_zone'
  | 'residential_zone'
  | 'no_overtaking'
  | 'accident_blackspot'
  | 'toll_gate'

export type AlertSource = 'osm' | 'community' | 'import' | 'vietmap' | 'user'

export interface Alert {
  id: string
  kind: AlertKind
  position: LngLat
  /**
   * Direction of travel this alert applies to, in degrees. Null means it
   * applies in every direction. Filtering on this is what stops a camera on the
   * opposite carriageway of a divided highway from firing.
   */
  bearing: number | null
  speedLimitKph: number | null
  name: string | null
  source: AlertSource
  /** 0..1. Drives whether the alert is spoken, and how it is drawn. */
  confidence: number
  updatedAt: number
}

/** An alert that is currently relevant, with its live distance. */
export interface ActiveAlert {
  alert: Alert
  distanceMeters: number
  /** Seconds until the vehicle reaches it at current speed. */
  etaSeconds: number
  /** True when the driver is exceeding this alert's speed limit. */
  overSpeed: boolean
}

/** Per-kind announcement behaviour. */
export interface AlertRule {
  /** Never re-announce the same alert within this window. */
  perAlertMs: number
  /** Never announce this kind more often than this, whatever the id. */
  perKindMs: number
  /** Distances at which to announce, in metres, furthest first. */
  tiers: number[]
  /** Whether this kind is spoken at all. */
  voice: boolean
  /** Confidence below which the alert is drawn but never spoken. */
  minConfidence: number
  /** Priority in the shared voice queue; lower wins. */
  priority: number
}
