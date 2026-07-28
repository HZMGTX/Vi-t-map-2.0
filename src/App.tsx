import { useCallback, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { MapCanvas } from '@/ui/MapCanvas'
import { SearchPanel } from '@/ui/SearchPanel'
import { PlaceCard } from '@/ui/PlaceCard'
import { MapControls } from '@/ui/MapControls'
import { RoutePreview } from '@/ui/RoutePreview'
import { GuidanceBanner, TripBar } from '@/ui/GuidanceBanner'
import { useDayNight } from '@/hooks/useDayNight'
import { useAppStore } from '@/store'
import { useNavStore } from '@/store/nav'
import { useNavigation } from '@/nav/useNavigation'
import { BrowserLocationSource } from '@/platform/geolocation'
import { getProviders } from '@/providers'
import type { Place, RouteProfile } from '@/providers/types'

export default function App() {
  const { t } = useTranslation()
  useDayNight()
  const { planRoute, startNavigation, stopNavigation } = useNavigation()

  const locationError = useAppStore((s) => s.locationError)
  const phase = useNavStore((s) => s.phase)
  const routeError = useNavStore((s) => s.routeError)

  // Continuous position tracking for the whole session. Errors are surfaced,
  // not swallowed — a driver needs to know why the puck isn't moving.
  useEffect(() => {
    const source = new BrowserLocationSource()
    source.start(
      (fix) => useAppStore.getState().setFix(fix),
      (kind) => {
        const key =
          kind === 'permission-denied'
            ? 'map.permissionDenied'
            : kind === 'timeout'
              ? 'map.timeout'
              : 'map.positionUnavailable'
        useAppStore.getState().setLocationError(t(key))
      },
    )
    return () => source.stop()
  }, [t])

  const onDirections = useCallback(
    (place: Place) => {
      void planRoute(place)
    },
    [planRoute],
  )

  const onProfileChange = useCallback(
    (profile: RouteProfile) => {
      const nav = useNavStore.getState()
      nav.setProfile(profile)
      // Changing vehicle changes the route, so recompute immediately.
      if (nav.destination) void planRoute(nav.destination)
    },
    [planRoute],
  )

  const onCancel = useCallback(() => {
    stopNavigation()
    useAppStore.getState().selectPlace(null)
  }, [stopNavigation])

  const providerName = getProviders().name
  const navigating = phase === 'navigating'

  const routeErrorText =
    routeError === 'no-position'
      ? t('nav.noPosition')
      : routeError === 'no-route'
        ? t('nav.noRoute')
        : routeError
          ? t('nav.requestFailed')
          : null

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-canvas">
      <MapCanvas />

      {/* Top: search when browsing, guidance when driving. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3">
        {navigating ? <GuidanceBanner /> : <SearchPanel />}
        <MapControls />
      </div>

      {(locationError || routeErrorText) && (
        <div className="pointer-events-none absolute inset-x-0 top-24 flex justify-center px-3">
          <p
            data-testid="error-banner"
            className="pointer-events-auto rounded-xl bg-danger px-4 py-2 text-sm text-white shadow-lg"
          >
            {routeErrorText ?? locationError}
          </p>
        </div>
      )}

      {/* Bottom sheets. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 p-3">
        {navigating ? (
          <TripBar onStop={onCancel} />
        ) : (
          <>
            <PlaceCard onDirections={onDirections} />
            <RoutePreview
              onStart={() => void startNavigation()}
              onCancel={onCancel}
              onProfileChange={onProfileChange}
            />
          </>
        )}

        {phase === 'idle' && (
          <p className="pointer-events-none rounded-full bg-surface/80 px-3 py-1 text-xs text-ink-muted backdrop-blur">
            {t('provider.label')}: {t(`provider.${providerName}`)}
          </p>
        )}
      </div>
    </div>
  )
}
