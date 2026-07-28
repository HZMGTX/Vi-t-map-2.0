import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Alert, AlertKind } from '@/alerts/types'
import { useAppStore } from '@/store'

/**
 * One-tap camera and hazard reporting.
 *
 * This is not a nice-to-have. OpenStreetMap holds roughly 46 speed cameras for
 * the whole of Vietnam against the ~3,000 a commercial database carries, and no
 * open dataset closes that gap — community contribution is the only path to
 * real coverage, which is exactly how VietMap Live's own database was built.
 *
 * Reports are stored locally and marked with `source: 'community'` and a low
 * starting confidence, so they are drawn faintly and not spoken until they have
 * been corroborated. The shared backend arrives with the social milestone.
 */

const REPORTABLE: AlertKind[] = [
  'speed_camera',
  'red_light_camera',
  'mobile_check',
  'accident_blackspot',
]

const ICONS: Record<string, string> = {
  speed_camera: '📷',
  red_light_camera: '🚦',
  mobile_check: '👮',
  accident_blackspot: '⚠️',
}

export function ReportButton({ onReport }: { onReport: (alert: Alert) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const fix = useAppStore((s) => s.fix)

  if (!fix) return null

  function report(kind: AlertKind) {
    if (!fix) return

    onReport({
      id: `community:${kind}:${Date.now()}`,
      kind,
      position: fix.position,
      // Recorded facing the way the vehicle was pointing, so it will only warn
      // drivers travelling the same direction.
      bearing: fix.heading,
      speedLimitKph: null,
      name: null,
      source: 'community',
      // Deliberately low: a single unconfirmed report is drawn but not spoken.
      confidence: 0.3,
      updatedAt: Date.now(),
    })

    setOpen(false)
    setConfirmed(true)
    setTimeout(() => setConfirmed(false), 2500)
  }

  if (confirmed) {
    return (
      <div
        data-testid="report-confirmation"
        className="pointer-events-auto rounded-xl bg-accent px-4 py-3 text-sm font-medium text-white shadow-lg"
      >
        {t('alerts.reported')}
      </div>
    )
  }

  return (
    <div className="pointer-events-auto flex flex-col items-end gap-2">
      {open && (
        <div
          data-testid="report-menu"
          className="flex flex-col gap-1 rounded-2xl bg-surface p-2 shadow-xl ring-1 ring-black/10"
        >
          {REPORTABLE.map((kind) => (
            <button
              key={kind}
              type="button"
              onClick={() => report(kind)}
              data-testid={`report-${kind}`}
              className="flex h-12 items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-ink hover:bg-black/5"
            >
              <span className="text-xl" aria-hidden="true">
                {ICONS[kind]}
              </span>
              {t(`alerts.${kind}`)}
            </button>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={t('alerts.report')}
        data-testid="report-button"
        // 56px: this gets pressed while driving, on a resistive head-unit screen.
        className="flex h-14 w-14 items-center justify-center rounded-full bg-danger text-2xl text-white shadow-xl"
      >
        {open ? '✕' : '＋'}
      </button>
    </div>
  )
}
