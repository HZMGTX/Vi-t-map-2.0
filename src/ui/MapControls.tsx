import { useTranslation } from 'react-i18next'
import { useAppStore } from '@/store'
import { getCurrentPosition } from '@/platform/geolocation'
import { setLanguage, type Language } from '@/i18n'

/** Floating controls: recentre, theme, language. */
export function MapControls() {
  const { t, i18n } = useTranslation()
  const following = useAppStore((s) => s.following)
  const locating = useAppStore((s) => s.locating)
  const themeMode = useAppStore((s) => s.themeMode)
  const theme = useAppStore((s) => s.theme)
  const pitch = useAppStore((s) => s.pitch)

  async function recentre() {
    const store = useAppStore.getState()
    store.setLocationError(null)

    // If we already have a fix, re-following is instant — no need to re-prompt.
    if (store.fix) {
      store.setFollowing(true)
      return
    }

    store.setLocating(true)
    try {
      const fix = await getCurrentPosition()
      store.setFix(fix)
      store.setFollowing(true)
    } catch (err) {
      const kind = (err as Error).message
      const key =
        kind === 'permission-denied'
          ? 'map.permissionDenied'
          : kind === 'timeout'
            ? 'map.timeout'
            : 'map.positionUnavailable'
      store.setLocationError(t(key))
    } finally {
      store.setLocating(false)
    }
  }

  function cycleTheme() {
    const store = useAppStore.getState()
    // auto → day → night → auto: an explicit choice always wins until the user
    // hands control back.
    const next = themeMode === 'auto' ? 'day' : themeMode === 'day' ? 'night' : 'auto'
    store.setThemeMode(next)
  }

  function toggleLanguage() {
    setLanguage((i18n.language.startsWith('vi') ? 'en' : 'vi') as Language)
  }

  return (
    <div className="pointer-events-auto flex flex-col gap-2">
      <ControlButton
        onClick={() => void recentre()}
        label={locating ? t('map.locating') : t('map.locate')}
        active={following}
        testId="locate-button"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
          <circle cx="12" cy="12" r="7" stroke="currentColor" strokeWidth="2" />
          <circle cx="12" cy="12" r="2.5" fill="currentColor" />
          <path d="M12 1v3M12 20v3M1 12h3M20 12h3" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </ControlButton>

      <ControlButton onClick={cycleTheme} label={t('theme.toggle')} testId="theme-button">
        {theme === 'night' ? (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
            <path
              d="M21 13.2A9 9 0 1 1 10.8 3a7 7 0 0 0 10.2 10.2Z"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
            />
          </svg>
        ) : (
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
            <circle cx="12" cy="12" r="4.5" stroke="currentColor" strokeWidth="2" />
            <path
              d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        )}
        <span className="absolute -bottom-1 text-[9px] font-semibold uppercase tracking-wide">
          {themeMode === 'auto' ? 'AUTO' : ''}
        </span>
      </ControlButton>

      <ControlButton
        onClick={() => {
          // Off → moderate lean → steep street-level view → off.
          const next = pitch === 0 ? 45 : pitch === 45 ? 65 : 0
          useAppStore.getState().setPitch(next)
        }}
        label={t('map.tilt')}
        active={pitch > 0}
        testId="tilt-button"
      >
        <span className="text-sm font-bold">3D</span>
      </ControlButton>

      <ControlButton onClick={toggleLanguage} label={t('lang.label')} testId="lang-button">
        <span className="text-sm font-semibold">{i18n.language.startsWith('vi') ? 'VI' : 'EN'}</span>
      </ControlButton>
    </div>
  )
}

function ControlButton({
  onClick,
  label,
  children,
  active,
  testId,
}: {
  onClick: () => void
  label: string
  children: React.ReactNode
  active?: boolean
  testId?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      data-testid={testId}
      className={[
        // 48px minimum: this has to be usable on a resistive head-unit screen
        // in a moving vehicle, not just on a phone.
        'relative flex h-12 w-12 items-center justify-center rounded-xl shadow-lg ring-1 ring-black/5 transition-colors',
        active ? 'bg-accent text-white' : 'bg-surface text-ink hover:bg-black/5',
      ].join(' ')}
    >
      {children}
    </button>
  )
}
