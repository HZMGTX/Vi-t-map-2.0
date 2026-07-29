import type { IncidentKind, IncidentReport } from './types'

/**
 * How long a report stays live, and how much it should be trusted.
 *
 * Crowd-sourced incidents are only useful if stale ones disappear on their own.
 * A police report from forty minutes ago is worse than no report at all,
 * because it teaches drivers the warnings are noise. So each kind decays on its
 * own schedule, confirmations extend it, and denials kill it.
 */

interface DecayRule {
  /** Base lifetime from the moment of reporting. */
  baseMs: number
  /** Extra life per net upvote. */
  perUpvoteMs: number
  /** Ceiling however many confirmations arrive. */
  maxMs: number
  /** Net downvotes at which the report is hidden. */
  killThreshold: number
}

const HOUR = 60 * 60 * 1000
const MINUTE = 60 * 1000

export const DECAY: Record<IncidentKind, DecayRule> = {
  // Mobile and short-lived: a patrol moves on.
  police: { baseMs: 30 * MINUTE, perUpvoteMs: 10 * MINUTE, maxMs: 2 * HOUR, killThreshold: 2 },
  accident: { baseMs: HOUR, perUpvoteMs: 20 * MINUTE, maxMs: 4 * HOUR, killThreshold: 3 },
  jam: { baseMs: 25 * MINUTE, perUpvoteMs: 10 * MINUTE, maxMs: 1.5 * HOUR, killThreshold: 2 },
  // Vietnamese urban flooding can persist for hours after the rain stops.
  flood: { baseMs: 4 * HOUR, perUpvoteMs: HOUR, maxMs: 12 * HOUR, killThreshold: 3 },
  hazard: { baseMs: 2 * HOUR, perUpvoteMs: 30 * MINUTE, maxMs: 8 * HOUR, killThreshold: 3 },
  roadwork: { baseMs: 24 * HOUR, perUpvoteMs: 6 * HOUR, maxMs: 7 * 24 * HOUR, killThreshold: 4 },
  closure: { baseMs: 6 * HOUR, perUpvoteMs: 2 * HOUR, maxMs: 3 * 24 * HOUR, killThreshold: 3 },
  // Cameras are infrastructure — they do not expire, they gain or lose
  // credibility.
  camera: { baseMs: Number.POSITIVE_INFINITY, perUpvoteMs: 0, maxMs: Number.POSITIVE_INFINITY, killThreshold: 4 },
}

export function expiresAtFor(kind: IncidentKind, reportedAt: number, netUpvotes = 0): number {
  const rule = DECAY[kind]
  if (!Number.isFinite(rule.baseMs)) return Number.POSITIVE_INFINITY

  const extended = rule.baseMs + Math.max(0, netUpvotes) * rule.perUpvoteMs
  return reportedAt + Math.min(extended, rule.maxMs)
}

/**
 * 0..1. Drives whether a report is announced by voice and how strongly it is
 * drawn. A single unconfirmed report is deliberately weak.
 */
export function confidenceFor(report: IncidentReport): number {
  const net = report.upvotes - report.downvotes
  const raw =
    0.3 + 0.12 * Math.max(0, net) - 0.18 * Math.max(0, -net) + 0.1 * Math.min(report.reportCount, 4)
  return Math.max(0, Math.min(0.95, raw))
}

export function isLive(report: IncidentReport, now = Date.now()): boolean {
  const rule = DECAY[report.kind]
  const net = report.downvotes - report.upvotes
  if (net >= rule.killThreshold) return false
  return report.expiresAt > now
}

/** Apply a vote, recomputing expiry and returning the updated report. */
export function applyVote(report: IncidentReport, value: 1 | -1): IncidentReport {
  const upvotes = report.upvotes + (value === 1 ? 1 : 0)
  const downvotes = report.downvotes + (value === -1 ? 1 : 0)
  return {
    ...report,
    upvotes,
    downvotes,
    expiresAt: expiresAtFor(report.kind, report.reportedAt, upvotes - downvotes),
  }
}

/**
 * Two reports of the same kind close together in space and time are the same
 * incident seen by different drivers, so they merge rather than stacking up as
 * a cluster of duplicate pins.
 */
export const MERGE_RADIUS_M = 60
export const MERGE_WINDOW_MS = 10 * MINUTE

export function shouldMerge(a: IncidentReport, b: IncidentReport, distanceMeters: number): boolean {
  if (a.kind !== b.kind) return false
  if (distanceMeters > MERGE_RADIUS_M) return false
  return Math.abs(a.reportedAt - b.reportedAt) <= MERGE_WINDOW_MS
}

export function merge(existing: IncidentReport, incoming: IncidentReport): IncidentReport {
  const reportCount = existing.reportCount + 1
  // An independent sighting is itself a confirmation, so the incident lives
  // longer without anyone having to press a button.
  return {
    ...existing,
    reportCount,
    reportedAt: Math.max(existing.reportedAt, incoming.reportedAt),
    expiresAt: expiresAtFor(
      existing.kind,
      Math.max(existing.reportedAt, incoming.reportedAt),
      existing.upvotes - existing.downvotes + reportCount - 1,
    ),
  }
}
