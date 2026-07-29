import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { getProviders } from '@/providers'
import type { Suggestion } from '@/providers/types'
import { useAppStore } from '@/store'
import { metersToKmString } from '@/lib/geo'

const DEBOUNCE_MS = 250

/**
 * Search with type-ahead.
 *
 * Two details matter for a service that gets hit on every keystroke: requests
 * are debounced, and the previous request is aborted when a newer one starts so
 * a slow response can never overwrite a fresher one.
 */
export function SearchPanel() {
  const { t } = useTranslation()
  const [focused, setFocused] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const query = useAppStore((s) => s.query)
  const suggestions = useAppStore((s) => s.suggestions)
  const searching = useAppStore((s) => s.searching)
  const searchError = useAppStore((s) => s.searchError)
  const setQuery = useAppStore((s) => s.setQuery)

  useEffect(() => {
    const store = useAppStore.getState()

    if (timerRef.current) clearTimeout(timerRef.current)
    abortRef.current?.abort()

    const trimmed = query.trim()
    if (trimmed.length < 2) {
      store.setSuggestions([])
      store.setSearching(false)
      store.setSearchError(false)
      return
    }

    store.setSearching(true)
    store.setSearchError(false)

    timerRef.current = setTimeout(() => {
      const controller = new AbortController()
      abortRef.current = controller

      const near = useAppStore.getState().fix?.position
      getProviders()
        .search.autocomplete(trimmed, near, controller.signal)
        .then((results) => {
          if (controller.signal.aborted) return
          useAppStore.getState().setSuggestions(results)
          useAppStore.getState().setSearching(false)
        })
        .catch((err: unknown) => {
          // An abort is the expected outcome of typing another character.
          if (controller.signal.aborted || (err as Error).name === 'AbortError') return
          useAppStore.getState().setSearchError(true)
          useAppStore.getState().setSearching(false)
        })
    }, DEBOUNCE_MS)

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [query])

  async function choose(suggestion: Suggestion) {
    const store = useAppStore.getState()
    setFocused(false)
    try {
      const place = await getProviders().search.detail(suggestion)
      if (place) store.selectPlace(place)
    } catch {
      store.setSearchError(true)
    }
  }

  const showResults = focused && query.trim().length >= 2

  return (
    <div className="pointer-events-auto w-full max-w-md">
      <div className="flex items-center gap-2 rounded-2xl bg-surface px-4 shadow-lg ring-1 ring-black/5">
        <SearchIcon />
        <input
          // Deliberately not type="search": the browser's built-in clear widget
          // would sit next to our own and give the driver two identical X's.
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setFocused(true)}
          placeholder={t('search.placeholder')}
          aria-label={t('search.placeholder')}
          data-testid="search-input"
          className="h-14 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-ink-muted"
        />
        {query.length > 0 && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label={t('search.clear')}
            className="rounded-full p-2 text-ink-muted hover:bg-black/5"
          >
            ✕
          </button>
        )}
      </div>

      {showResults && (
        <ul
          data-testid="search-results"
          className="mt-2 max-h-[52vh] overflow-y-auto rounded-2xl bg-surface shadow-lg ring-1 ring-black/5"
        >
          {searching && <li className="px-4 py-3 text-sm text-ink-muted">{t('search.searching')}</li>}

          {!searching && searchError && (
            <li className="px-4 py-3 text-sm text-danger">{t('search.errorHint')}</li>
          )}

          {!searching && !searchError && suggestions.length === 0 && (
            <li className="px-4 py-3 text-sm text-ink-muted">{t('search.noResults')}</li>
          )}

          {suggestions.map((s) => (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => void choose(s)}
                className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-black/5"
              >
                <PinIcon />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-ink">{s.label}</span>
                  {s.subLabel && (
                    <span className="block truncate text-sm text-ink-muted">{s.subLabel}</span>
                  )}
                </span>
                {s.distanceMeters !== null && (
                  <span className="shrink-0 text-sm text-ink-muted">
                    {metersToKmString(s.distanceMeters)}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function SearchIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" className="shrink-0 text-ink-muted">
      <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
      <path d="m20 20-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function PinIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" className="mt-0.5 shrink-0 text-accent">
      <path
        d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11Z"
        stroke="currentColor"
        strokeWidth="2"
      />
      <circle cx="12" cy="10" r="2.5" fill="currentColor" />
    </svg>
  )
}
