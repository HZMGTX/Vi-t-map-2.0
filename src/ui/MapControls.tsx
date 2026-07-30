import { useTranslation } from 'react-i18next'
import { useAppStore } from '@/store'
import { getCurrentPosition } from '@/platform/geolocation'

/** The one control frequent enough to stay on the map: recentre on me. */
export function MapControls() {
  const { t } = useTranslation()
  const following = useAppStore((s) => s.following)
  const locating = useAppStore((s) => s.locating)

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

      {/* Theme, tilt and language moved into the menu, where they have names and
          show their current setting. Only "find me" is frequent enough to earn
          a permanent spot on the map. */}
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
