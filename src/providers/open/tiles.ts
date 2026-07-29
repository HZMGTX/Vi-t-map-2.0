import type { MapTheme, TileProvider } from '../types'

/**
 * OpenStreetMap raster tiles.
 *
 * Raster rather than vector because it needs zero API key and works today. The
 * night theme is produced with MapLibre's raster colour operations rather than a
 * second tile source, so it costs no extra bandwidth — important on a phone in a
 * car. Vector tiles arrive with the PMTiles offline milestone.
 *
 * OSM's public tile server is fine for development but has a firm usage policy
 * and must not carry production traffic; see README for self-hosting notes.
 */

const OSM_TILES = ['https://tile.openstreetmap.org/{z}/{x}/{y}.png']

const ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'

function buildStyle(theme: MapTheme): unknown {
  const night = theme === 'night'
  return {
    version: 8,
    name: `osm-${theme}`,
    // MapLibre needs a glyph source to render any symbol layer we add later
    // (route shields, POI labels, alert badges).
    glyphs: 'https://fonts.openmaptiles.org/{fontstack}/{range}.pbf',
    sources: {
      osm: {
        type: 'raster',
        tiles: OSM_TILES,
        tileSize: 256,
        maxzoom: 19,
        attribution: ATTRIBUTION,
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': night ? '#0b1120' : '#e8e4dd' },
      },
      {
        id: 'osm',
        type: 'raster',
        source: 'osm',
        paint: night
          ? {
              // Dim and desaturate so the route line and alerts stay dominant
              // at night, and so the screen doesn't blind the driver.
              'raster-brightness-min': 0.05,
              'raster-brightness-max': 0.45,
              'raster-saturation': -0.45,
              'raster-contrast': 0.1,
              'raster-opacity': 0.9,
            }
          : {
              'raster-brightness-min': 0,
              'raster-brightness-max': 1,
              'raster-saturation': -0.1,
              'raster-contrast': 0,
              'raster-opacity': 1,
            },
      },
    ],
  }
}

export const openTileProvider: TileProvider = {
  id: 'osm-raster',
  attribution: ATTRIBUTION,
  getStyle(theme: MapTheme) {
    return buildStyle(theme)
  },
}
