import { create } from 'zustand'
import type { Fix, LngLat, MapTheme, Place, RouteProfile, Suggestion } from '@/providers/types'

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
  setQuery: (query) => set({ query }),
  setSuggestions: (suggestions) => set({ suggestions }),
  setSearching: (searching) => set({ searching }),
  setSearchError: (searchError) => set({ searchError }),
  // Selecting a place stops the camera chasing the driver so the pin stays put.
  selectPlace: (selectedPlace) =>
    set(selectedPlace ? { selectedPlace, following: false } : { selectedPlace }),
  setProfile: (profile) => set({ profile }),
}))

/** Ho Chi Minh City — a sensible default view before any fix arrives. */
export const DEFAULT_CENTER: LngLat = { lng: 106.7009, lat: 10.7769 }
export const DEFAULT_ZOOM = 12
