import { useTranslation } from 'react-i18next'
import type { RouteProfile } from '@/providers/types'
import { getProviders } from '@/providers'
import { useNavStore } from '@/store/nav'
import { metersToKmString } from '@/lib/geo'

const PROFILE_ICONS: Record<RouteProfile, string> = {
  car: '🚗',
  motorbike: '🛵',
  truck: '🚚',
  container: '🚛',
  foot: '🚶',
  bicycle: '🚲',
}

/**
 * Route preview: pick a vehicle, compare alternatives, then start.
 *
 * Motorbike is offered next to car rather than hidden in a menu — it is the
 * dominant vehicle in Vietnam, and it genuinely routes differently.
 */
export function RoutePreview({
  onStart,
  onCancel,
  onProfileChange,
}: {
  onStart: () => void
  onCancel: () => void
  onProfileChange: (profile: RouteProfile) => void
}) {
  const { t } = useTranslation()
  const routes = useNavStore((s) => s.routes)
  const selectedId = useNavStore((s) => s.selectedRouteId)
  const selectRoute = useNavStore((s) => s.selectRoute)
  const profile = useNavStore((s) => s.profile)
  const destination = useNavStore((s) => s.destination)
  const phase = useNavStore((s) => s.phase)

  const available = getProviders().routing.profiles

  if (phase !== 'preview' && phase !== 'planning') return null

  return (
    <div
      data-testid="route-preview"
      className="pointer-events-auto w-full max-w-2xl rounded-2xl bg-surface p-4 shadow-xl ring-1 ring-black/10"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold text-ink">{destination?.name}</h2>
          {destination?.address && (
            <p className="truncate text-sm text-ink-muted">{destination.address}</p>
          )}
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label={t('place.close')}
          className="rounded-full p-2 text-ink-muted hover:bg-black/5"
        >
          ✕
        </button>
      </div>

      {/* Vehicle picker */}
      <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
        {available.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onProfileChange(p)}
            data-testid={`profile-${p}`}
            className={[
              'flex h-12 shrink-0 items-center gap-2 rounded-xl px-4 text-sm font-medium transition-colors',
              p === profile ? 'bg-accent text-white' : 'text-ink ring-1 ring-black/10',
            ].join(' ')}
          >
            <span aria-hidden="true">{PROFILE_ICONS[p]}</span>
            {t(`profile.${p}`)}
          </button>
        ))}
      </div>

      {phase === 'planning' && (
        <p className="mt-4 text-sm text-ink-muted">{t('nav.planning')}</p>
      )}

      {/* Alternatives */}
      <ul className="mt-3 space-y-2">
        {routes.map((r, i) => {
          const active = r.id === selectedId
          const minutes = Math.max(1, Math.round(r.durationSeconds / 60))
          return (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => selectRoute(r.id)}
                data-testid={`route-option-${i}`}
                className={[
                  'flex w-full items-center justify-between rounded-xl px-4 py-3 text-left transition-colors',
                  active ? 'bg-accent/10 ring-2 ring-accent' : 'ring-1 ring-black/10',
                ].join(' ')}
              >
                <span className="min-w-0">
                  <span className="block text-xl font-bold text-ink">
                    {minutes} {t('units.minute')}
                  </span>
                  <span className="block truncate text-sm text-ink-muted">
                    {metersToKmString(r.distanceMeters)}
                    {r.hasTolls ? ` · ${t('nav.hasTolls')}` : ''}
                    {r.summary ? ` · ${r.summary}` : ''}
                  </span>
                </span>
                {i === 0 && (
                  <span className="ml-3 shrink-0 rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-white">
                    {t('nav.fastest')}
                  </span>
                )}
              </button>
            </li>
          )
        })}
      </ul>

      <button
        type="button"
        onClick={onStart}
        disabled={routes.length === 0}
        data-testid="start-navigation"
        className="mt-4 h-14 w-full rounded-xl bg-accent text-lg font-semibold text-white disabled:opacity-40"
      >
        {t('nav.start')}
      </button>
    </div>
  )
}
