import { useCallback, useEffect, useRef, useState } from 'react'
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
import { createLocationSource } from '@/platform/geolocation'
import { getProviders } from '@/providers'
import type { Place, RouteProfile } from '@/providers/types'
import { useAlerts } from '@/alerts/useAlerts'
import { AlertStrip, SpeedPanel } from '@/ui/AlertStrip'
import { ReportButton } from '@/ui/ReportButton'
import { CarMode } from '@/car/CarMode'
import { OfflineSheet } from '@/ui/OfflineSheet'
import { useOnlineStatus } from '@/offline/useOffline'
import type { BuildingInfo } from '@/ui/BuildingsLayer'
import { BuildingCard } from '@/ui/BuildingCard'
import { useSocial } from '@/social/useSocial'
import { SavedSheet } from '@/ui/SavedSheet'
import { MenuSheet } from '@/ui/MenuSheet'
import { SourcesSheet } from '@/ui/SourcesSheet'
import { Onboarding, hasSeenOnboarding, markOnboardingSeen } from '@/ui/Onboarding'
import { selectedRoute } from '@/store/nav'
import type { IncidentKind } from '@/social/types'
import { haversineMeters } from '@/lib/geo'
import { alertPhrase, overSpeedPhrase } from '@/voice/phrases'
import { PRIORITY } from '@/voice/queue'

export default function App() {
  const { t, i18n } = useTranslation()
  useDayNight()
  const { planRoute, startNavigation, stopNavigation, speak } = useNavigation()

  const locationError = useAppStore((s) => s.locationError)
  const tileError = useAppStore((s) => s.tileError)
  const fix = useAppStore((s) => s.fix)
  const phase = useNavStore((s) => s.phase)
  const routeError = useNavStore((s) => s.routeError)
  const muted = useNavStore((s) => s.muted)

  // Alerts run whenever a position is known, not only while navigating — the
  // camera and hazard warnings are useful on any drive, which is exactly how
  // VietMap Live behaves.
  const alerts = useAlerts(true)
  const spokenOverSpeedAt = useRef(0)
  const [carMode, setCarMode] = useState(false)
  const [offlineOpen, setOfflineOpen] = useState(false)
  const [building, setBuilding] = useState<BuildingInfo | null>(null)
  const [savedOpen, setSavedOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(() => !hasSeenOnboarding())
  const social = useSocial()
  const tripStart = useRef<{
    at: number
    path: { lng: number; lat: number }[]
  } | null>(null)
  const { online } = useOnlineStatus()

  // Entering car mode automatically once guidance starts is what S2 does on a
  // head unit, and it is what a driver wants: they are not going to reach for
  // the screen at 60 km/h.
  useEffect(() => {
    if (phase === 'navigating') setCarMode(true)
  }, [phase])

  // Continuous position tracking for the whole session. Errors are surfaced,
  // not swallowed — a driver needs to know why the puck isn't moving.
  useEffect(() => {
    let source: { stop: () => void } | null = null
    let cancelled = false

    void (async () => {
      // Native when wrapped, browser otherwise — the native source keeps
      // reporting with the screen off, which the browser one cannot.
      const created = await createLocationSource()
      if (cancelled) return
      source = created

      created.start(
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
    })()

    return () => {
      cancelled = true
      source?.stop()
    }
  }, [t])

  // Speak alerts through the same queue as maneuvers so they can never overlap.
  const lang = i18n.language.startsWith('vi') ? 'vi' : 'en'
  useEffect(() => {
    const result = alerts.result
    if (!result || muted) return

    for (const a of result.announcements) {
      speak({
        key: a.key,
        text: alertPhrase(
          a.alert.alert.kind,
          a.alert.distanceMeters,
          a.alert.alert.speedLimitKph,
          lang,
        ),
        priority: a.priority,
      })
    }

    // Over-speed is a state rather than a proximity event, so it is rate-limited
    // separately — repeating it every tick would be intolerable.
    if (result.overSpeed && Date.now() - spokenOverSpeedAt.current > 45_000) {
      spokenOverSpeedAt.current = Date.now()
      speak({
        key: `overspeed:${Date.now()}`,
        text: overSpeedPhrase(result.currentSpeedLimitKph, lang),
        priority: PRIORITY.speedLimit,
      })
    }
  }, [alerts.result, speak, lang, muted])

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

  // Record a trip while navigating: start a breadcrumb when guidance begins and
  // write the finished trip when it ends.
  useEffect(() => {
    if (phase !== 'navigating') return

    tripStart.current = { at: Date.now(), path: [] }
    return useAppStore.subscribe((state, prev) => {
      if (state.fix === prev.fix || !state.fix || !tripStart.current) return
      const path = tripStart.current.path
      const last = path[path.length - 1]
      // Sample rather than storing every fix — one point per ~50 m is plenty to
      // redraw the route and keeps a long drive from bloating storage.
      if (!last || haversineMeters(last, state.fix.position) > 50) {
        path.push(state.fix.position)
      }
    })
  }, [phase])

  const onCancel = useCallback(() => {
    const started = tripStart.current
    const nav = useNavStore.getState()
    const route = selectedRoute(nav)

    if (started && started.path.length > 1) {
      const endedAt = Date.now()
      void social.saveTrip({
        id: crypto.randomUUID(),
        startedAt: started.at,
        endedAt,
        distanceMeters: Math.round(nav.progress?.distanceAlongMeters ?? route?.distanceMeters ?? 0),
        durationSeconds: Math.round((endedAt - started.at) / 1000),
        fromName: null,
        toName: nav.destination?.name ?? null,
        profile: nav.profile,
        path: started.path,
      })
    }
    tripStart.current = null

    stopNavigation()
    useAppStore.getState().selectPlace(null)
  }, [stopNavigation, social])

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
      <MapCanvas
        nearbyAlerts={alerts.result?.active.map((a) => a.alert) ?? []}
        onBuildingTap={setBuilding}
      />

      {building && !carMode && phase === 'idle' && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center p-3">
          <BuildingCard
            building={building}
            onClose={() => setBuilding(null)}
            onDirections={(place) => {
              setBuilding(null)
              useAppStore.getState().selectPlace(place)
              void planRoute(place)
            }}
          />
        </div>
      )}

      {carMode && (
        <CarMode
          alerts={alerts.result?.active ?? []}
          speedLimitKph={alerts.result?.currentSpeedLimitKph ?? null}
          overSpeed={alerts.result?.overSpeed ?? false}
          onExit={() => setCarMode(false)}
          onRecentre={() => useAppStore.getState().setFollowing(true)}
        />
      )}

      {/* Car Mode owns the whole screen; showing the browsing chrome underneath
          it would double up the trip bar and the controls. */}
      {!carMode && (
        <>
          {/* Top: search when browsing, guidance when driving. */}
          <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3">
            {navigating ? <GuidanceBanner /> : <SearchPanel />}
            {/* Only what's needed at a glance stays on the map: find me, drive, and
            one menu. Everything else moved behind a labelled list, because a
            column of unlabelled icons is not something you learn at speed. */}
            <div className="flex flex-col items-end gap-2">
              <MapControls />
              <button
                type="button"
                onClick={() => setCarMode(true)}
                aria-label={t('car.enter')}
                title={t('car.enter')}
                data-testid="car-mode-button"
                className="pointer-events-auto flex h-12 w-12 items-center justify-center rounded-xl bg-surface text-xl text-ink shadow-lg ring-1 ring-black/5"
              >
                🚗
              </button>
              <button
                type="button"
                onClick={() => setMenuOpen(true)}
                aria-label={t('menu.open')}
                title={t('menu.open')}
                data-testid="menu-button"
                className="pointer-events-auto flex h-12 w-12 items-center justify-center rounded-xl bg-surface text-xl text-ink shadow-lg ring-1 ring-black/5"
              >
                ☰
              </button>
              {alerts.result && <AlertStrip alerts={alerts.result.active} />}
            </div>
          </div>

          {/* Report an incident — the primary path to real coverage. */}
          <div className="pointer-events-none absolute bottom-28 right-3">
            <ReportButton
              onReport={async (kind: IncidentKind, position, bearing) => {
                const saved = await social.report(kind, position, bearing)
                // A camera is infrastructure, so it also joins the live alert index
                // straight away and starts warning on this drive.
                if (saved && kind === 'camera') {
                  alerts.addAlert({
                    id: saved.id,
                    kind: 'speed_camera',
                    position: saved.position,
                    bearing: saved.bearing,
                    speedLimitKph: null,
                    name: null,
                    source: 'community',
                    confidence: social.confidenceOf(saved),
                    updatedAt: saved.reportedAt,
                  })
                }
                return saved
              }}
            />
          </div>

          {/* Speed and limit, bottom-left — where a driver's eye already goes. */}
          {(navigating || (fix?.speed ?? 0) > 1) && (
            <div className="pointer-events-none absolute bottom-24 left-3">
              <SpeedPanel
                speedKph={fix?.speed !== null && fix?.speed !== undefined ? fix.speed * 3.6 : null}
                limitKph={alerts.result?.currentSpeedLimitKph ?? null}
                overSpeed={alerts.result?.overSpeed ?? false}
              />
            </div>
          )}

          {(locationError || routeErrorText || tileError || !online) && (
            <div className="pointer-events-none absolute inset-x-0 top-24 flex flex-col items-center gap-2 px-3">
              {/* A rejected or misconfigured key silently falls back to the open
              basemap. Saying so is the difference between "the map looks
              different today" and a fixable problem. */}
              {tileError && (
                <button
                  type="button"
                  data-testid="tile-error-banner"
                  onClick={() => setSourcesOpen(true)}
                  className="pointer-events-auto rounded-xl bg-ink px-4 py-2 text-left text-sm text-canvas shadow-lg"
                >
                  {t('map.tileError')}
                </button>
              )}
              {!online && (
                <p
                  data-testid="offline-banner"
                  className="pointer-events-auto rounded-xl bg-ink px-4 py-2 text-sm text-canvas shadow-lg"
                >
                  {/* While navigating, say what still works rather than just
                  announcing the loss — the cached route keeps guiding. */}
                  {navigating ? t('offline.degradedReroute') : t('offline.banner')}
                </p>
              )}
              {(locationError || routeErrorText) && (
                <p
                  data-testid="error-banner"
                  className="pointer-events-auto rounded-xl bg-danger px-4 py-2 text-sm text-white shadow-lg"
                >
                  {routeErrorText ?? locationError}
                </p>
              )}
            </div>
          )}

          {/* Bottom sheets. */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-2 p-3">
            {menuOpen && (
              <MenuSheet
                onClose={() => setMenuOpen(false)}
                onCarMode={() => {
                  setMenuOpen(false)
                  setCarMode(true)
                }}
                onOffline={() => {
                  setMenuOpen(false)
                  setOfflineOpen(true)
                }}
                onSaved={() => {
                  setMenuOpen(false)
                  setSavedOpen(true)
                }}
                onSources={() => {
                  setMenuOpen(false)
                  setSourcesOpen(true)
                }}
                onHelp={() => {
                  setMenuOpen(false)
                  setHelpOpen(true)
                }}
              />
            )}

            {sourcesOpen && <SourcesSheet onClose={() => setSourcesOpen(false)} />}

            {offlineOpen && <OfflineSheet onClose={() => setOfflineOpen(false)} />}

            {savedOpen && (
              <SavedSheet
                social={social}
                onClose={() => setSavedOpen(false)}
                onPick={(place) => {
                  setSavedOpen(false)
                  useAppStore.getState().selectPlace(place)
                }}
              />
            )}

            {navigating ? (
              <TripBar onStop={onCancel} />
            ) : (
              !offlineOpen &&
              !savedOpen &&
              !menuOpen && (
                <>
                  <PlaceCard onDirections={onDirections} onSave={social.savePlace} />
                  <RoutePreview
                    onStart={() => void startNavigation()}
                    onCancel={onCancel}
                    onProfileChange={onProfileChange}
                  />
                </>
              )
            )}

            {phase === 'idle' && (
              <p
                data-testid="status-line"
                className="pointer-events-none rounded-full bg-surface/80 px-3 py-1 text-xs text-ink-muted backdrop-blur"
              >
                {t('provider.label')}: {t(`provider.${providerName}`)}
                {alerts.ready && ` · ${t('alerts.coverage', { count: alerts.count })}`}
              </p>
            )}
          </div>
        </>
      )}

      {/* Shown once on first run, then only from the menu. */}
      {helpOpen && (
        <Onboarding
          onClose={() => {
            markOnboardingSeen()
            setHelpOpen(false)
          }}
        />
      )}
    </div>
  )
}
