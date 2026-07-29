import { useTranslation } from 'react-i18next'
import type { Place } from '@/providers/types'
import { useAppStore } from '@/store'
import { useNavStore } from '@/store/nav'
import { haversineMeters, metersToKmString } from '@/lib/geo'

/** Detail sheet for the selected destination. */
export function PlaceCard({
  onDirections,
  onSave,
}: {
  onDirections: (place: Place) => void
  onSave: (place: Place) => Promise<void>
}) {
  const { t } = useTranslation()
  const place = useAppStore((s) => s.selectedPlace)
  const fix = useAppStore((s) => s.fix)
  const selectPlace = useAppStore((s) => s.selectPlace)
  const phase = useNavStore((s) => s.phase)

  // The route preview replaces this card once planning starts.
  if (!place || phase !== 'idle') return null

  const distance = fix ? haversineMeters(fix.position, place.position) : null

  return (
    <div
      data-testid="place-card"
      className="pointer-events-auto w-full max-w-md rounded-2xl bg-surface p-4 shadow-xl ring-1 ring-black/5"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold text-ink">{place.name}</h2>
          {place.address && <p className="truncate text-sm text-ink-muted">{place.address}</p>}
          {distance !== null && (
            <p className="mt-1 text-sm text-ink-muted">
              {t('place.distanceAway', { distance: metersToKmString(distance) })}
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => selectPlace(null)}
          aria-label={t('place.close')}
          className="rounded-full p-2 text-ink-muted hover:bg-black/5"
        >
          ✕
        </button>
      </div>

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={() => onDirections(place)}
          data-testid="directions-button"
          className="h-12 flex-1 rounded-xl bg-accent font-medium text-white"
        >
          {t('place.directions')}
        </button>
        <button
          type="button"
          onClick={() => void onSave(place)}
          data-testid="save-place-button"
          className="h-12 rounded-xl px-4 font-medium text-ink ring-1 ring-black/10"
        >
          {t('place.save')}
        </button>
      </div>
    </div>
  )
}
