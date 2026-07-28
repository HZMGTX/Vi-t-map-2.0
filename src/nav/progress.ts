import type { ActiveRoute, Progress, Snapped } from './types'

/**
 * Route progress and arrival estimate.
 *
 * The ETA blends the router's own estimate with the pace actually being driven.
 * Trusting the router alone ignores that this driver, on this day, is slower
 * than its model; trusting observed pace alone makes the ETA lurch by ten
 * minutes every time the vehicle stops at a light. So observed pace is damped
 * and clamped.
 */

/** Distance from the final vertex at which arrival is declared. */
export const ARRIVAL_RADIUS_M = 30

const PACE_MIN = 0.6
const PACE_MAX = 2.2
/** How much of the estimate the observed pace is allowed to move. */
const PACE_WEIGHT = 0.65

export interface PaceTracker {
  /** Exponentially weighted mean speed, m/s. */
  speedEwma: number
  samples: number
}

export function createPaceTracker(): PaceTracker {
  return { speedEwma: 0, samples: 0 }
}

export function updatePace(tracker: PaceTracker, speedMps: number): PaceTracker {
  // Ignore the noise floor: a parked phone reports small random speeds.
  if (speedMps < 0.5) return tracker
  const alpha = 0.15
  return {
    speedEwma: tracker.samples === 0 ? speedMps : tracker.speedEwma * (1 - alpha) + speedMps * alpha,
    samples: tracker.samples + 1,
  }
}

export function computeProgress(
  snapped: Snapped,
  active: ActiveRoute,
  pace: PaceTracker,
  now: number,
): Progress {
  const total = active.route.distanceMeters
  const along = Math.min(snapped.distanceAlongMeters, total)
  const remaining = Math.max(0, total - along)

  // Baseline: the router's duration, scaled by the fraction still to drive.
  const fraction = total > 0 ? along / total : 0
  const baselineRemaining = active.route.durationSeconds * (1 - fraction)

  // Observed pace relative to the route's own implied average speed.
  const routeAvgSpeed =
    active.route.durationSeconds > 0 ? total / active.route.durationSeconds : 0
  let paceRatio = 1
  if (pace.samples > 5 && routeAvgSpeed > 0 && pace.speedEwma > 0) {
    // Higher observed speed means less time remaining, hence the inversion.
    paceRatio = routeAvgSpeed / pace.speedEwma
    paceRatio = Math.max(PACE_MIN, Math.min(PACE_MAX, paceRatio))
  }

  const remainingSeconds = baselineRemaining * (1 - PACE_WEIGHT + PACE_WEIGHT * paceRatio)

  // Which maneuver is next: the first one still ahead of us.
  let maneuverIndex = active.maneuverDistances.findIndex((d) => d > along + 1)
  if (maneuverIndex === -1) maneuverIndex = Math.max(0, active.route.maneuvers.length - 1)

  const maneuverDistance = active.maneuverDistances[maneuverIndex] ?? total
  const distanceToManeuver = Math.max(0, maneuverDistance - along)

  const speedForEta = pace.speedEwma > 1 ? pace.speedEwma : Math.max(routeAvgSpeed, 5)

  return {
    distanceAlongMeters: along,
    remainingMeters: remaining,
    remainingSeconds,
    etaMs: now + remainingSeconds * 1000,
    maneuverIndex,
    distanceToManeuverMeters: distanceToManeuver,
    timeToManeuverSeconds: distanceToManeuver / speedForEta,
    fraction,
  }
}

export function hasArrived(progress: Progress): boolean {
  return progress.remainingMeters <= ARRIVAL_RADIUS_M
}
