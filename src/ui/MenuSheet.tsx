import { useTranslation } from 'react-i18next'
import { useAppStore } from '@/store'
import { getEffectiveSources } from '@/providers'
import { setLanguage, type Language } from '@/i18n'

/**
 * One labelled menu instead of a column of mystery icons.
 *
 * The app had eight unlabelled floating buttons — a driver had to learn what
 * "⬇" and "⭐" meant by pressing them. Only the two controls actually needed
 * while moving stay on the map; everything else lives here with a name and a
 * sentence saying what it does.
 */

export interface MenuSheetProps {
  onClose: () => void
  onCarMode: () => void
  onOffline: () => void
  onSaved: () => void
  onSources: () => void
  onHelp: () => void
}

export function MenuSheet({
  onClose,
  onCarMode,
  onOffline,
  onSaved,
  onSources,
  onHelp,
}: MenuSheetProps) {
  const { t, i18n } = useTranslation()
  const themeMode = useAppStore((s) => s.themeMode)
  const pitch = useAppStore((s) => s.pitch)
  const variant = useAppStore((s) => s.variant)
  // Subscribing to the revision is what re-renders these rows when a source or
  // key changes; the number itself is never read.
  useAppStore((s) => s.sourcesRevision)
  const sources = getEffectiveSources()
  const vi = i18n.language.startsWith('vi')

  return (
    <div
      data-testid="menu-sheet"
      className="pointer-events-auto max-h-[75vh] w-full max-w-md overflow-y-auto rounded-2xl bg-surface p-4 shadow-xl ring-1 ring-black/10"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-semibold text-ink">{t('menu.title')}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('place.close')}
          className="rounded-full p-2 text-ink-muted hover:bg-black/5"
        >
          ✕
        </button>
      </div>

      <ul className="mt-3 space-y-1">
        <MenuRow
          icon="🚗"
          title={t('car.enter')}
          description={t('menu.carModeHint')}
          onClick={onCarMode}
          testId="menu-car-mode"
        />
        <MenuRow
          icon="⬇"
          title={t('offline.open')}
          description={t('menu.offlineHint')}
          onClick={onOffline}
          testId="menu-offline"
        />
        <MenuRow
          icon="⭐"
          title={t('social.open')}
          description={t('menu.savedHint')}
          onClick={onSaved}
          testId="menu-saved"
        />
      </ul>

      <h3 className="mt-4 text-sm font-medium text-ink-muted">{t('menu.display')}</h3>
      <ul className="mt-1 space-y-1">
        {/* Each of these shows its current value, so the state is readable
            without having to press it and watch what changes. */}
        <MenuRow
          icon={themeMode === 'night' ? '🌙' : themeMode === 'day' ? '☀️' : '🌗'}
          title={t('theme.toggle')}
          description={t(`theme.mode.${themeMode}`)}
          onClick={() => {
            const next = themeMode === 'auto' ? 'day' : themeMode === 'day' ? 'night' : 'auto'
            useAppStore.getState().setThemeMode(next)
          }}
          testId="menu-theme"
        />
        <MenuRow
          icon="🏙️"
          title={t('map.tilt')}
          description={pitch === 0 ? t('menu.tiltOff') : t('menu.tiltOn', { degrees: pitch })}
          onClick={() => {
            const next = pitch === 0 ? 45 : pitch === 45 ? 65 : 0
            useAppStore.getState().setPitch(next)
          }}
          testId="menu-tilt"
        />
        {/* Imagery is one press away rather than buried in Data sources: looking
            at a photograph of a roof is the fastest way to find a specific
            house, which is exactly what people open the map to do. */}
        <MenuRow
          icon={variant === 'roadmap' ? '🗺️' : '🛰️'}
          title={t('sources.variant')}
          description={
            sources.tiles === 'google'
              ? t(`sources.variantName.${variant}`)
              : t('sources.variantNeedsGoogle')
          }
          onClick={() => {
            if (sources.tiles !== 'google') {
              onSources()
              return
            }
            // Road → hybrid → satellite. Hybrid comes first because imagery
            // without street labels is disorienting when you are driving.
            const next =
              variant === 'roadmap' ? 'hybrid' : variant === 'hybrid' ? 'satellite' : 'roadmap'
            useAppStore.getState().setVariant(next)
          }}
          testId="menu-variant"
        />
        <MenuRow
          icon="🌐"
          title={t('lang.label')}
          description={vi ? 'Tiếng Việt' : 'English'}
          onClick={() => setLanguage((vi ? 'en' : 'vi') as Language)}
          testId="menu-language"
        />
      </ul>

      <h3 className="mt-4 text-sm font-medium text-ink-muted">{t('menu.about')}</h3>
      <ul className="mt-1 space-y-1">
        <MenuRow
          icon="🧭"
          title={t('sources.title')}
          description={t('menu.sourcesHint', {
            map: t(`sources.name.${sources.tiles}`),
            search: t(`sources.name.${sources.search}`),
          })}
          onClick={onSources}
          testId="menu-sources"
        />
        <MenuRow
          icon="❓"
          title={t('menu.help')}
          description={t('menu.helpHint')}
          onClick={onHelp}
          testId="menu-help"
        />
      </ul>
    </div>
  )
}

function MenuRow({
  icon,
  title,
  description,
  onClick,
  testId,
}: {
  icon: string
  title: string
  description: string
  onClick: () => void
  testId?: string
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        data-testid={testId}
        // 56px rows: comfortably tappable without aiming.
        className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-black/5"
      >
        <span className="text-2xl" aria-hidden="true">
          {icon}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium text-ink">{title}</span>
          <span className="block text-sm text-ink-muted">{description}</span>
        </span>
      </button>
    </li>
  )
}
