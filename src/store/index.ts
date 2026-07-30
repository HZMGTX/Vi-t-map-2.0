import { create } from 'zustand'
import type {
  Fix,
  LngLat,
  MapTheme,
  MapVariant,
  Place,
  RouteProfile,
  Suggestion,
} from '@/providers/types'
import { getSelection, onKeysChanged, onSelectionChanged, setSelection } from '@/providers'

/**
 * Application state.
 *
 * Zustand rather than Context: the position stream ticks about once a second
 * while the map renders at 60fps. Context would re-render the whole tree on
 * every fix. Zustand lets the map subscribe transiently and drive the camera
 * imperatively, with no React render per GPS update.
 */

export interface AppState {
  // Position
  fix: Fix | null
  following: boolean
  locating: boolean
  locationError: string | null

  // Map
  theme: MapTheme
  themeMode: 'auto' | 'day' | 'night'
  /** Camera tilt in degrees. Above zero the map reads as 3D. */
  pitch: number
  /** Road map, satellite photography, hybrid or terrain. */
  variant: MapVariant
  /**
   * Why the preferred basemap could not load — a rejected key, a referrer
   * restriction, billing not enabled. Non-null means the map is showing the
   * open fallback, and the UI says so rather than looking merely wrong.
   */
  tileError: string | null

  // Search
  query: string
  suggestions: Suggestion[]
  searching: boolean
  searchError: boolean
  selectedPlace: Place | null

  // Routing preferences (consumed from M2 onward)
  profile: RouteProfile

  setFix: (fix: Fix) => void
  setFollowing: (following: boolean) => void
  setLocating: (locating: boolean) => void
  setLocationError: (message: string | null) => void
  setTheme: (theme: MapTheme) => void
  setThemeMode: (mode: 'auto' | 'day' | 'night') => void
  setPitch: (pitch: number) => void
  setVariant: (variant: MapVariant) => void
  setTileError: (message: string | null) => void
  /**
   * Bumped whenever the provider selection or an API key changes. The map
   * watches it to restyle: swapping tile providers is invisible to the theme
   * and variant it already renders, so without this the map would keep drawing
   * the old source until something else happened to change.
   */
  sourcesRevision: number
  bumpSources: () => void
  setQuery: (query: string) => void
  setSuggestions: (suggestions: Suggestion[]) => void
  setSearching: (searching: boolean) => void
  setSearchError: (error: boolean) => void
  selectPlace: (place: Place | null) => void
  setProfile: (profile: RouteProfile) => void
}

export const useAppStore = create<AppState>((set) => ({
  fix: null,
  following: true,
  locating: false,
  locationError: null,

  theme: 'day',
  themeMode: 'auto',
  pitch: 0,
  // Seeded from the persisted source selection so the map opens in whatever the
  // user last chose rather than snapping back to the road map on every reload.
  variant: getSelection().variant,
  tileError: null,
  sourcesRevision: 0,

  query: '',
  suggestions: [],
  searching: false,
  searchError: false,
  selectedPlace: null,

  profile: 'car',

  setFix: (fix) => set({ fix }),
  setFollowing: (following) => set({ following }),
  setLocating: (locating) => set({ locating }),
  setLocationError: (locationError) => set({ locationError }),
  setTheme: (theme) => set({ theme }),
  setThemeMode: (themeMode) => set({ themeMode }),
  setPitch: (pitch) => set({ pitch }),
  // Persisted alongside the other source choices, not just held in memory —
  // switching to satellite is a preference, not a per-session accident.
  setVariant: (variant) => {
    setSelection({ variant })
    set({ variant, tileError: null })
  },
  setTileError: (tileError) => set({ tileError }),
  bumpSources: () => set((s) => ({ sourcesRevision: s.sourcesRevision + 1, tileError: null })),
  setQuery: (query) => set({ query }),
  setSuggestions: (suggestions) => set({ suggestions }),
  setSearching: (searching) => set({ searching }),
  setSearchError: (searchError) => set({ searchError }),
  // Selecting a place stops the camera chasing the driver so the pin stays put.
  selectPlace: (selectedPlace) =>
    set(selectedPlace ? { selectedPlace, following: false } : { selectedPlace }),
  setProfile: (profile) => set({ profile }),
}))

// Changing a source or a key invalidates whatever the map is currently drawing.
// Wiring it here rather than in the settings UI means any future caller that
// changes a key gets the redraw for free instead of having to remember.
onSelectionChanged(() => useAppStore.getState().bumpSources())
onKeysChanged(() => useAppStore.getState().bumpSources())

/** Ho Chi Minh City — a sensible default view before any fix arrives. */
export const DEFAULT_CENTER: LngLat = { lng: 106.7009, lat: 10.7769 }
export const DEFAULT_ZOOM = 12
