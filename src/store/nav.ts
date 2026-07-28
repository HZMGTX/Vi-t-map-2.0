import { create } from 'zustand'
import type { Fix, Place, Route, RouteProfile, RoutePreferences } from '@/providers/types'
import type { NavTick, Progress, RouteState, Snapped } from '@/nav/types'

/**
 * Navigation state, kept separate from the map/search store so that the 1 Hz
 * position stream only notifies subscribers that actually care about it.
 */

export type NavPhase = 'idle' | 'planning' | 'preview' | 'navigating'

export interface NavState {
  phase: NavPhase
  destination: Place | null
  routes: Route[]
  selectedRouteId: string | null
  profile: RouteProfile
  preferences: RoutePreferences
  routeError: string | null

  // Live guidance
  snapped: Snapped | null
  progress: Progress | null
  routeState: RouteState
  muted: boolean
  lastInstruction: string | null

  setPhase: (phase: NavPhase) => void
  setDestination: (place: Place | null) => void
  setRoutes: (routes: Route[]) => void
  selectRoute: (id: string) => void
  setProfile: (profile: RouteProfile) => void
  setPreferences: (prefs: Partial<RoutePreferences>) => void
  setRouteError: (message: string | null) => void
  applyTick: (tick: NavTick) => void
  setMuted: (muted: boolean) => void
  reset: () => void
}

const DEFAULT_PREFERENCES: RoutePreferences = {
  avoidTolls: false,
  avoidHighways: false,
  avoidFerries: false,
}

export const useNavStore = create<NavState>((set, get) => ({
  phase: 'idle',
  destination: null,
  routes: [],
  selectedRouteId: null,
  profile: 'car',
  preferences: DEFAULT_PREFERENCES,
  routeError: null,

  snapped: null,
  progress: null,
  routeState: 'on-route',
  muted: false,
  lastInstruction: null,

  setPhase: (phase) => set({ phase }),
  setDestination: (destination) => set({ destination }),
  setRoutes: (routes) =>
    set({
      routes,
      selectedRouteId: routes[0]?.id ?? null,
      phase: routes.length > 0 ? 'preview' : 'idle',
      routeError: null,
    }),
  selectRoute: (selectedRouteId) => set({ selectedRouteId }),
  setProfile: (profile) => set({ profile }),
  setPreferences: (prefs) => set({ preferences: { ...get().preferences, ...prefs } }),
  setRouteError: (routeError) => set({ routeError, phase: 'idle' }),

  applyTick: (tick) =>
    set({
      snapped: tick.snapped,
      progress: tick.progress,
      routeState: tick.state,
      lastInstruction: tick.announcements[0]?.text ?? get().lastInstruction,
    }),

  setMuted: (muted) => set({ muted }),

  reset: () =>
    set({
      phase: 'idle',
      destination: null,
      routes: [],
      selectedRouteId: null,
      routeError: null,
      snapped: null,
      progress: null,
      routeState: 'on-route',
      lastInstruction: null,
    }),
}))

export function selectedRoute(state: NavState): Route | null {
  return state.routes.find((r) => r.id === state.selectedRouteId) ?? state.routes[0] ?? null
}

/** Distance from the driver to the destination, for the preview card. */
export function directLineMeters(fix: Fix | null, place: Place | null): number | null {
  if (!fix || !place) return null
  const dLat = (place.position.lat - fix.position.lat) * 111_132
  const dLng =
    (place.position.lng - fix.position.lng) * 111_412 * Math.cos((fix.position.lat * Math.PI) / 180)
  return Math.hypot(dLat, dLng)
}
