import { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { getProviders } from '@/providers'
import type { LngLat, Place, Route } from '@/providers/types'
import { useAppStore } from '@/store'
import { selectedRoute, useNavStore } from '@/store/nav'
import { NavigationEngine } from './engine'
import { Speaker } from '@/voice/tts'
import { VoiceQueue } from '@/voice/queue'
import { routingLanguageTag, type Language } from '@/i18n'

/**
 * Wires the pure navigation engine to React, the provider layer, and speech.
 *
 * The engine itself does no I/O; this hook owns the parts that do — fetching
 * routes, reacting to reroute requests, and pushing announcements into the
 * voice queue.
 */
export function useNavigation() {
  const { i18n } = useTranslation()
  const lang = (i18n.language.startsWith('vi') ? 'vi' : 'en') as Language

  const engineRef = useRef<NavigationEngine | null>(null)
  const speakerRef = useRef<Speaker | null>(null)
  const queueRef = useRef<VoiceQueue | null>(null)
  const rerouteInFlight = useRef(false)

  if (!engineRef.current) engineRef.current = new NavigationEngine()
  if (!speakerRef.current) speakerRef.current = new Speaker()
  if (!queueRef.current) {
    queueRef.current = new VoiceQueue(speakerRef.current, { lang })
  }

  /** Plan a route from the current position to a destination. */
  const planRoute = useCallback(
    async (destination: Place) => {
      const nav = useNavStore.getState()
      const fix = useAppStore.getState().fix

      if (!fix) {
        nav.setRouteError('no-position')
        return
      }

      nav.setPhase('planning')
      nav.setDestination(destination)

      try {
        const routes = await getProviders().routing.route({
          waypoints: [fix.position, destination.position],
          profile: nav.profile,
          preferences: nav.preferences,
          alternatives: true,
          language: routingLanguageTag(lang),
        })

        if (routes.length === 0) {
          nav.setRouteError('no-route')
          return
        }
        nav.setRoutes(routes)
      } catch {
        nav.setRouteError('request-failed')
      }
    },
    [lang],
  )

  /** Begin turn-by-turn guidance on the selected route. */
  const startNavigation = useCallback(async () => {
    const nav = useNavStore.getState()
    const route = selectedRoute(nav)
    if (!route) return

    // Speech must be unlocked from inside the user gesture that starts
    // navigation, or Safari will stay silent for the whole trip.
    speakerRef.current?.prime()
    await speakerRef.current?.init(lang)

    engineRef.current?.start(route, { language: lang, voice: !nav.muted })
    nav.setPhase('navigating')
    useAppStore.getState().setFollowing(true)

    // Feed the position we already have straight through the engine. Waiting for
    // the next GPS fix would leave the driver looking at a blank guidance area,
    // and if the receiver has stalled that wait is unbounded.
    const fix = useAppStore.getState().fix
    if (fix && engineRef.current) {
      nav.applyTick(engineRef.current.onFix(fix))
    }
  }, [lang])

  const stopNavigation = useCallback(() => {
    engineRef.current?.stop()
    queueRef.current?.clear()
    speakerRef.current?.cancel()
    useNavStore.getState().reset()
  }, [])

  /** Ask the provider for a fresh route from where the driver actually is. */
  const reroute = useCallback(
    async (from: LngLat) => {
      const nav = useNavStore.getState()
      if (!nav.destination || rerouteInFlight.current) return
      rerouteInFlight.current = true

      try {
        const routes = await getProviders().routing.route({
          waypoints: [from, nav.destination.position],
          profile: nav.profile,
          preferences: nav.preferences,
          alternatives: false,
          language: routingLanguageTag(lang),
        })
        const next: Route | undefined = routes[0]
        if (next) {
          engineRef.current?.replaceRoute(next)
          useNavStore.setState({ routes: [next], selectedRouteId: next.id })
        }
      } catch {
        // Offline or the service is down. Keep guiding on the existing route —
        // the engine still knows the geometry — and try again on a later fix.
      } finally {
        rerouteInFlight.current = false
      }
    },
    [lang],
  )

  // Feed every position fix through the engine while navigating.
  useEffect(() => {
    return useAppStore.subscribe((state, prev) => {
      if (state.fix === prev.fix || !state.fix) return
      const engine = engineRef.current
      if (!engine?.isNavigating()) return

      const tick = engine.onFix(state.fix)
      useNavStore.getState().applyTick(tick)

      for (const a of tick.announcements) {
        queueRef.current?.enqueue({
          key: a.key,
          text: a.text,
          priority: a.priority,
          // A turn instruction that arrives after the turn is worse than none.
          expiresAt: Date.now() + 12_000,
        })
      }

      if (tick.needsReroute) void reroute(state.fix.position)
    })
  }, [reroute])

  // Keep the mute state in sync with the queue.
  useEffect(() => {
    return useNavStore.subscribe((state, prev) => {
      if (state.muted !== prev.muted) queueRef.current?.setMuted(state.muted)
    })
  }, [])

  /**
   * Push an utterance into the shared voice queue.
   *
   * Driver alerts and maneuvers compete for the same speaker, so they must go
   * through one queue — otherwise a camera warning could talk over "turn right
   * now". Exposing this keeps that single queue without a global singleton.
   */
  const speak = useCallback((item: { key: string; text: string; priority: number }) => {
    queueRef.current?.enqueue({ ...item, expiresAt: Date.now() + 10_000 })
  }, [])

  return { planRoute, startNavigation, stopNavigation, speak, engine: engineRef.current }
}
