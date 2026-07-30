import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DEFAULT_SELECTION,
  getKey,
  getSelection,
  isKeyFromEnv,
  isSourceAvailable,
  setKey,
  setSelection,
  type KeyName,
  type SourceName,
} from '@/providers'
import { googleTileProvider } from '@/providers/google/tiles'
import type { MapVariant } from '@/providers/types'
import { useAppStore } from '@/store'

/**
 * Where the app's data comes from.
 *
 * Kept as one screen because the choices interact: picking Google for the map
 * and Vietmap for addresses only makes sense if you can see both decisions at
 * once, and a source is useless without its key. Every option states what it is
 * good at rather than just naming a company, since "Google or Vietmap" is not a
 * question most drivers have an informed opinion about.
 */

const MAP_SOURCES: SourceName[] = ['google', 'vietmap', 'open']
const VARIANTS: MapVariant[] = ['roadmap', 'satellite', 'hybrid', 'terrain']

export function SourcesSheet({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  // Subscribing to the revision is what re-renders this sheet after a change;
  // the number itself is never read.
  useAppStore((s) => s.sourcesRevision)
  const selection = getSelection()
  const variant = useAppStore((s) => s.variant)

  const variantSupported = (v: MapVariant) =>
    selection.tiles === 'google' && (googleTileProvider.variants?.includes(v) ?? false)

  return (
    <div
      data-testid="sources-sheet"
      className="pointer-events-auto max-h-[80vh] w-full max-w-md overflow-y-auto rounded-2xl bg-surface p-4 shadow-xl ring-1 ring-black/10"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-semibold text-ink">{t('sources.title')}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('place.close')}
          className="rounded-full p-2 text-ink-muted hover:bg-black/5"
        >
          ✕
        </button>
      </div>
      <p className="mt-1 text-sm text-ink-muted">{t('sources.intro')}</p>

      <Section title={t('sources.map')}>
        <Choices
          options={MAP_SOURCES.map((s) => ({
            value: s,
            label: t(`sources.name.${s}`),
            hint: t(`sources.mapHint.${s}`),
            disabled: !isSourceAvailable(s),
          }))}
          value={selection.tiles}
          onChange={(v) => setSelection({ tiles: v as SourceName })}
          testId="sources-map"
        />
      </Section>

      {/* Satellite is the reason to pick Google at all for looking at houses, so
          the choice sits directly under the map source rather than in Display. */}
      <Section title={t('sources.variant')}>
        <Choices
          options={VARIANTS.map((v) => ({
            value: v,
            label: t(`sources.variantName.${v}`),
            hint: t(`sources.variantHint.${v}`),
            disabled: !variantSupported(v) && v !== 'roadmap',
          }))}
          value={variant}
          onChange={(v) => useAppStore.getState().setVariant(v as MapVariant)}
          testId="sources-variant"
        />
        {selection.tiles !== 'google' && (
          <p className="px-1 pt-1 text-xs text-ink-muted">{t('sources.variantNeedsGoogle')}</p>
        )}
      </Section>

      <Section title={t('sources.search')}>
        <Choices
          options={MAP_SOURCES.map((s) => ({
            value: s,
            label: t(`sources.name.${s}`),
            hint: t(`sources.searchHint.${s}`),
            disabled: !isSourceAvailable(s),
          }))}
          value={selection.search}
          onChange={(v) => setSelection({ search: v as SourceName })}
          testId="sources-search"
        />
      </Section>

      <Section title={t('sources.routing')}>
        <Choices
          options={MAP_SOURCES.map((s) => ({
            value: s,
            label: t(`sources.name.${s}`),
            hint: t(`sources.routingHint.${s}`),
            disabled: !isSourceAvailable(s),
          }))}
          value={selection.routing}
          onChange={(v) => setSelection({ routing: v as SourceName })}
          testId="sources-routing"
        />
      </Section>

      <Section title={t('sources.streetView')}>
        <Choices
          options={[
            {
              value: 'google',
              label: t('sources.name.google'),
              hint: t('sources.streetViewOn'),
              disabled: !isSourceAvailable('google'),
            },
            {
              value: 'none',
              label: t('sources.off'),
              hint: t('sources.streetViewOff'),
            },
          ]}
          value={selection.streetView}
          onChange={(v) => setSelection({ streetView: v as 'google' | 'none' })}
          testId="sources-streetview"
        />
      </Section>

      <Section title={t('sources.keys')}>
        <p className="px-1 pb-2 text-xs text-ink-muted">{t('sources.keysNote')}</p>
        <KeyField name="google" label={t('sources.googleKey')} help={t('sources.googleKeyHelp')} />
        <KeyField
          name="vietmap"
          label={t('sources.vietmapKey')}
          help={t('sources.vietmapKeyHelp')}
        />
      </Section>

      <button
        type="button"
        onClick={() => {
          setSelection(DEFAULT_SELECTION)
          useAppStore.getState().setVariant(DEFAULT_SELECTION.variant)
        }}
        data-testid="sources-reset"
        className="mt-4 h-11 w-full rounded-xl bg-black/5 text-sm font-medium text-ink"
      >
        {t('sources.reset')}
      </button>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-4">
      <h3 className="px-1 text-sm font-medium text-ink-muted">{title}</h3>
      <div className="mt-1 space-y-1">{children}</div>
    </section>
  )
}

interface ChoiceOption {
  value: string
  label: string
  hint: string
  disabled?: boolean
}

function Choices({
  options,
  value,
  onChange,
  testId,
}: {
  options: ChoiceOption[]
  value: string
  onChange: (value: string) => void
  testId?: string
}) {
  const { t } = useTranslation()
  return (
    <ul data-testid={testId} className="space-y-1">
      {options.map((o) => {
        const selected = o.value === value
        return (
          <li key={o.value}>
            <button
              type="button"
              disabled={o.disabled}
              onClick={() => onChange(o.value)}
              data-testid={`${testId}-${o.value}`}
              aria-pressed={selected}
              className={[
                'flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors',
                selected ? 'bg-accent/10 ring-1 ring-accent' : 'hover:bg-black/5',
                o.disabled ? 'cursor-not-allowed opacity-40' : '',
              ].join(' ')}
            >
              <span
                aria-hidden="true"
                className={[
                  'h-4 w-4 shrink-0 rounded-full border-2',
                  selected ? 'border-accent bg-accent' : 'border-black/25',
                ].join(' ')}
              />
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-ink">{o.label}</span>
                <span className="block text-sm text-ink-muted">
                  {/* A source with no key is offered but explained, rather than
                      hidden — otherwise the option looks broken or missing. */}
                  {o.disabled ? t('sources.needsKey') : o.hint}
                </span>
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function KeyField({ name, label, help }: { name: KeyName; label: string; help: string }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(() => getKey(name) ?? '')
  const [revealed, setRevealed] = useState(false)
  const [saved, setSaved] = useState(false)
  const fromEnv = isKeyFromEnv(name)

  return (
    <div className="rounded-xl px-1 py-2">
      <label className="block text-sm font-medium text-ink" htmlFor={`key-${name}`}>
        {label}
      </label>
      <p className="pb-1 text-xs text-ink-muted">{help}</p>

      <div className="flex gap-2">
        <input
          id={`key-${name}`}
          data-testid={`key-input-${name}`}
          type={revealed ? 'text' : 'password'}
          value={draft}
          spellCheck={false}
          autoComplete="off"
          placeholder={fromEnv ? t('sources.keyFromEnv') : t('sources.keyPlaceholder')}
          onChange={(e) => {
            setDraft(e.target.value)
            setSaved(false)
          }}
          className="h-11 min-w-0 flex-1 rounded-xl bg-black/5 px-3 text-sm text-ink"
        />
        <button
          type="button"
          onClick={() => setRevealed((r) => !r)}
          aria-label={t(revealed ? 'sources.hideKey' : 'sources.showKey')}
          className="h-11 w-11 shrink-0 rounded-xl bg-black/5 text-ink"
        >
          {revealed ? '🙈' : '👁'}
        </button>
      </div>

      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          data-testid={`key-save-${name}`}
          onClick={() => {
            setKey(name, draft)
            setSaved(true)
          }}
          className="h-10 flex-1 rounded-xl bg-accent text-sm font-medium text-white"
        >
          {t('sources.saveKey')}
        </button>
        <button
          type="button"
          data-testid={`key-clear-${name}`}
          onClick={() => {
            setDraft('')
            setKey(name, null)
            setSaved(false)
          }}
          className="h-10 rounded-xl bg-black/5 px-4 text-sm text-ink"
        >
          {t('sources.clearKey')}
        </button>
      </div>

      {saved && <p className="pt-1 text-xs text-accent">{t('sources.keySaved')}</p>}
    </div>
  )
}
