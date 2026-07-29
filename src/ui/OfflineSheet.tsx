import { useTranslation } from 'react-i18next'
import { useOfflineRegions } from '@/offline/useOffline'
import { countTiles, estimateBytes, formatBytes } from '@/offline/regions'

/**
 * Offline map manager.
 *
 * Storage state is shown rather than hidden: how much has been used, how much
 * the browser will allow, and — importantly — whether storage is *persisted*.
 * If it isn't, the OS may delete a downloaded map without warning, and a driver
 * about to rely on it offline deserves to know that before they set off.
 */
export function OfflineSheet({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const offline = useOfflineRegions()
  const vi = i18n.language.startsWith('vi')

  return (
    <div
      data-testid="offline-sheet"
      className="pointer-events-auto max-h-[75vh] w-full max-w-md overflow-y-auto rounded-2xl bg-surface p-4 shadow-xl ring-1 ring-black/10"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-ink">{t('offline.title')}</h2>
          <p className="text-sm text-ink-muted">{t('offline.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('place.close')}
          className="rounded-full p-2 text-ink-muted hover:bg-black/5"
        >
          ✕
        </button>
      </div>

      {offline.storage && (
        <div className="mt-3 rounded-xl bg-black/5 px-3 py-2 text-sm">
          <div className="text-ink">
            {t('offline.storageUsed', {
              used: formatBytes(offline.storage.usageBytes),
              quota: formatBytes(offline.storage.quotaBytes),
            })}
          </div>
          {!offline.storage.persisted && (
            <div className="mt-1 text-xs text-danger">{t('offline.notPersisted')}</div>
          )}
        </div>
      )}

      {offline.progress && !offline.progress.done && (
        <div className="mt-3" data-testid="download-progress">
          <div className="flex items-center justify-between text-sm text-ink">
            <span>
              {offline.progress.completed} / {offline.progress.total}
            </span>
            <button type="button" onClick={offline.cancel} className="text-danger">
              {t('offline.cancel')}
            </button>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-black/10">
            <div
              className="h-full bg-accent transition-[width]"
              style={{
                width: `${Math.round((offline.progress.completed / Math.max(1, offline.progress.total)) * 100)}%`,
              }}
            />
          </div>
        </div>
      )}

      <ul className="mt-3 space-y-2">
        {offline.regions.map((region) => {
          const have = offline.downloaded.has(region.id)
          return (
            <li
              key={region.id}
              className="flex items-center justify-between gap-3 rounded-xl px-3 py-3 ring-1 ring-black/10"
            >
              <div className="min-w-0">
                <div className="truncate font-medium text-ink">
                  {vi ? region.nameVi : region.nameEn}
                </div>
                <div className="text-xs text-ink-muted">
                  {t('offline.tileEstimate', {
                    tiles: countTiles(region).toLocaleString(vi ? 'vi-VN' : 'en-US'),
                    size: formatBytes(estimateBytes(region)),
                  })}
                </div>
              </div>

              {have ? (
                <button
                  type="button"
                  onClick={() => void offline.remove(region)}
                  disabled={offline.busy}
                  data-testid={`remove-${region.id}`}
                  className="h-11 shrink-0 rounded-xl px-4 text-sm font-medium text-danger ring-1 ring-danger/40 disabled:opacity-40"
                >
                  {t('offline.remove')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void offline.download(region)}
                  disabled={offline.busy}
                  data-testid={`download-${region.id}`}
                  className="h-11 shrink-0 rounded-xl bg-accent px-4 text-sm font-medium text-white disabled:opacity-40"
                >
                  {t('offline.download')}
                </button>
              )}
            </li>
          )
        })}
      </ul>

      <p className="mt-4 text-xs text-ink-muted">{t('offline.routingCaveat')}</p>
      <p className="mt-2 text-xs text-ink-muted">{t('offline.policyNote')}</p>
    </div>
  )
}
