import { useEffect, useRef } from 'react'
import maplibregl, { type Map as MapLibreMap, type StyleSpecification } from 'maplibre-gl'
import { getEffectiveSources, resolveStyle } from '@/providers'
import { viewportAttribution } from '@/providers/google/tiles'
import { DEFAULT_CENTER, DEFAULT_ZOOM, useAppStore } from '@/store'
import { selectedRoute, useNavStore } from '@/store/nav'
import { clearRoutes, ensureRouteLayers, fitRoute, setRoutes } from './RouteLayer'
import { ensureAlertLayers, setAlerts } from './AlertLayer'
import { addBuildings, buildingAt, highlightBuilding, type BuildingInfo } from './BuildingsLayer'
import type { Alert } from '@/alerts/types'

/**
 * The map surface.
 *
 * Deliberately imperative: the MapLibre instance lives in a ref and is driven by
 * transient Zustand subscriptions, so a 1 Hz position stream never triggers a
 * React render. Only genuinely structural changes (theme, variant, selected
 * place) go through hooks.
 *
 * One MapLibre renderer draws every basemap, Google's included. Google's tiles
 * arrive as a raster source rather than through their JavaScript SDK, which
 * keeps the 3D buildings, route line, alert pins and vehicle puck working
 * unchanged no matter which provider is supplying the map underneath.
 */
export function MapCanvas({
  nearbyAlerts = [],
  onBuildingTap,
}: {
  nearbyAlerts?: Alert[]
  onBuildingTap?: (info: BuildingInfo | null) => void
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const creditRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const puckRef = useRef<maplibregl.Marker | null>(null)
  const destMarkerRef = useRef<maplibregl.Marker | null>(null)

  const theme = useAppStore((s) => s.theme)
  const variant = useAppStore((s) => s.variant)
  const sourcesRevision = useAppStore((s) => s.sourcesRevision)
  const pitch = useAppStore((s) => s.pitch)
  const selectedPlace = useAppStore((s) => s.selectedPlace)
  const routes = useNavStore((s) => s.routes)
  const selectedRouteId = useNavStore((s) => s.selectedRouteId)
  const phase = useNavStore((s) => s.phase)

  // --- create the map exactly once -----------------------------------------
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return

    let cancelled = false
    let dispose: (() => void) | null = null

    // Style resolution is asynchronous now: Google's tile endpoint needs a
    // session token fetched up front. Everything below waits for it rather than
    // constructing a map against a style that isn't ready.
    void (async () => {
      const { theme: initialTheme, variant: initialVariant } = useAppStore.getState()
      const resolved = await resolveStyle(initialTheme, initialVariant)

      const container = containerRef.current
      if (cancelled || !container || mapRef.current) return

      useAppStore.getState().setTileError(resolved.error)

      const map = new maplibregl.Map({
        container,
        style: resolved.style as StyleSpecification,
        center: [DEFAULT_CENTER.lng, DEFAULT_CENTER.lat],
        zoom: DEFAULT_ZOOM,
        attributionControl: false,
        // Vector tiles overzoom cleanly past their cut zoom, so the map keeps
        // going well beyond where a raster basemap turns to mush — this is what
        // lets you get right down onto an individual house.
        maxZoom: 21,
        maxPitch: 75,
        // Head units are often low-powered; skip the extra work when unsupported.
        antialias: false,
      })

      map.addControl(
        new maplibregl.AttributionControl({
          compact: true,
          customAttribution: resolved.attribution,
        }),
        'bottom-right',
      )
      map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right')
      map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left')

      // Any manual gesture means the driver wants to look around: stop chasing.
      map.on('dragstart', () => useAppStore.getState().setFollowing(false))

      mapRef.current = map
      // Exposed for the screenshot harness and for debugging in the console;
      // nothing in the app reads it.
      ;(container as HTMLDivElement & { _vmMap?: MapLibreMap })._vmMap = map

      map.on('load', () => {
        // Buildings first, so the route and alert layers draw above them.
        addBuildings(map, useAppStore.getState().theme)
        ensureRouteLayers(map)
        ensureAlertLayers(map)
      })

      // Tapping a building reports what it is — height, storeys, footprint size —
      // which the vector data carries and a raster map simply cannot answer. The
      // building is highlighted and the camera leans in so you can actually look
      // at the thing you just tapped.
      map.on('click', (e) => {
        if (!onBuildingTap) return
        const info = buildingAt(map, e.point, e.lngLat)
        highlightBuilding(map, info)
        onBuildingTap(info)

        if (info?.centre && useNavStore.getState().phase !== 'navigating') {
          map.easeTo({
            center: [info.centre.lng, info.centre.lat],
            zoom: Math.max(map.getZoom(), 17.5),
            // Tilt in if the map was flat, so the building has visible height.
            pitch: Math.max(map.getPitch(), 55),
            duration: 700,
            // Leave room for the detail card at the bottom.
            padding: { top: 0, bottom: 220, left: 0, right: 0 },
          })
        }
      })

      const stopCredits = trackViewportCredit(map, creditRef)

      // Drive the camera from the position stream without re-rendering React.
      const unsubscribe = useAppStore.subscribe((state, prev) => {
        if (state.fix === prev.fix) return
        const fix = state.fix
        if (!fix) return

        const nav = useNavStore.getState()
        const navigating = nav.phase === 'navigating'
        // While navigating, follow the snapped position rather than the raw fix:
        // the vehicle should track the road, not wander off it with GPS noise.
        const target = navigating && nav.snapped ? nav.snapped.position : fix.position

        if (!puckRef.current) {
          puckRef.current = new maplibregl.Marker({ element: createPuck() })
            .setLngLat([target.lng, target.lat])
            .addTo(map)
        } else {
          puckRef.current.setLngLat([target.lng, target.lat])
        }

        if (state.following) {
          map.easeTo({
            center: [target.lng, target.lat],
            // Course-up while driving, north-up when just browsing.
            bearing: navigating && nav.snapped ? nav.snapped.routeBearing : map.getBearing(),
            pitch: navigating ? 55 : 0,
            zoom: navigating ? Math.max(map.getZoom(), 16.5) : map.getZoom(),
            // Linear easing over roughly the GPS interval reads as continuous
            // motion; the default ease makes the map lurch and settle.
            duration: 900,
            easing: (t) => t,
            // Sit the vehicle in the lower third so the driver sees what's ahead.
            // The key must be omitted rather than set to undefined — MapLibre
            // reads `padding.top` directly and throws on an explicit undefined.
            ...(navigating ? { padding: { top: 260, bottom: 0, left: 0, right: 0 } } : {}),
          })
        }
      })

      dispose = () => {
        unsubscribe()
        stopCredits()
        map.remove()
        mapRef.current = null
        puckRef.current = null
        destMarkerRef.current = null
      }
    })()

    return () => {
      cancelled = true
      dispose?.()
    }
  }, [])

  // --- theme, variant and source changes ------------------------------------
  // The desired theme is held in a ref so a deferred apply always uses the
  // latest value. Capturing `theme` in the closure meant that when the user
  // switched themes while a style was still loading, a stale handler would fire
  // afterwards and revert the map — the style visibly refused to change.
  const desiredThemeRef = useRef(theme)

  useEffect(() => {
    desiredThemeRef.current = theme
    const map = mapRef.current
    if (!map) return

    let cancelled = false

    void (async () => {
      const resolved = await resolveStyle(theme, variant)
      if (cancelled || !mapRef.current) return

      useAppStore.getState().setTileError(resolved.error)

      // setStyle is safe to call at any point — MapLibre handles an in-flight
      // load itself. An earlier version gated this on isStyleLoaded() and
      // deferred to a `styledata` listener otherwise, which deadlocked: while
      // vector tiles are still arriving isStyleLoaded() is false, but once the
      // style has settled `styledata` never fires again, so the deferred swap
      // never ran and the theme visibly refused to change.
      map.setStyle(resolved.style as StyleSpecification, { diff: true })

      // A style swap discards custom layers, so everything we added has to be
      // reinstated. The ref is read at fire time so a rapid second switch
      // doesn't reinstate against a stale theme.
      const reinstate = () => {
        // Bail if this map was torn down, or replaced by a later effect run.
        if (mapRef.current !== map) return
        addBuildings(map, desiredThemeRef.current)
        ensureRouteLayers(map)
        ensureAlertLayers(map)
      }

      // Both paths, not one. `setStyle` applies its diff synchronously, so when
      // the sources are already loaded the style is usable immediately and the
      // next 'idle' may never come. Worse, an 'idle' queued before the swap can
      // consume a lone once() before the new style has applied, which silently
      // loses the 3D buildings, the route line and the alert pins — exactly what
      // happened when a rejected API key swapped the basemap back to the open
      // one. Re-adding is idempotent, so running it twice costs nothing.
      if (map.isStyleLoaded()) reinstate()
      map.once('idle', reinstate)
    })()

    return () => {
      cancelled = true
    }
  }, [theme, variant, sourcesRevision])

  // --- selected destination pin ---------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    destMarkerRef.current?.remove()
    destMarkerRef.current = null

    if (!selectedPlace) return

    destMarkerRef.current = new maplibregl.Marker({ color: '#e11d48' })
      .setLngLat([selectedPlace.position.lng, selectedPlace.position.lat])
      .addTo(map)

    map.flyTo({
      center: [selectedPlace.position.lng, selectedPlace.position.lat],
      zoom: Math.max(map.getZoom(), 16),
      duration: 900,
    })
  }, [selectedPlace])

  // --- route rendering ------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const draw = () => {
      if (routes.length === 0) {
        clearRoutes(map)
        return
      }
      setRoutes(map, routes, selectedRouteId)
      // Frame the whole route while previewing; once navigating the follow
      // camera owns the viewport and refitting would fight it.
      if (phase === 'preview') {
        const active = selectedRoute(useNavStore.getState())
        if (active) fitRoute(map, active)
      }
    }

    if (map.isStyleLoaded()) draw()
    else map.once('load', draw)
  }, [routes, selectedRouteId, phase])

  // --- camera tilt ----------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    // Only drive the tilt while browsing; the follow camera owns pitch during
    // navigation and the two would fight.
    if (useNavStore.getState().phase === 'navigating') return

    map.easeTo({
      pitch,
      // Tilting at low zoom shows nothing but horizon, so lean in far enough
      // that buildings are actually in view.
      zoom: pitch > 0 ? Math.max(map.getZoom(), 16) : map.getZoom(),
      duration: 600,
    })
  }, [pitch])

  // --- alert pins -----------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const draw = () => setAlerts(map, nearbyAlerts)
    if (map.isStyleLoaded()) draw()
    else map.once('load', draw)
  }, [nearbyAlerts])

  return (
    <>
      <div ref={containerRef} className="absolute inset-0" data-testid="map-canvas" />
      {/* Google's terms require the per-viewport data credits to be shown, and
          they change as you pan — imagery over Vietnam is not always Google's
          own. Rendered outside the attribution control because MapLibre has no
          way to update a source's attribution after the style is loaded. */}
      <div
        ref={creditRef}
        data-testid="map-credit"
        className="pointer-events-none absolute bottom-7 left-2 z-10 max-w-[60vw] truncate text-[10px] text-ink-muted drop-shadow-[0_1px_1px_rgba(255,255,255,0.6)]"
      />
    </>
  )
}

/**
 * Keep the Google viewport credit current as the map moves.
 *
 * Debounced, because panning fires continuously and this is a billed-adjacent
 * request; and abortable, because a fast pan would otherwise race several
 * responses and settle on whichever landed last rather than the newest.
 */
function trackViewportCredit(
  map: MapLibreMap,
  creditRef: React.RefObject<HTMLDivElement | null>,
): () => void {
  if (getEffectiveSources().tiles !== 'google') return () => undefined

  let timer: ReturnType<typeof setTimeout> | null = null
  let inFlight: AbortController | null = null

  const update = () => {
    inFlight?.abort()
    const controller = new AbortController()
    inFlight = controller

    const bounds = map.getBounds()
    const { theme, variant } = useAppStore.getState()

    void viewportAttribution(
      theme,
      variant,
      {
        north: bounds.getNorth(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        west: bounds.getWest(),
      },
      map.getZoom(),
      controller.signal,
    ).then((credit) => {
      if (controller.signal.aborted || !creditRef.current) return
      creditRef.current.textContent = credit ?? ''
    })
  }

  const onMoveEnd = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(update, 500)
  }

  map.on('moveend', onMoveEnd)
  map.once('load', update)

  return () => {
    if (timer) clearTimeout(timer)
    inFlight?.abort()
    map.off('moveend', onMoveEnd)
  }
}

/** The vehicle puck: a bearing-aware dot with an accuracy halo. */
function createPuck(): HTMLElement {
  const el = document.createElement('div')
  el.className = 'vm-puck'
  el.innerHTML = `
    <span class="vm-puck__halo"></span>
    <span class="vm-puck__dot"></span>
  `
  return el
}
