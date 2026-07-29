import type { MapTheme, TileProvider } from '../types'

/**
 * Vector tiles from OpenFreeMap.
 *
 * Raster tiles are pictures — they cannot be tilted into 3D, restyled for night
 * without dimming the whole image, or queried for what a shape actually is.
 * Vector tiles carry the geometry, which is what makes building extrusions,
 * true day/night styling and tap-to-inspect possible at all.
 *
 * OpenFreeMap serves the full OpenMapTiles schema with no API key and no
 * registration, including `render_height` and `render_min_height` on the
 * building layer, which is exactly what the 3D view needs.
 *
 * Tiles are cut to zoom 14 and overzoomed beyond that, so a city downloaded for
 * offline use is far fewer tiles than the equivalent raster pyramid while still
 * rendering crisply at street level.
 */

const STYLES: Record<MapTheme, string> = {
  day: 'https://tiles.openfreemap.org/styles/liberty',
  night: 'https://tiles.openfreemap.org/styles/dark',
}

export const openVectorTileProvider: TileProvider = {
  id: 'openfreemap-vector',
  attribution:
    '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · ' +
    '<a href="https://openfreemap.org">OpenFreeMap</a>',
  getStyle(theme: MapTheme) {
    return STYLES[theme]
  },
}

/** Vector tile URL template, used by the offline downloader. */
export const VECTOR_TILE_TEMPLATE = 'https://tiles.openfreemap.org/planet/{z}/{x}/{y}.pbf'

/** OpenMapTiles data is cut to this zoom; higher zooms overzoom from it. */
export const VECTOR_MAX_ZOOM = 14
