import type { BBox } from '@/providers/types'

/**
 * Downloadable map regions.
 *
 * Offline maps are the feature S2 is built on — it navigates with no internet
 * at all. Vietnam as a whole is far too much to download onto a phone at usable
 * zoom levels, so the country is split into the areas people actually drive in.
 *
 * Zoom ranges are chosen per region type: cities need street-level detail
 * (z16), while a whole province only needs enough to follow a highway (z13).
 */

export interface Region {
  id: string
  nameVi: string
  nameEn: string
  /** [west, south, east, north] */
  bbox: BBox
  minZoom: number
  maxZoom: number
}

export const REGIONS: Region[] = [
  {
    id: 'hcmc',
    nameVi: 'TP. Hồ Chí Minh',
    nameEn: 'Ho Chi Minh City',
    bbox: [106.55, 10.65, 106.85, 10.92],
    minZoom: 11,
    maxZoom: 16,
  },
  {
    id: 'hanoi',
    nameVi: 'Hà Nội',
    nameEn: 'Hanoi',
    bbox: [105.72, 20.92, 105.94, 21.12],
    minZoom: 11,
    maxZoom: 16,
  },
  {
    id: 'danang',
    nameVi: 'Đà Nẵng',
    nameEn: 'Da Nang',
    bbox: [108.12, 15.95, 108.32, 16.13],
    minZoom: 11,
    maxZoom: 16,
  },
  {
    id: 'haiphong',
    nameVi: 'Hải Phòng',
    nameEn: 'Hai Phong',
    bbox: [106.6, 20.77, 106.78, 20.92],
    minZoom: 11,
    maxZoom: 16,
  },
  {
    id: 'cantho',
    nameVi: 'Cần Thơ',
    nameEn: 'Can Tho',
    bbox: [105.68, 9.98, 105.86, 10.13],
    minZoom: 11,
    maxZoom: 16,
  },
  {
    id: 'vietnam-overview',
    nameVi: 'Toàn quốc (tổng quan)',
    nameEn: 'Whole country (overview)',
    // Enough to see where you are and follow a national highway, not to find a
    // house number. Going deeper here would be gigabytes.
    bbox: [102.1, 8.2, 109.5, 23.4],
    minZoom: 5,
    maxZoom: 9,
  },
]

/** Tile x/y range covering a bbox at a zoom level. */
export function tileRange(bbox: BBox, zoom: number) {
  const [west, south, east, north] = bbox
  return {
    minX: lngToTileX(west, zoom),
    maxX: lngToTileX(east, zoom),
    minY: latToTileY(north, zoom),
    maxY: latToTileY(south, zoom),
  }
}

function lngToTileX(lng: number, zoom: number): number {
  return Math.floor(((lng + 180) / 360) * 2 ** zoom)
}

function latToTileY(lat: number, zoom: number): number {
  const rad = (lat * Math.PI) / 180
  return Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** zoom)
}

/** Every tile URL needed for a region. */
export function tilesForRegion(region: Region, template: string): string[] {
  const urls: string[] = []

  for (let z = region.minZoom; z <= region.maxZoom; z++) {
    const { minX, maxX, minY, maxY } = tileRange(region.bbox, z)
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        urls.push(template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)))
      }
    }
  }

  return urls
}

/** Tile count for a region, without building the URL list. */
export function countTiles(region: Region): number {
  let total = 0
  for (let z = region.minZoom; z <= region.maxZoom; z++) {
    const { minX, maxX, minY, maxY } = tileRange(region.bbox, z)
    total += (maxX - minX + 1) * (maxY - minY + 1)
  }
  return total
}

/** Rough download size. OSM raster tiles average about 15 KB. */
export function estimateBytes(region: Region): number {
  return countTiles(region) * 15_000
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(0)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
}
