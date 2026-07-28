import { useEffect, useRef, useState } from 'react'

/**
 * Keeps the screen awake while navigating.
 *
 * Two details matter. The lock is silently released whenever the page is
 * hidden, so it must be re-acquired on `visibilitychange` — without that, the
 * screen starts sleeping again after the first notification pulls focus away.
 * And old Android WebViews, which is exactly what cheap car head units run,
 * often lack the Wake Lock API entirely; the muted looping video is the
 * long-standing fallback that still works there.
 */
export function useWakeLock(enabled: boolean): { active: boolean; supported: boolean } {
  const sentinelRef = useRef<WakeLockSentinel | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [active, setActive] = useState(false)

  const supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator

  useEffect(() => {
    if (!enabled) {
      void release()
      return
    }

    let cancelled = false

    async function acquire() {
      if (supported) {
        try {
          const sentinel = await navigator.wakeLock.request('screen')
          if (cancelled) {
            void sentinel.release()
            return
          }
          sentinelRef.current = sentinel
          setActive(true)
          sentinel.addEventListener('release', () => setActive(false))
          return
        } catch {
          // Denied, or the document wasn't visible. Fall through to the video.
        }
      }
      startVideoFallback()
    }

    function startVideoFallback() {
      if (videoRef.current) return
      const video = document.createElement('video')
      video.setAttribute('playsinline', '')
      video.muted = true
      video.loop = true
      // A minimal silent MP4. Playing muted video keeps the display on where
      // the Wake Lock API is unavailable.
      video.src =
        'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAAIZnJlZQAAAr1tZGF0AAACrgYF//+q3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE1NSAtIEguMjY0L01QRUctNCBBVkMgY29kZWM='
      video.style.position = 'fixed'
      video.style.width = '1px'
      video.style.height = '1px'
      video.style.opacity = '0'
      video.style.pointerEvents = 'none'
      document.body.appendChild(video)
      void video.play().catch(() => undefined)
      videoRef.current = video
      setActive(true)
    }

    async function release() {
      if (sentinelRef.current) {
        try {
          await sentinelRef.current.release()
        } catch {
          // Already released.
        }
        sentinelRef.current = null
      }
      if (videoRef.current) {
        videoRef.current.pause()
        videoRef.current.remove()
        videoRef.current = null
      }
      setActive(false)
    }

    // Re-acquire when the page becomes visible again: the browser drops the
    // lock on hide and does not restore it.
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && enabled && !sentinelRef.current) {
        void acquire()
      }
    }

    void acquire()
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisibility)
      void release()
    }
  }, [enabled, supported])

  return { active, supported }
}
