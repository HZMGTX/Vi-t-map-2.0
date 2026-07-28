import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { MapCanvas } from '@/ui/MapCanvas'
import { SearchPanel } from '@/ui/SearchPanel'
import { PlaceCard } from '@/ui/PlaceCard'
import { MapControls } from '@/ui/MapControls'
import { useDayNight } from '@/hooks/useDayNight'
import { useAppStore } from '@/store'
import { BrowserLocationSource } from '@/platform/geolocation'
import { getProviders } from '@/providers'

export default function App() {
  const { t } = useTranslation()
  useDayNight()

  const locationError = useAppStore((s) => s.locationError)
  const selectedPlace = useAppStore((s) => s.selectedPlace)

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

  const providerName = getProviders().name

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-canvas">
      <MapCanvas />

      {/* Top bar: search on the left, controls on the right. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3">
        <SearchPanel />
        <MapControls />
      </div>

      {locationError && (
        <div className="pointer-events-none absolute inset-x-0 top-20 flex justify-center px-3">
          <p
            data-testid="location-error"
            className="pointer-events-auto rounded-xl bg-danger px-4 py-2 text-sm text-white shadow-lg"
          >
            {locationError}
          </p>
        </div>
      )}

      {/* Bottom sheet area. */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 p-3">
        {selectedPlace && <PlaceCard />}
        <p className="pointer-events-none rounded-full bg-surface/80 px-3 py-1 text-xs text-ink-muted backdrop-blur">
          {t('provider.label')}: {t(`provider.${providerName}`)}
        </p>
      </div>
    </div>
  )
}
