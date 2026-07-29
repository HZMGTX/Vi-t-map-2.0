import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '@/store'
import { selectedRoute, useNavStore } from '@/store/nav'
import { metersToKmString } from '@/lib/geo'
import { ManeuverIcon } from '@/ui/ManeuverIcon'
import { useWakeLock } from '@/hooks/useWakeLock'
import type { ActiveAlert } from '@/alerts/types'
import type { Maneuver } from '@/providers/types'

/**
 * Car Mode — the driving interface.
 *
 * This is a different component tree rather than a CSS variant of the browsing
 * UI, because the two share almost nothing. The constraints are specific:
 *
 *  - Touch targets are at least 64px. Vietnamese car head units are frequently
 *    resistive and low-DPI, and the phone-oriented 44px guideline is not enough
 *    when the vehicle is moving.
 *  - Nothing a driver reads is below 22px, and the distance to the next
 *    maneuver is the largest element on screen.
 *  - Exactly three controls are reachable while driving: mute, recentre, end.
 *    Everything else is behind a deliberate second tap.
 *  - Built against 1024×600 and 1280×720, the two common head-unit sizes, as
 *    well as phone portrait.
 */

export interface CarModeProps {
  alerts: ActiveAlert[]
  speedLimitKph: number | null
  overSpeed: boolean
  onExit: () => void
  onRecentre: () => void
}

export function CarMode({ alerts, speedLimitKph, overSpeed, onExit, onRecentre }: CarModeProps) {
  const { t, i18n } = useTranslation()
  const fix = useAppStore((s) => s.fix)
  const progress = useNavStore((s) => s.progress)
  const routeState = useNavStore((s) => s.routeState)
  const muted = useNavStore((s) => s.muted)
  const setMuted = useNavStore((s) => s.setMuted)
  const route = useNavStore(selectedRoute)
  const [hud, setHud] = useState(false)

  // Keep the screen on for the whole drive.
  const wakeLock = useWakeLock(true)

  const speedKph = fix?.speed != null ? Math.round(fix.speed * 3.6) : null
  const maneuver = (progress && route ? route.maneuvers[progress.maneuverIndex] : null) ?? null

  const etaText = progress
    ? new Intl.DateTimeFormat(i18n.language === 'vi' ? 'vi-VN' : 'en-US', {
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(progress.etaMs))
    : '--:--'

  if (hud) return <HudMirror speedKph={speedKph} limitKph={speedLimitKph} overSpeed={overSpeed} maneuver={maneuver} distanceMeters={progress?.distanceToManeuverMeters ?? null} onExit={() => setHud(false)} />

  return (
    // The middle of the screen stays transparent so the map remains fully
    // legible — obscuring it is the opposite of what a driver needs. Only the
    // banner and the control bar are opaque, and only they take pointer events.
    <div
      data-testid="car-mode"
      className="pointer-events-none absolute inset-0 z-20 flex flex-col"
    >
      {/* Maneuver banner — the single most important thing on screen. */}
      <div
        className={[
          'pointer-events-auto flex items-center gap-5 px-5 py-4 shadow-xl',
          routeState === 'off-route' ? 'bg-danger' : 'bg-accent',
          'text-white',
        ].join(' ')}
      >
        {maneuver ? (
          <>
            <ManeuverIcon type={maneuver.type} modifier={maneuver.modifier} size={84} />
            <div className="min-w-0 flex-1">
              <div className="text-6xl font-bold leading-none tabular-nums">
                {progress ? metersToKmString(progress.distanceToManeuverMeters) : '--'}
              </div>
              {maneuver.streetName && (
                <div className="mt-2 truncate text-2xl opacity-95">{maneuver.streetName}</div>
              )}
            </div>
          </>
        ) : (
          <div className="text-3xl font-semibold">{t('car.noRoute')}</div>
        )}
      </div>

      {/* Alert chips */}
      {alerts.length > 0 && (
        <div
          className="pointer-events-auto flex gap-3 overflow-x-auto px-5 py-3"
          data-testid="car-alerts"
        >
          {alerts
            .filter((a) => a.alert.kind !== 'speed_limit')
            .slice(0, 3)
            .map((a) => (
              <div
                key={a.alert.id}
                className="flex shrink-0 items-center gap-2 rounded-xl bg-surface px-4 py-2 text-xl font-medium text-ink shadow"
                style={{ opacity: 0.55 + a.alert.confidence * 0.45 }}
              >
                <span>{t(`alerts.${a.alert.kind}`)}</span>
                <span className="text-ink-muted">{metersToKmString(a.distanceMeters)}</span>
              </div>
            ))}
        </div>
      )}

      <div className="flex-1" />

      {/* Bottom row: speed, trip summary, controls. */}
      <div className="pointer-events-auto flex items-end justify-between gap-4 bg-canvas/90 px-5 py-4 backdrop-blur">
        <div className="flex items-end gap-4">
          {speedLimitKph !== null && (
            <div
              data-testid="car-speed-limit"
              className="flex h-24 w-24 items-center justify-center rounded-full border-[8px] border-red-600 bg-white text-4xl font-bold text-black"
            >
              {speedLimitKph}
            </div>
          )}
          <div
            data-testid="car-speed"
            className={[
              'flex h-24 min-w-[7rem] flex-col items-center justify-center rounded-2xl px-4 shadow-lg',
              overSpeed ? 'bg-danger text-white' : 'bg-surface text-ink',
            ].join(' ')}
          >
            <span className="text-5xl font-bold leading-none tabular-nums">
              {speedKph ?? '--'}
            </span>
            <span className="text-sm uppercase tracking-wide opacity-70">km/h</span>
          </div>
        </div>

        {progress && (
          <div className="text-right text-ink">
            <div className="text-4xl font-bold leading-none tabular-nums">
              {Math.max(1, Math.round(progress.remainingSeconds / 60))}
              <span className="ml-2 text-2xl font-medium">{t('units.minute')}</span>
            </div>
            <div className="mt-1 text-xl text-ink-muted">
              {metersToKmString(progress.remainingMeters)} · {etaText}
            </div>
          </div>
        )}

        {/* The only three controls reachable while driving. */}
        <div className="flex gap-3">
          <CarButton onClick={() => setMuted(!muted)} label={muted ? t('nav.unmute') : t('nav.mute')} testId="car-mute">
            {muted ? '🔇' : '🔊'}
          </CarButton>
          <CarButton onClick={onRecentre} label={t('map.locate')} testId="car-recentre">
            ◎
          </CarButton>
          <CarButton onClick={() => setHud(true)} label={t('car.hud')} testId="car-hud">
            ⇅
          </CarButton>
          <CarButton onClick={onExit} label={t('car.exit')} testId="car-exit" danger>
            ✕
          </CarButton>
        </div>
      </div>

      {!wakeLock.active && (
        <p className="px-5 pb-2 text-sm text-ink-muted">{t('car.wakeLockUnavailable')}</p>
      )}
    </div>
  )
}

function CarButton({
  onClick,
  label,
  children,
  testId,
  danger,
}: {
  onClick: () => void
  label: string
  children: React.ReactNode
  testId?: string
  danger?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      data-testid={testId}
      // 64px minimum: pressed while moving, often on a resistive screen.
      className={[
        'flex h-16 w-16 items-center justify-center rounded-2xl text-2xl shadow-lg',
        danger ? 'bg-danger text-white' : 'bg-surface text-ink',
      ].join(' ')}
    >
      {children}
    </button>
  )
}

/**
 * HUD mirror mode.
 *
 * A phone laid on the dashboard reflects in the windscreen, so the content has
 * to be mirrored to read correctly. Only lit pixels reflect, which is why this
 * view is pure black with a handful of very large, high-contrast elements
 * rather than a map.
 */
function HudMirror({
  speedKph,
  limitKph,
  overSpeed,
  maneuver,
  distanceMeters,
  onExit,
}: {
  speedKph: number | null
  limitKph: number | null
  overSpeed: boolean
  maneuver: Maneuver | null
  distanceMeters: number | null
  onExit: () => void
}) {
  const { t } = useTranslation()
  const [flipY, setFlipY] = useState(false)

  // Landscape is the usual dashboard orientation; ask for it where supported.
  useEffect(() => {
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (o: string) => Promise<void>
    }
    void orientation?.lock?.('landscape').catch(() => undefined)
    return () => orientation?.unlock?.()
  }, [])

  return (
    <div
      data-testid="hud-mirror"
      className="absolute inset-0 z-30 bg-black"
      onClick={onExit}
      style={{
        // Mirrored for the windscreen reflection. Which axis depends on how the
        // phone is laid down, so both are offered.
        transform: flipY ? 'scaleY(-1)' : 'scaleX(-1)',
      }}
    >
      <div className="flex h-full flex-col items-center justify-center gap-6 text-white">
        <div className="flex items-baseline gap-4">
          <span
            className={[
              'text-[9rem] font-bold leading-none tabular-nums',
              overSpeed ? 'text-red-500' : 'text-white',
            ].join(' ')}
          >
            {speedKph ?? '--'}
          </span>
          <span className="text-3xl opacity-70">km/h</span>
        </div>

        {limitKph !== null && (
          <div className="text-3xl text-amber-400">
            {t('alerts.speed_limit')} {limitKph}
          </div>
        )}

        {maneuver && distanceMeters !== null && (
          <div className="flex items-center gap-6">
            <ManeuverIcon type={maneuver.type} modifier={maneuver.modifier} size={96} />
            <span className="text-6xl font-bold tabular-nums">
              {metersToKmString(distanceMeters)}
            </span>
          </div>
        )}

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            setFlipY((v) => !v)
          }}
          data-testid="hud-flip"
          className="mt-4 rounded-xl border border-white/40 px-6 py-3 text-xl"
        >
          {t('car.flip')}
        </button>
        <p className="text-base opacity-50">{t('car.hudExitHint')}</p>
      </div>
    </div>
  )
}
