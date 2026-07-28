import type { Fix, Route } from '@/providers/types'
import type { ActiveRoute, NavOptions, NavTick, RouteState, Snapped } from './types'
import { prepareRoute, snapToRoute } from './matcher'
import { HIGHWAY, OffRouteDetector, URBAN } from './offroute'
import { computeProgress, createPaceTracker, hasArrived, updatePace, type PaceTracker } from './progress'
import { Announcer } from './announcer'

/**
 * The navigation engine.
 *
 * Deliberately pure: no React, no DOM, no network, no timers. One call —
 * `onFix` — takes a position and returns everything the UI needs. That makes the
 * whole thing testable by replaying a recorded GPS trace, which is the only
 * practical way to develop turn-by-turn without driving a car, and it means the
 * same code can later run inside a Capacitor background task unchanged.
 *
 * Rerouting is reported as a flag rather than performed here; fetching a new
 * route is the caller's job, keeping this module free of I/O.
 */

/** Speed above which highway off-route thresholds are used. */
const HIGHWAY_SPEED_MPS = 22 // ~80 km/h

export class NavigationEngine {
  private active: ActiveRoute | null = null
  private snapped: Snapped | null = null
  private pace: PaceTracker = createPaceTracker()
  private readonly detector = new OffRouteDetector()
  private readonly announcer = new Announcer()
  private options: NavOptions = { language: 'vi', voice: true }
  private arrived = false
  private firstFix = true

  constructor(private readonly now: () => number = () => Date.now()) {}

  start(route: Route, options: NavOptions): void {
    this.active = prepareRoute(route)
    this.options = options
    this.snapped = null
    this.pace = createPaceTracker()
    this.arrived = false
    this.firstFix = true
    this.detector.reset()
    this.announcer.reset()
  }

  /** Swap in a freshly-computed route after a reroute, keeping pace history. */
  replaceRoute(route: Route): void {
    this.active = prepareRoute(route)
    this.snapped = null
    this.firstFix = true
    this.arrived = false
    this.announcer.reset()
    this.detector.noteReroute(this.now())
  }

  stop(): void {
    this.active = null
    this.snapped = null
    this.announcer.reset()
    this.detector.reset()
  }

  isNavigating(): boolean {
    return this.active !== null
  }

  getRoute(): Route | null {
    return this.active?.route ?? null
  }

  /** True when repeated reroutes have failed and the driver should be asked. */
  needsManualReroute(): boolean {
    return this.detector.needsManualReroute(this.now())
  }

  onFix(fix: Fix): NavTick {
    const now = fix.timestamp || this.now()

    if (!this.active) {
      return {
        fix,
        snapped: null,
        progress: null,
        state: 'on-route',
        announcements: [],
        needsReroute: false,
      }
    }

    const speed = fix.speed ?? this.pace.speedEwma
    this.pace = updatePace(this.pace, speed)

    // Thresholds follow road type, approximated by speed: a 55 m deviation is
    // normal on a divided highway and clearly wrong on a city street.
    this.detector.setThresholds(speed >= HIGHWAY_SPEED_MPS ? HIGHWAY : URBAN)

    const snapped = snapToRoute(fix.position, this.active, this.snapped, {
      heading: fix.heading,
      speed,
      // The first fix has no prior match to window around, so scan everything.
      full: this.firstFix,
    })
    this.firstFix = false
    if (snapped) this.snapped = snapped

    const { state, requestReroute } = this.detector.update(snapped, speed, now)

    const progress = snapped ? computeProgress(snapped, this.active, this.pace, now) : null

    let finalState: RouteState = state
    let announcements: NavTick['announcements'] = []

    if (progress && hasArrived(progress)) {
      finalState = 'arrived'
      if (!this.arrived) {
        this.arrived = true
        const last = this.active.route.maneuvers[this.active.route.maneuvers.length - 1]
        if (last && this.options.voice) {
          announcements = [
            {
              key: `${this.active.route.id}:arrive`,
              tier: 'now',
              maneuverIndex: this.active.route.maneuvers.length - 1,
              maneuver: last,
              distanceMeters: 0,
              text: this.options.language === 'vi' ? 'Bạn đã đến nơi' : 'You have arrived',
              priority: 1,
            },
          ]
        }
      }
    } else if (progress && state === 'on-route' && this.options.voice) {
      announcements = this.announcer.update(this.active, progress, speed, this.options.language)
    }

    return { fix, snapped, progress, state: finalState, announcements, needsReroute: requestReroute }
  }
}
