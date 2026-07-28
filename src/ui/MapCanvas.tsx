import { useEffect, useRef } from 'react'
import maplibregl, { type Map as MapLibreMap, type StyleSpecification } from 'maplibre-gl'
import { getProviders } from '@/providers'
import { DEFAULT_CENTER, DEFAULT_ZOOM, useAppStore } from '@/store'
import { selectedRoute, useNavStore } from '@/store/nav'
import { clearRoutes, ensureRouteLayers, fitRoute, setRoutes } from './RouteLayer'
import { ensureAlertLayers, setAlerts } from './AlertLayer'
import type { Alert } from '@/alerts/types'

/**
 * The map surface.
 *
 * Deliberately imperative: the MapLibre instance lives in a ref and is driven by
 * transient Zustand subscriptions, so a 1 Hz position stream never triggers a
 * React render. Only genuinely structural changes (theme, selected place) go
 * through hooks.
 */
export function MapCanvas({ nearbyAlerts = [] }: { nearbyAlerts?: Alert[] }) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const puckRef = useRef<maplibregl.Marker | null>(null)
  const destMarkerRef = useRef<maplibregl.Marker | null>(null)

  const theme = useAppStore((s) => s.theme)
  const selectedPlace = useAppStore((s) => s.selectedPlace)
  const routes = useNavStore((s) => s.routes)
  const selectedRouteId = useNavStore((s) => s.selectedRouteId)
  const phase = useNavStore((s) => s.phase)

  // --- create the map exactly once -----------------------------------------
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return

    const providers = getProviders()
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: providers.tiles.getStyle('day') as StyleSpecification,
      center: [DEFAULT_CENTER.lng, DEFAULT_CENTER.lat],
      zoom: DEFAULT_ZOOM,
      attributionControl: false,
      // Head units are often low-powered; skip the extra work when unsupported.
      antialias: false,
    })

    map.addControl(
      new maplibregl.AttributionControl({ compact: true, customAttribution: providers.tiles.attribution }),
      'bottom-right',
    )
    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'bottom-right')
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left')

    // Any manual gesture means the driver wants to look around: stop chasing.
    map.on('dragstart', () => useAppStore.getState().setFollowing(false))

    mapRef.current = map

    map.on('load', () => {
      ensureRouteLayers(map)
      ensureAlertLayers(map)
    })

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

    return () => {
      unsubscribe()
      map.remove()
      mapRef.current = null
      puckRef.current = null
      destMarkerRef.current = null
    }
  }, [])

  // --- theme changes --------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const providers = getProviders()
    // Diffed style swap: a full reload flashes white, which at night is genuinely
    // dangerous for a driver. Diffing only works once the first style has
    // finished loading, so wait for it rather than logging a warning and
    // rebuilding from scratch.
    const apply = () =>
      map.setStyle(providers.tiles.getStyle(theme) as StyleSpecification, { diff: true })

    if (map.isStyleLoaded()) apply()
    else map.once('styledata', apply)
  }, [theme])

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

  // --- alert pins -----------------------------------------------------------
  useEffect(() => {
    const map = mapRef.current
    if (!map) return

    const draw = () => setAlerts(map, nearbyAlerts)
    if (map.isStyleLoaded()) draw()
    else map.once('load', draw)
  }, [nearbyAlerts])

  return <div ref={containerRef} className="absolute inset-0" data-testid="map-canvas" />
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
