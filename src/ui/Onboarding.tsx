import { useTranslation } from 'react-i18next'

/**
 * First-run guide.
 *
 * Shown once, then only on request from the menu. It exists because none of the
 * app's best features are discoverable by looking at a map: nobody guesses that
 * tapping a building reports its height, or that reporting a camera is what
 * makes the warnings work for everyone else.
 *
 * Deliberately short — four points, plain language, and an honest line about
 * camera coverage rather than a marketing claim.
 */

const SEEN_KEY = 'vietmap.onboarded'

export function hasSeenOnboarding(): boolean {
  if (typeof localStorage === 'undefined') return true
  return localStorage.getItem(SEEN_KEY) === '1'
}

export function markOnboardingSeen(): void {
  if (typeof localStorage !== 'undefined') localStorage.setItem(SEEN_KEY, '1')
}

export function Onboarding({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()

  const steps = [
    { icon: '🔍', title: t('onboarding.searchTitle'), body: t('onboarding.searchBody') },
    { icon: '🚗', title: t('onboarding.driveTitle'), body: t('onboarding.driveBody') },
    { icon: '📷', title: t('onboarding.alertTitle'), body: t('onboarding.alertBody') },
    { icon: '⬇', title: t('onboarding.offlineTitle'), body: t('onboarding.offlineBody') },
  ]

  return (
    <div
      data-testid="onboarding"
      className="pointer-events-auto absolute inset-0 z-40 flex items-end justify-center bg-black/40 p-3 sm:items-center"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl bg-surface p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-xl font-bold text-ink">{t('onboarding.title')}</h2>
        <p className="mt-1 text-sm text-ink-muted">{t('onboarding.subtitle')}</p>

        <ul className="mt-4 space-y-3">
          {steps.map((step) => (
            <li key={step.title} className="flex gap-3">
              <span className="text-2xl" aria-hidden="true">
                {step.icon}
              </span>
              <span className="min-w-0">
                <span className="block font-medium text-ink">{step.title}</span>
                <span className="block text-sm text-ink-muted">{step.body}</span>
              </span>
            </li>
          ))}
        </ul>

        <div className="mt-4 rounded-xl bg-black/5 px-3 py-2">
          <p className="text-xs text-ink-muted">{t('onboarding.coverageNote')}</p>
        </div>

        <button
          type="button"
          onClick={onClose}
          data-testid="onboarding-close"
          className="mt-4 h-14 w-full rounded-xl bg-accent text-lg font-semibold text-white"
        >
          {t('onboarding.start')}
        </button>
      </div>
    </div>
  )
}
