import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { IncidentKind } from '@/social/types'
import { useAppStore } from '@/store'

/**
 * One-tap incident reporting.
 *
 * This is not a nice-to-have. OpenStreetMap holds roughly 46 speed cameras for
 * the whole of Vietnam against the ~3,000 a commercial database carries, and no
 * open dataset closes that gap — community contribution is the only path to
 * real coverage, which is exactly how VietMap Live's own database was built.
 *
 * The whole flow is two taps and every target is at least 56px, because the
 * realistic moment for using it is at a red light, not parked.
 */

const REPORTABLE: IncidentKind[] = [
  'camera',
  'police',
  'jam',
  'accident',
  'flood',
  'hazard',
  'roadwork',
  'closure',
]

const ICONS: Record<IncidentKind, string> = {
  camera: '📷',
  police: '👮',
  jam: '🚗',
  accident: '💥',
  flood: '🌊',
  hazard: '⚠️',
  roadwork: '🚧',
  closure: '⛔',
}

export function ReportButton({
  onReport,
}: {
  onReport: (kind: IncidentKind, position: { lng: number; lat: number }, bearing: number | null) => Promise<unknown>
}) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const fix = useAppStore((s) => s.fix)

  if (!fix) return null

  async function report(kind: IncidentKind) {
    if (!fix) return
    // Recorded facing the way the vehicle was pointing, so it only warns
    // drivers travelling the same direction.
    await onReport(kind, fix.position, fix.heading)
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
        {t('social.reported')}
      </div>
    )
  }

  return (
    <div className="pointer-events-auto flex flex-col items-end gap-2">
      {open && (
        <div
          data-testid="report-menu"
          className="grid max-h-[60vh] grid-cols-2 gap-1 overflow-y-auto rounded-2xl bg-surface p-2 shadow-xl ring-1 ring-black/10"
        >
          {REPORTABLE.map((kind) => (
            <button
              key={kind}
              type="button"
              onClick={() => void report(kind)}
              data-testid={`report-${kind}`}
              className="flex h-14 items-center gap-2 rounded-xl px-3 text-left text-sm font-medium text-ink hover:bg-black/5"
            >
              <span className="text-xl" aria-hidden="true">
                {ICONS[kind]}
              </span>
              {t(`social.kind.${kind}`)}
            </button>
          ))}
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={t('social.report')}
        data-testid="report-button"
        className="flex h-14 w-14 items-center justify-center rounded-full bg-danger text-2xl text-white shadow-xl"
      >
        {open ? '✕' : '＋'}
      </button>
    </div>
  )
}
