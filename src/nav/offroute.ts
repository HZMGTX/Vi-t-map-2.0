import type { RouteState, Snapped } from './types'

/**
 * Off-route detection.
 *
 * A single distance threshold produces reroute flapping: GPS drifts under
 * flyovers, in Hanoi's urban canyons, and whenever the driver stops. So this is
 * a hysteresis state machine — entering "off route" needs sustained evidence,
 * leaving it needs much less, and the two thresholds differ.
 *
 * The reroute governor matters as much as the detector. An app that reroutes in
 * a loop is worse than one that never reroutes at all, so there is a cooldown
 * and a hard cap per window.
 */

export interface OffRouteThresholds {
  /** Lateral distance that starts the suspicion timer. */
  offMeters: number
  /** Lateral distance that clears it. */
  onMeters: number
  /** Consecutive suspicious fixes before the timer starts counting. */
  consecutiveFixes: number
  /** How long suspicion must persist before declaring off-route. */
  confirmMs: number
}

/**
 * Highways need looser thresholds than city streets: lanes are wider, GPS is
 * bounced by trucks, and a parallel service road may be only 30 m away.
 */
export const URBAN: OffRouteThresholds = {
  offMeters: 30,
  onMeters: 18,
  consecutiveFixes: 3,
  confirmMs: 6000,
}

export const HIGHWAY: OffRouteThresholds = {
  offMeters: 55,
  onMeters: 30,
  consecutiveFixes: 4,
  confirmMs: 10_000,
}

const REROUTE_COOLDOWN_MS = 15_000
const REROUTE_WINDOW_MS = 120_000
const MAX_REROUTES_PER_WINDOW = 4

/** Below this speed the vehicle is stopped and GPS wanders; never reroute. */
const MIN_REROUTE_SPEED_MPS = 1

export class OffRouteDetector {
  private state: RouteState = 'on-route'
  private suspectSince: number | null = null
  private consecutive = 0
  // null rather than 0: "never rerouted" must not be treated as "rerouted at
  // time zero", which would make the cooldown swallow the very first reroute.
  private lastRerouteAt: number | null = null
  private rerouteTimes: number[] = []

  constructor(private thresholds: OffRouteThresholds = URBAN) {}

  setThresholds(t: OffRouteThresholds): void {
    this.thresholds = t
  }

  getState(): RouteState {
    return this.state
  }

  /** True when the governor has given up and the driver should be asked. */
  needsManualReroute(now: number): boolean {
    return this.recentReroutes(now) >= MAX_REROUTES_PER_WINDOW
  }

  private recentReroutes(now: number): number {
    this.rerouteTimes = this.rerouteTimes.filter((t) => now - t < REROUTE_WINDOW_MS)
    return this.rerouteTimes.length
  }

  reset(): void {
    this.state = 'on-route'
    this.suspectSince = null
    this.consecutive = 0
  }

  /** Call after a reroute succeeds so the governor can count it. */
  noteReroute(now: number): void {
    this.lastRerouteAt = now
    this.rerouteTimes.push(now)
    this.reset()
  }

  /**
   * Advance the state machine. Returns whether a reroute should be requested
   * right now — which is deliberately narrower than "the driver is off route".
   */
  update(
    snapped: Snapped | null,
    speedMps: number,
    now: number,
  ): { state: RouteState; requestReroute: boolean } {
    const t = this.thresholds

    // No usable match at all is treated as strong evidence of being off route.
    const lateral = snapped?.lateralOffsetMeters ?? Number.POSITIVE_INFINITY

    if (lateral <= t.onMeters) {
      this.state = 'on-route'
      this.suspectSince = null
      this.consecutive = 0
      return { state: this.state, requestReroute: false }
    }

    if (lateral > t.offMeters) {
      this.consecutive += 1
      if (this.consecutive >= t.consecutiveFixes) {
        if (this.suspectSince === null) this.suspectSince = now
        this.state = 'suspect'
      }
    } else {
      // In the band between onMeters and offMeters: hold the current state
      // rather than oscillating between them.
      return { state: this.state, requestReroute: false }
    }

    const sustained = this.suspectSince !== null && now - this.suspectSince >= t.confirmMs
    if (!sustained) return { state: this.state, requestReroute: false }

    this.state = 'off-route'

    const stopped = speedMps < MIN_REROUTE_SPEED_MPS
    const cooling = this.lastRerouteAt !== null && now - this.lastRerouteAt < REROUTE_COOLDOWN_MS
    const exhausted = this.recentReroutes(now) >= MAX_REROUTES_PER_WINDOW

    return { state: this.state, requestReroute: !stopped && !cooling && !exhausted }
  }
}
