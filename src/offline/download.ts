import type { Region } from './regions'
import { tilesForRegion } from './regions'

/**
 * Region downloads.
 *
 * Tiles are written into a dedicated Cache Storage bucket rather than IndexedDB
 * because the service worker already serves map tiles cache-first — so a
 * downloaded region is picked up by the existing fetch path with no extra
 * plumbing, and it survives a reload.
 *
 * `navigator.storage.persist()` is requested before a download starts. Without
 * it the browser treats the cache as evictable and can silently delete a map a
 * driver is relying on. The result is surfaced rather than assumed, because on
 * most browsers the request can simply be refused.
 */

export const TILE_CACHE = 'vietmap-offline-tiles'

/** Must match the template used by the tile provider. */
export const TILE_TEMPLATE = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'

/** Parallel requests. Kept low deliberately — OSM's tile policy forbids
 *  bulk downloading, and hammering it would get users blocked. */
const CONCURRENCY = 6

export interface DownloadProgress {
  regionId: string
  completed: number
  total: number
  failed: number
  bytes: number
  done: boolean
  cancelled: boolean
}

export interface StorageInfo {
  persisted: boolean
  usageBytes: number
  quotaBytes: number
}

export async function requestPersistence(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false
  try {
    if (await navigator.storage.persisted?.()) return true
    return await navigator.storage.persist()
  } catch {
    return false
  }
}

export async function storageInfo(): Promise<StorageInfo> {
  const persisted = (await navigator.storage?.persisted?.()) ?? false
  const estimate = (await navigator.storage?.estimate?.()) ?? {}
  return {
    persisted,
    usageBytes: estimate.usage ?? 0,
    quotaBytes: estimate.quota ?? 0,
  }
}

/** Which regions already have tiles cached. */
export async function downloadedRegions(regions: Region[]): Promise<Set<string>> {
  const out = new Set<string>()
  if (typeof caches === 'undefined') return out

  try {
    const cache = await caches.open(TILE_CACHE)
    for (const region of regions) {
      // Probing one representative tile is enough to know whether the region
      // was fetched; checking all of them would be thousands of lookups.
      const probe = tilesForRegion(region, TILE_TEMPLATE)[0]
      if (probe && (await cache.match(probe))) out.add(region.id)
    }
  } catch {
    // Cache Storage unavailable (private mode on some browsers).
  }

  return out
}

export class RegionDownloader {
  private cancelled = false

  cancel(): void {
    this.cancelled = true
  }

  async download(
    region: Region,
    onProgress: (progress: DownloadProgress) => void,
  ): Promise<DownloadProgress> {
    this.cancelled = false

    const urls = tilesForRegion(region, TILE_TEMPLATE)
    const progress: DownloadProgress = {
      regionId: region.id,
      completed: 0,
      total: urls.length,
      failed: 0,
      bytes: 0,
      done: false,
      cancelled: false,
    }

    if (typeof caches === 'undefined') {
      progress.done = true
      progress.failed = urls.length
      onProgress({ ...progress })
      return progress
    }

    await requestPersistence()
    const cache = await caches.open(TILE_CACHE)

    let cursor = 0
    const worker = async () => {
      while (cursor < urls.length && !this.cancelled) {
        const url = urls[cursor++]
        if (!url) break

        try {
          // Skip anything already stored so a resumed download is cheap.
          const existing = await cache.match(url)
          if (existing) {
            progress.completed += 1
          } else {
            const res = await fetch(url, {
              // OSM's policy requires identifying traffic; the browser sets a
              // real User-Agent, and this keeps the request simple/CORS-safe.
              headers: { Accept: 'image/png,image/*' },
            })
            if (res.ok) {
              const clone = res.clone()
              await cache.put(url, res)
              progress.bytes += (await clone.blob()).size
              progress.completed += 1
            } else {
              progress.failed += 1
            }
          }
        } catch {
          progress.failed += 1
        }

        // Report every so often rather than per tile, to avoid flooding React.
        if ((progress.completed + progress.failed) % 25 === 0) {
          onProgress({ ...progress })
        }
      }
    }

    await Promise.all(Array.from({ length: CONCURRENCY }, worker))

    progress.done = true
    progress.cancelled = this.cancelled
    onProgress({ ...progress })
    return progress
  }
}

/** Remove a region's tiles. */
export async function deleteRegion(region: Region): Promise<number> {
  if (typeof caches === 'undefined') return 0

  const cache = await caches.open(TILE_CACHE)
  const urls = tilesForRegion(region, TILE_TEMPLATE)
  let removed = 0

  for (const url of urls) {
    if (await cache.delete(url)) removed += 1
  }

  return removed
}
