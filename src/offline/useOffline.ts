import { useCallback, useEffect, useRef, useState } from 'react'
import { REGIONS, type Region } from './regions'
import {
  deleteRegion,
  downloadedRegions,
  RegionDownloader,
  storageInfo,
  type DownloadProgress,
  type StorageInfo,
} from './download'

/**
 * Connectivity, region downloads, and storage state.
 *
 * `navigator.onLine` is famously optimistic — it reports true whenever a
 * network interface exists, which on a phone in a tunnel or on a car head unit
 * connected to a dashcam's Wi-Fi is exactly wrong. So the flag is treated as a
 * hint and corrected by whether requests actually succeed.
 */
export function useOnlineStatus(): { online: boolean; reportFailure: () => void; reportSuccess: () => void } {
  const [flag, setFlag] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  )
  const [observed, setObserved] = useState<boolean | null>(null)
  const failures = useRef(0)

  useEffect(() => {
    const up = () => {
      setFlag(true)
      failures.current = 0
      setObserved(null)
    }
    const down = () => setFlag(false)

    window.addEventListener('online', up)
    window.addEventListener('offline', down)
    return () => {
      window.removeEventListener('online', up)
      window.removeEventListener('offline', down)
    }
  }, [])

  const reportFailure = useCallback(() => {
    failures.current += 1
    // One failure is noise; a run of them means the connection is gone whatever
    // the browser claims.
    if (failures.current >= 2) setObserved(false)
  }, [])

  const reportSuccess = useCallback(() => {
    failures.current = 0
    setObserved(true)
  }, [])

  return { online: observed ?? flag, reportFailure, reportSuccess }
}

export interface OfflineApi {
  regions: Region[]
  downloaded: Set<string>
  progress: DownloadProgress | null
  storage: StorageInfo | null
  busy: boolean
  download: (region: Region) => Promise<void>
  remove: (region: Region) => Promise<void>
  cancel: () => void
  refresh: () => Promise<void>
}

export function useOfflineRegions(): OfflineApi {
  const [downloaded, setDownloaded] = useState<Set<string>>(new Set())
  const [progress, setProgress] = useState<DownloadProgress | null>(null)
  const [storage, setStorage] = useState<StorageInfo | null>(null)
  const [busy, setBusy] = useState(false)
  const downloaderRef = useRef<RegionDownloader | null>(null)

  const refresh = useCallback(async () => {
    setDownloaded(await downloadedRegions(REGIONS))
    setStorage(await storageInfo())
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const download = useCallback(
    async (region: Region) => {
      setBusy(true)
      const downloader = new RegionDownloader()
      downloaderRef.current = downloader
      try {
        await downloader.download(region, setProgress)
      } finally {
        downloaderRef.current = null
        setBusy(false)
        await refresh()
      }
    },
    [refresh],
  )

  const remove = useCallback(
    async (region: Region) => {
      setBusy(true)
      try {
        await deleteRegion(region)
      } finally {
        setBusy(false)
        setProgress(null)
        await refresh()
      }
    },
    [refresh],
  )

  const cancel = useCallback(() => downloaderRef.current?.cancel(), [])

  return { regions: REGIONS, downloaded, progress, storage, busy, download, remove, cancel, refresh }
}
