import type { Maneuver } from '@/providers/types'
import type { ActiveRoute, Announcement, AnnouncementTier, Progress } from './types'
import { combinedPhrase, maneuverPhrase, spokenDistance } from '@/voice/phrases'
import { PRIORITY } from '@/voice/queue'

/**
 * Decides when to speak a maneuver.
 *
 * Thresholds are derived from speed rather than fixed, because 30 km/h through
 * District 1 and 100 km/h on an expressway need very different lead times: a
 * fixed 300 m warning is far too late at highway speed and absurdly early in
 * traffic. Each tier converts a lead time into a distance, clamped so the
 * numbers stay sane at both extremes.
 */

interface Tier {
  id: AnnouncementTier
  leadSeconds: number
  minMeters: number
  maxMeters: number
  priority: number
}

const TIERS: Tier[] = [
  { id: 'far', leadSeconds: 65, minMeters: 800, maxMeters: 2500, priority: PRIORITY.maneuverFar },
  { id: 'mid', leadSeconds: 28, minMeters: 250, maxMeters: 1000, priority: PRIORITY.maneuverFar },
  { id: 'near', leadSeconds: 12, minMeters: 90, maxMeters: 400, priority: PRIORITY.maneuverNear },
  { id: 'now', leadSeconds: 4, minMeters: 25, maxMeters: 120, priority: PRIORITY.maneuverNow },
]

/**
 * Below this step length the earlier tiers are suppressed. In dense grids like
 * the Old Quarter, turns come so fast that "far" and "mid" would overlap the
 * previous instruction and produce constant chatter.
 */
const SHORT_STEP_M = 400

/** Two maneuvers closer than this are spoken as a single combined instruction. */
const CHAIN_M = 150

export class Announcer {
  private fired = new Set<string>()

  reset(): void {
    this.fired.clear()
  }

  /**
   * Returns announcements that became due on this tick. Each (maneuver, tier)
   * pair fires exactly once per route.
   */
  update(
    active: ActiveRoute,
    progress: Progress,
    speedMps: number,
    lang: 'vi' | 'en',
  ): Announcement[] {
    const maneuvers = active.route.maneuvers
    const index = progress.maneuverIndex
    const maneuver = maneuvers[index]
    if (!maneuver) return []

    const distance = progress.distanceToManeuverMeters
    const out: Announcement[] = []

    // Length of the step leading into this maneuver, used to suppress chatter.
    const previousStepLength = index > 0 ? (maneuvers[index - 1]?.distanceMeters ?? Infinity) : Infinity

    for (const tier of TIERS) {
      const key = `${active.route.id}:${index}:${tier.id}`
      if (this.fired.has(key)) continue

      const trigger = Math.max(tier.minMeters, Math.min(tier.maxMeters, speedMps * tier.leadSeconds))
      if (distance > trigger) continue

      // Too late to be useful — mark as fired so it doesn't surface later.
      if (tier.id !== 'now' && distance < trigger * 0.35) {
        this.fired.add(key)
        continue
      }

      if ((tier.id === 'far' || tier.id === 'mid') && previousStepLength < SHORT_STEP_M) {
        this.fired.add(key)
        continue
      }

      this.fired.add(key)

      const next = maneuvers[index + 1]
      const chained =
        next !== undefined && maneuver.distanceMeters < CHAIN_M && tier.id !== 'now'

      const text = chained
        ? combinedPhrase(maneuver, next as Maneuver, distance, lang)
        : preferProviderText(maneuver, distance, tier.id, lang)

      out.push({
        key,
        tier: tier.id,
        maneuverIndex: index,
        maneuver,
        distanceMeters: distance,
        text,
        priority: tier.priority,
      })

      // One announcement per tick; the queue would only drop the rest.
      break
    }

    return out
  }
}

/**
 * Valhalla returns Vietnamese instructions directly when asked for `vi-VN`, and
 * its phrasing is better than anything reconstructed from primitives. Use it at
 * the tiers where a full sentence fits, and fall back to generated phrasing for
 * the terse "now" tier and for providers that gave nothing.
 */
function preferProviderText(
  maneuver: Maneuver,
  distanceMeters: number,
  tier: AnnouncementTier,
  lang: 'vi' | 'en',
): string {
  // The terse tiers need a few words, not a sentence — always generate those.
  if (tier === 'now' || tier === 'near') {
    return maneuverPhrase(maneuver, distanceMeters, tier, lang)
  }

  const provider = maneuver.rawInstruction.trim()
  if (!provider) return maneuverPhrase(maneuver, distanceMeters, tier, lang)

  // The provider's sentence names the action and street but carries no distance,
  // so prepend ours: "Sau 300 mét, rẽ phải vào Lê Thánh Tôn."
  const lead = spokenDistance(distanceMeters, lang)
  const body = provider.replace(/\.$/, '')
  const lowered = body.charAt(0).toLowerCase() + body.slice(1)
  return lang === 'vi' ? `Sau ${lead}, ${lowered}` : `In ${lead}, ${lowered}`
}
