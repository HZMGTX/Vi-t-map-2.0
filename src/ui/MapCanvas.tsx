import { useEffect, useRef } from 'react'
import maplibregl, { type Map as MapLibreMap, type StyleSpecification } from 'maplibre-gl'
import { getProviders } from '@/providers'
import { DEFAULT_CENTER, DEFAULT_ZOOM, useAppStore } from '@/store'

/**
 * The map surface.
 *
 * Deliberately imperative: the MapLibre instance lives in a ref and is driven by
 * transient Zustand subscriptions, so a 1 Hz position stream never triggers a
 * React render. Only genuinely structural changes (theme, selected place) go
 * through hooks.
 */
export function MapCanvas() {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const puckRef = useRef<maplibregl.Marker | null>(null)
  const destMarkerRef = useRef<maplibregl.Marker | null>(null)

  const theme = useAppStore((s) => s.theme)
  const selectedPlace = useAppStore((s) => s.selectedPlace)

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

    // Drive the camera from the position stream without re-rendering React.
    const unsubscribe = useAppStore.subscribe((state, prev) => {
      if (state.fix === prev.fix) return
      const fix = state.fix
      if (!fix) return

      if (!puckRef.current) {
        puckRef.current = new maplibregl.Marker({ element: createPuck() })
          .setLngLat([fix.position.lng, fix.position.lat])
          .addTo(map)
      } else {
        puckRef.current.setLngLat([fix.position.lng, fix.position.lat])
      }

      if (state.following) {
        map.easeTo({
          center: [fix.position.lng, fix.position.lat],
          // Linear easing over roughly the GPS interval reads as continuous
          // motion; the default ease makes the map lurch and settle.
          duration: 900,
          easing: (t) => t,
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
