import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BuildingInfo } from './BuildingsLayer'
import type { Place } from '@/providers/types'
import { getProviders } from '@/providers'
import { StreetViewPanel } from './StreetViewPanel'

/**
 * "View this house" — what you get when you tap a building.
 *
 * Vector tiles carry the footprint geometry and OSM attributes, so this can
 * answer questions a raster map cannot: how tall it is, roughly how many
 * storeys, what kind of building it is, and how big its footprint is. The
 * street address is filled in by reverse geocoding the footprint centre, since
 * the tiles themselves don't carry one.
 *
 * From here you can navigate straight to it, which is the thing people usually
 * wanted when they tapped a building in the first place.
 */
export function BuildingCard({
  building,
  onClose,
  onDirections,
}: {
  building: BuildingInfo
  onClose: () => void
  onDirections: (place: Place) => void
}) {
  const { t } = useTranslation()
  const [address, setAddress] = useState<string | null>(null)
  const [loadingAddress, setLoadingAddress] = useState(false)

  // Look up the street address for the footprint centre. Best-effort: a failure
  // just leaves the line out rather than showing an error over the map.
  useEffect(() => {
    const centre = building.centre
    if (!centre) return

    let cancelled = false
    setAddress(null)
    setLoadingAddress(true)

    getProviders()
      .search.reverse(centre)
      .then((place) => {
        if (cancelled) return
        setAddress(place ? [place.name, place.address].filter(Boolean).join(', ') : null)
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingAddress(false)
      })

    return () => {
      cancelled = true
    }
  }, [building.centre])

  const title =
    building.name ??
    (building.kind ? t(`building.kind.${building.kind}`, { defaultValue: building.kind }) : null) ??
    t('building.title')

  const facts: string[] = []
  if (building.heightMeters !== null) {
    facts.push(t('building.height', { height: Math.round(building.heightMeters) }))
  }
  if (building.floors !== null) facts.push(t('building.floors', { floors: building.floors }))
  if (building.areaSqMeters) facts.push(t('building.area', { area: building.areaSqMeters }))

  return (
    <div
      data-testid="building-card"
      className="pointer-events-auto w-full max-w-md rounded-2xl bg-surface p-4 shadow-xl ring-1 ring-black/10"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold text-ink">{title}</h2>
          {loadingAddress && <p className="text-sm text-ink-muted">{t('building.locating')}</p>}
          {address && <p className="text-sm text-ink-muted">{address}</p>}
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('place.close')}
          className="rounded-full p-2 text-ink-muted hover:bg-black/5"
        >
          ✕
        </button>
      </div>

      {facts.length > 0 ? (
        <p className="mt-2 text-sm text-ink">{facts.join(' · ')}</p>
      ) : (
        <p className="mt-2 text-sm text-ink-muted">{t('building.unknownHeight')}</p>
      )}

      {/* The photograph goes above the directions button: seeing the frontage is
          how you confirm it is the right house before setting off to it. */}
      {building.centre && (
        <StreetViewPanel target={building.centre} label={building.name ?? undefined} />
      )}

      {building.centre && (
        <button
          type="button"
          onClick={() =>
            onDirections({
              id: `building:${building.centre!.lng.toFixed(5)},${building.centre!.lat.toFixed(5)}`,
              name: title,
              address: address ?? '',
              position: building.centre!,
              category: building.kind,
            })
          }
          data-testid="building-directions"
          className="mt-3 h-12 w-full rounded-xl bg-accent font-medium text-white"
        >
          {t('place.directions')}
        </button>
      )}
    </div>
  )
}
