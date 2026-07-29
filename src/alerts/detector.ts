import type { Fix } from '@/providers/types'
import type { ActiveAlert, AlertKind, AlertRule } from './types'
import type { AlertIndex } from './index'
import { PRIORITY } from '@/voice/queue'

/**
 * Proximity detection and announcement policy.
 *
 * The cooldown table below is what separates a usable alert system from an
 * unbearable one. Warning about the same camera three times in a minute, or
 * chaining six alerts back to back through a dense district, trains drivers to
 * ignore the app entirely — which is worse than not warning at all.
 */

export const RULES: Record<AlertKind, AlertRule> = {
  speed_camera: {
    perAlertMs: 5 * 60_000,
    perKindMs: 20_000,
    tiers: [500, 200],
    voice: true,
    minConfidence: 0.5,
    priority: PRIORITY.camera,
  },
  red_light_camera: {
    perAlertMs: 5 * 60_000,
    perKindMs: 20_000,
    tiers: [300],
    voice: true,
    minConfidence: 0.5,
    priority: PRIORITY.camera,
  },
  mobile_check: {
    perAlertMs: 10 * 60_000,
    perKindMs: 30_000,
    tiers: [800],
    voice: true,
    minConfidence: 0.4,
    priority: PRIORITY.camera,
  },
  speed_limit: {
    perAlertMs: 2 * 60_000,
    perKindMs: 15_000,
    tiers: [250],
    // Speed limits are shown constantly on the roundel; speaking every one
    // would be relentless. The over-speed warning is the spoken part.
    voice: false,
    minConfidence: 0.6,
    priority: PRIORITY.speedLimit,
  },
  railway_crossing: {
    perAlertMs: 3 * 60_000,
    perKindMs: 20_000,
    tiers: [300, 120],
    voice: true,
    minConfidence: 0.8,
    priority: PRIORITY.hazardImminent,
  },
  tunnel: {
    perAlertMs: 10 * 60_000,
    perKindMs: 60_000,
    tiers: [600],
    voice: true,
    minConfidence: 0.8,
    priority: PRIORITY.camera,
  },
  school_zone: {
    perAlertMs: 3 * 60_000,
    perKindMs: 30_000,
    tiers: [250],
    voice: true,
    minConfidence: 0.6,
    priority: PRIORITY.camera,
  },
  residential_zone: {
    perAlertMs: 3 * 60_000,
    perKindMs: 30_000,
    tiers: [200],
    voice: true,
    minConfidence: 0.6,
    priority: PRIORITY.speedLimit,
  },
  no_overtaking: {
    perAlertMs: 3 * 60_000,
    perKindMs: 30_000,
    tiers: [300],
    voice: true,
    minConfidence: 0.6,
    priority: PRIORITY.speedLimit,
  },
  accident_blackspot: {
    perAlertMs: 10 * 60_000,
    perKindMs: 60_000,
    tiers: [700],
    voice: true,
    minConfidence: 0.5,
    priority: PRIORITY.camera,
  },
  toll_gate: {
    perAlertMs: 10 * 60_000,
    perKindMs: 60_000,
    tiers: [800],
    voice: true,
    minConfidence: 0.7,
    priority: PRIORITY.socialIncident,
  },
}

/** Look-ahead is time-based: 45 seconds of travel, clamped to sane distances. */
const LOOKAHEAD_SECONDS = 45
const LOOKAHEAD_MIN_M = 300
const LOOKAHEAD_MAX_M = 2000

/** At most one spoken alert per this interval, across all kinds. */
const GLOBAL_VOICE_GAP_MS = 6000

/** Sustained overspeed before warning, so a brief overtake doesn't nag. */
const OVERSPEED_SUSTAIN_MS = 4000
const OVERSPEED_TOLERANCE = 1.05
const OVERSPEED_MARGIN_KPH = 2

export interface AlertAnnouncement {
  key: string
  alert: ActiveAlert
  tierMeters: number
  priority: number
}

export interface DetectResult {
  /** Everything nearby, for the visual chip strip. */
  active: ActiveAlert[]
  /** The subset that should be spoken on this tick. */
  announcements: AlertAnnouncement[]
  /** The speed limit in force, for the roundel. Null when unknown. */
  currentSpeedLimitKph: number | null
  /** True when sustained over the limit. */
  overSpeed: boolean
}

export class AlertDetector {
  private firedAt = new Map<string, number>()
  private kindFiredAt = new Map<AlertKind, number>()
  // null rather than 0, so "has never spoken" is not read as "spoke at epoch
  // zero" and swallowed by the global gap.
  private lastVoiceAt: number | null = null
  private overSpeedSince: number | null = null
  private currentLimit: number | null = null

  constructor(private readonly index: AlertIndex) {}

  reset(): void {
    this.firedAt.clear()
    this.kindFiredAt.clear()
    this.overSpeedSince = null
    this.currentLimit = null
  }

  detect(fix: Fix, now = Date.now()): DetectResult {
    const speed = fix.speed ?? 0
    const radius = Math.max(
      LOOKAHEAD_MIN_M,
      Math.min(LOOKAHEAD_MAX_M, speed * LOOKAHEAD_SECONDS),
    )

    const nearby = this.index.query(fix.position, radius, fix.heading)

    // The applicable speed limit is the nearest one behind or at the vehicle;
    // approximated here by the closest speed_limit alert within range.
    const limitAlert = nearby.find((n) => n.alert.kind === 'speed_limit')
    if (limitAlert?.alert.speedLimitKph) this.currentLimit = limitAlert.alert.speedLimitKph

    const speedKph = speed * 3.6
    const limit = this.currentLimit
    const exceeding =
      limit !== null && speedKph > limit * OVERSPEED_TOLERANCE + OVERSPEED_MARGIN_KPH

    if (exceeding) {
      if (this.overSpeedSince === null) this.overSpeedSince = now
    } else {
      this.overSpeedSince = null
    }
    const overSpeed =
      this.overSpeedSince !== null && now - this.overSpeedSince >= OVERSPEED_SUSTAIN_MS

    const active: ActiveAlert[] = nearby.map(({ alert, distanceMeters }) => ({
      alert,
      distanceMeters,
      etaSeconds: distanceMeters / Math.max(speed, 5),
      overSpeed:
        alert.speedLimitKph !== null &&
        speedKph > alert.speedLimitKph * OVERSPEED_TOLERANCE + OVERSPEED_MARGIN_KPH,
    }))

    const announcements = this.selectAnnouncements(active, now)

    return { active, announcements, currentSpeedLimitKph: limit, overSpeed }
  }

  private selectAnnouncements(active: ActiveAlert[], now: number): AlertAnnouncement[] {
    // A global gap keeps a dense stretch of road from becoming a monologue.
    if (this.lastVoiceAt !== null && now - this.lastVoiceAt < GLOBAL_VOICE_GAP_MS) return []

    for (const item of active) {
      const rule = RULES[item.alert.kind]
      if (!rule.voice) continue
      if (item.alert.confidence < rule.minConfidence) continue

      // Which distance band are we in? Tiers are ordered furthest first.
      const tier = rule.tiers.find((t) => item.distanceMeters <= t)
      if (tier === undefined) continue

      const key = `${item.alert.id}:${tier}`
      const firedAt = this.firedAt.get(key)
      if (firedAt !== undefined && now - firedAt < rule.perAlertMs) continue

      const kindAt = this.kindFiredAt.get(item.alert.kind)
      if (kindAt !== undefined && now - kindAt < rule.perKindMs) continue

      this.firedAt.set(key, now)
      this.kindFiredAt.set(item.alert.kind, now)
      this.lastVoiceAt = now

      // One spoken alert per tick; the queue would drop the rest anyway.
      return [{ key, alert: item, tierMeters: tier, priority: rule.priority }]
    }

    return []
  }
}
