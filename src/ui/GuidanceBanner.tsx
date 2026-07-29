import { useTranslation } from 'react-i18next'
import { selectedRoute, useNavStore } from '@/store/nav'
import { metersToKmString } from '@/lib/geo'
import { ManeuverIcon } from './ManeuverIcon'

/**
 * The top-of-screen guidance banner shown while navigating.
 *
 * Everything here is sized for a glance at speed: the distance is the largest
 * element, the arrow is next, and the street name wraps to at most two lines.
 */
export function GuidanceBanner() {
  const { t } = useTranslation()
  const progress = useNavStore((s) => s.progress)
  const routeState = useNavStore((s) => s.routeState)
  const route = useNavStore(selectedRoute)

  if (!route || !progress) return null

  const maneuver = route.maneuvers[progress.maneuverIndex]
  if (!maneuver) return null

  const offRoute = routeState === 'off-route'
  const arrived = routeState === 'arrived'

  return (
    <div
      data-testid="guidance-banner"
      className={[
        'pointer-events-auto w-full max-w-2xl rounded-2xl px-4 py-3 shadow-xl ring-1 ring-black/10',
        offRoute ? 'bg-danger text-white' : 'bg-accent text-white',
      ].join(' ')}
    >
      {offRoute ? (
        <p className="text-lg font-semibold">{t('nav.recalculating')}</p>
      ) : arrived ? (
        <p className="text-lg font-semibold">{t('nav.arrived')}</p>
      ) : (
        <div className="flex items-center gap-4">
          <ManeuverIcon type={maneuver.type} modifier={maneuver.modifier} size={52} />
          <div className="min-w-0 flex-1">
            <div className="text-3xl font-bold leading-none">
              {metersToKmString(progress.distanceToManeuverMeters)}
            </div>
            {maneuver.streetName && (
              <div className="mt-1 line-clamp-2 text-base opacity-95">{maneuver.streetName}</div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/** Bottom bar: remaining distance, time and arrival clock. */
export function TripBar({ onStop }: { onStop: () => void }) {
  const { t, i18n } = useTranslation()
  const progress = useNavStore((s) => s.progress)
  const muted = useNavStore((s) => s.muted)
  const setMuted = useNavStore((s) => s.setMuted)

  if (!progress) return null

  const minutes = Math.max(1, Math.round(progress.remainingSeconds / 60))
  const eta = new Date(progress.etaMs)
  const etaText = new Intl.DateTimeFormat(i18n.language === 'vi' ? 'vi-VN' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(eta)

  return (
    <div
      data-testid="trip-bar"
      className="pointer-events-auto flex w-full max-w-2xl items-center gap-3 rounded-2xl bg-surface px-4 py-3 shadow-xl ring-1 ring-black/10"
    >
      <div className="flex-1">
        <div className="text-2xl font-bold text-ink">
          {minutes} {t('units.minute')}
        </div>
        <div className="text-sm text-ink-muted">
          {metersToKmString(progress.remainingMeters)} · {t('nav.eta')} {etaText}
        </div>
      </div>

      <button
        type="button"
        onClick={() => setMuted(!muted)}
        aria-label={muted ? t('nav.unmute') : t('nav.mute')}
        data-testid="mute-button"
        className="flex h-12 w-12 items-center justify-center rounded-xl text-ink ring-1 ring-black/10"
      >
        {muted ? '🔇' : '🔊'}
      </button>

      <button
        type="button"
        onClick={onStop}
        data-testid="stop-button"
        className="h-12 rounded-xl bg-danger px-5 font-semibold text-white"
      >
        {t('nav.stop')}
      </button>
    </div>
  )
}
