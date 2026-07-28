import { useTranslation } from 'react-i18next'
import type { SocialApi } from '@/social/useSocial'
import type { Place } from '@/providers/types'
import { metersToKmString, secondsToDurationString } from '@/lib/geo'

const TAG_ICON: Record<string, string> = { home: '🏠', work: '💼', favourite: '⭐' }

/**
 * Saved places and trip history.
 *
 * Both live entirely on the device. No account, no server, nothing uploaded —
 * which is the right default for a record of everywhere someone has driven.
 */
export function SavedSheet({
  social,
  onClose,
  onPick,
}: {
  social: SocialApi
  onClose: () => void
  onPick: (place: Place) => void
}) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language.startsWith('vi') ? 'vi-VN' : 'en-US'

  return (
    <div
      data-testid="saved-sheet"
      className="pointer-events-auto max-h-[75vh] w-full max-w-md overflow-y-auto rounded-2xl bg-surface p-4 shadow-xl ring-1 ring-black/10"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-semibold text-ink">{t('social.savedTitle')}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('place.close')}
          className="rounded-full p-2 text-ink-muted hover:bg-black/5"
        >
          ✕
        </button>
      </div>

      <h3 className="mt-3 text-sm font-medium text-ink-muted">{t('social.places')}</h3>
      {social.places.length === 0 ? (
        <p className="mt-1 text-sm text-ink-muted">{t('social.noPlaces')}</p>
      ) : (
        <ul className="mt-1 space-y-1">
          {social.places.map((p) => (
            <li key={p.id} className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onPick({
                    id: p.id,
                    name: p.name,
                    address: p.address,
                    position: p.position,
                    category: null,
                  })
                }
                className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-black/5"
              >
                <span aria-hidden="true">{TAG_ICON[p.tag] ?? '⭐'}</span>
                <span className="min-w-0">
                  <span className="block truncate font-medium text-ink">{p.name}</span>
                  <span className="block truncate text-xs text-ink-muted">{p.address}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => void social.removePlace(p.id)}
                aria-label={t('social.remove')}
                className="shrink-0 rounded-lg px-3 py-2 text-sm text-danger"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}

      <h3 className="mt-4 text-sm font-medium text-ink-muted">{t('social.trips')}</h3>
      {social.trips.length === 0 ? (
        <p className="mt-1 text-sm text-ink-muted">{t('social.noTrips')}</p>
      ) : (
        <ul className="mt-1 space-y-1">
          {social.trips.slice(0, 20).map((trip) => (
            <li key={trip.id} className="rounded-xl px-3 py-3 ring-1 ring-black/10">
              <div className="truncate font-medium text-ink">
                {trip.toName ?? t('social.unknownDestination')}
              </div>
              <div className="text-xs text-ink-muted">
                {new Intl.DateTimeFormat(locale, {
                  day: '2-digit',
                  month: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                }).format(new Date(trip.startedAt))}
                {' · '}
                {metersToKmString(trip.distanceMeters)}
                {' · '}
                {secondsToDurationString(trip.durationSeconds)}
              </div>
            </li>
          ))}
        </ul>
      )}

      <h3 className="mt-4 text-sm font-medium text-ink-muted">{t('social.reportsNearby')}</h3>
      {social.reports.length === 0 ? (
        <p className="mt-1 text-sm text-ink-muted">{t('social.noReports')}</p>
      ) : (
        <ul className="mt-1 space-y-1">
          {social.reports.slice(0, 20).map((r) => (
            <li
              key={r.id}
              className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 ring-1 ring-black/10"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-ink">
                  {t(`social.kind.${r.kind}`)}
                </span>
                <span className="block text-xs text-ink-muted">
                  {t('social.confidence', { percent: Math.round(social.confidenceOf(r) * 100) })}
                  {r.reportCount > 1 && ` · ${t('social.sightings', { count: r.reportCount })}`}
                </span>
              </span>
              <span className="flex shrink-0 gap-1">
                <button
                  type="button"
                  onClick={() => void social.vote(r.id, 1)}
                  aria-label={t('social.stillThere')}
                  className="h-10 rounded-lg px-3 text-sm ring-1 ring-black/10"
                >
                  👍
                </button>
                <button
                  type="button"
                  onClick={() => void social.vote(r.id, -1)}
                  aria-label={t('social.gone')}
                  className="h-10 rounded-lg px-3 text-sm ring-1 ring-black/10"
                >
                  👎
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-4 text-xs text-ink-muted">{t('social.privacyNote')}</p>
    </div>
  )
}
