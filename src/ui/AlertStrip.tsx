import { useTranslation } from 'react-i18next'
import type { ActiveAlert } from '@/alerts/types'
import type { AlertKind } from '@/alerts/types'
import { metersToKmString } from '@/lib/geo'

const ICONS: Record<AlertKind, string> = {
  speed_camera: '📷',
  red_light_camera: '🚦',
  mobile_check: '👮',
  speed_limit: '⌀',
  railway_crossing: '🚂',
  tunnel: '🌉',
  school_zone: '🏫',
  residential_zone: '🏘️',
  no_overtaking: '⛔',
  accident_blackspot: '⚠️',
  toll_gate: '🎫',
}

/**
 * The chip strip of upcoming alerts.
 *
 * Visual alerts are not rate-limited the way spoken ones are — a glanceable row
 * of three is fine, while three sentences in a row is not. Confidence is shown
 * as reduced opacity so a low-certainty community report never looks like a
 * confirmed camera.
 */
export function AlertStrip({ alerts }: { alerts: ActiveAlert[] }) {
  const { t } = useTranslation()
  if (alerts.length === 0) return null

  // Speed limits drive the roundel, not the strip.
  const visible = alerts.filter((a) => a.alert.kind !== 'speed_limit').slice(0, 3)
  if (visible.length === 0) return null

  return (
    <div data-testid="alert-strip" className="pointer-events-auto flex flex-col gap-2">
      {visible.map((a) => (
        <div
          key={a.alert.id}
          className="flex items-center gap-2 rounded-xl bg-surface px-3 py-2 shadow-lg ring-1 ring-black/10"
          style={{ opacity: 0.5 + a.alert.confidence * 0.5 }}
          title={`${t(`alerts.${a.alert.kind}`)} · ${t(`alerts.source.${a.alert.source}`)}`}
        >
          <span className="text-xl" aria-hidden="true">
            {ICONS[a.alert.kind] ?? '⚠️'}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-ink">
              {t(`alerts.${a.alert.kind}`)}
            </span>
            <span className="block text-xs text-ink-muted">
              {metersToKmString(a.distanceMeters)} · {t(`alerts.source.${a.alert.source}`)}
            </span>
          </span>
        </div>
      ))}
    </div>
  )
}

/**
 * The speed-limit roundel and current speed.
 *
 * Modelled on a real Vietnamese speed-limit sign — a red ring with the number
 * inside — because that is what the driver is scanning for on the roadside.
 */
export function SpeedPanel({
  speedKph,
  limitKph,
  overSpeed,
}: {
  speedKph: number | null
  limitKph: number | null
  overSpeed: boolean
}) {
  return (
    <div data-testid="speed-panel" className="pointer-events-auto flex items-end gap-3">
      {limitKph !== null && (
        <div
          data-testid="speed-limit-sign"
          className={[
            'flex h-16 w-16 items-center justify-center rounded-full border-[6px] bg-white text-2xl font-bold text-black',
            overSpeed ? 'border-red-600 animate-pulse' : 'border-red-600',
          ].join(' ')}
        >
          {limitKph}
        </div>
      )}

      <div
        className={[
          'flex h-16 min-w-[4.5rem] flex-col items-center justify-center rounded-2xl px-3 shadow-lg ring-1 ring-black/10',
          overSpeed ? 'bg-danger text-white' : 'bg-surface text-ink',
        ].join(' ')}
      >
        <span className="text-2xl font-bold leading-none tabular-nums">
          {speedKph === null ? '--' : Math.round(speedKph)}
        </span>
        <span className="text-[10px] uppercase tracking-wide opacity-70">km/h</span>
      </div>
    </div>
  )
}
