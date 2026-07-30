import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getProviders } from '@/providers'
import type { LngLat, StreetViewPano } from '@/providers/types'

/**
 * A photograph of the place you tapped.
 *
 * Height, storey count and footprint area describe a building; a photograph
 * identifies it. This is the panel that answers "is that the right house?".
 *
 * Availability is checked before anything is rendered, because Vietnamese
 * coverage is genuinely patchy — good along city roads, thin in alleys and
 * rural areas. A missing panorama collapses the panel entirely rather than
 * leaving a broken image, so the card looks deliberate either way.
 *
 * The still image is loaded first and the draggable panorama only on request.
 * The still is one cheap request; the interactive embed loads Google's whole
 * viewer, which is not something to spend on a card the user may just be
 * glancing at.
 */
export function StreetViewPanel({ target, label }: { target: LngLat; label?: string }) {
  const { t } = useTranslation()
  const [pano, setPano] = useState<StreetViewPano | null>(null)
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'none' | 'error'>('idle')
  const [interactive, setInteractive] = useState(false)

  const provider = getProviders().streetView

  useEffect(() => {
    if (!provider) {
      setState('none')
      return
    }

    let cancelled = false
    const controller = new AbortController()

    setState('loading')
    setPano(null)
    setInteractive(false)

    provider
      .lookup(target, undefined, controller.signal)
      .then((found) => {
        if (cancelled) return
        setPano(found)
        setState(found ? 'ready' : 'none')
      })
      .catch(() => {
        if (!cancelled) setState('error')
      })

    return () => {
      cancelled = true
      controller.abort()
    }
    // Depend on the coordinates rather than the object: a re-render that
    // recreates an identical LngLat must not re-trigger a lookup.
  }, [provider, target.lng, target.lat])

  if (!provider) return null

  if (state === 'loading') {
    return (
      <div
        data-testid="street-view-loading"
        className="mt-3 h-40 w-full animate-pulse rounded-xl bg-black/10"
      />
    )
  }

  if (state === 'none' || state === 'error' || !pano) {
    // Say nothing on error, but do say when there is simply no imagery — that is
    // useful information about the place, not a malfunction.
    return state === 'none' ? (
      <p data-testid="street-view-none" className="mt-3 text-xs text-ink-muted">
        {t('streetView.none')}
      </p>
    ) : null
  }

  return (
    <figure data-testid="street-view" className="mt-3">
      {interactive ? (
        <iframe
          title={t('streetView.title')}
          data-testid="street-view-interactive"
          src={provider.embedUrl(pano, target)}
          className="h-56 w-full rounded-xl border-0"
          loading="lazy"
          allowFullScreen
        />
      ) : (
        <button
          type="button"
          onClick={() => setInteractive(true)}
          data-testid="street-view-expand"
          className="group relative block w-full overflow-hidden rounded-xl"
          aria-label={t('streetView.explore')}
        >
          <img
            src={provider.imageUrl(pano, target, { width: 640, height: 320 })}
            alt={label ? t('streetView.altNamed', { name: label }) : t('streetView.alt')}
            className="h-40 w-full object-cover"
            loading="lazy"
            // A panorama can disappear between the metadata check and the image
            // request; collapse rather than showing a broken-image glyph.
            onError={() => setState('none')}
          />
          <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-3 pb-2 pt-6 text-left text-xs font-medium text-white">
            {t('streetView.explore')}
          </span>
        </button>
      )}

      <figcaption className="mt-1 flex items-center justify-between gap-2 text-[10px] text-ink-muted">
        <span>
          {pano.date ? t('streetView.captured', { date: pano.date }) : t('streetView.title')}
        </span>
        <span>{pano.copyright ?? '© Google'}</span>
      </figcaption>
    </figure>
  )
}
