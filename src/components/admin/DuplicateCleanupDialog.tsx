import { useEffect, useMemo, useRef, useState } from 'react'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { createPortal } from 'react-dom'
import { CloseIcon } from '@/components/icons'
import { useT } from '@/lib/i18n'
import { logActivity } from '@/services/auditLog'
import { findDuplicateGroups, type DuplicateGroup } from '@/services/duplicateTracks'
import { useAuth } from '@/store/auth'
import { useLibrary } from '@/store/library'
import { useLocalTracks } from '@/store/localTracks'
import { useOnlineTracks } from '@/store/onlineTracks'

const PRIMARY_BUTTON =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-accent px-3.5 py-2 text-xs font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-50'
const GHOST_BUTTON =
  'hairline inline-flex items-center justify-center gap-2 rounded-xl bg-raised/40 px-3.5 py-2 text-xs font-medium text-fg transition-colors hover:bg-raised-2 disabled:opacity-50'

/**
 * "Find & Clean Duplicates" preview modal. Builds duplicate groups from the current library by
 * normalized artist + title, shows which track is kept and which are removed, and only deletes
 * after an explicit second confirmation. Each cleanup is written to the admin audit log with the
 * removed track snapshots, so it can be reviewed later. Nothing is deleted automatically.
 */
export function DuplicateCleanupDialog({ onClose }: { onClose: () => void }) {
  const t = useT()
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(true, dialogRef)
  const tracks = useLibrary((s) => s.tracks)
  const localTracks = useLibrary((s) => s.localTracks)
  const onlineTracks = useLibrary((s) => s.onlineTracks)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ groups: number; removed: number } | null>(null)
  const [error, setError] = useState('')

  const groups = useMemo<DuplicateGroup[]>(() => {
    const removable = new Set<string>()
    for (const track of localTracks) removable.add(track.id)
    for (const track of onlineTracks) removable.add(track.id)
    return findDuplicateGroups(tracks, removable)
  }, [tracks, localTracks, onlineTracks])

  const totalRemoved = useMemo(() => groups.reduce((sum, group) => sum + group.remove.length, 0), [groups])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [busy, onClose])

  const runCleanup = async () => {
    if (busy || groups.length === 0) return
    setBusy(true)
    setError('')
    let removedCount = 0
    try {
      const local = useLocalTracks.getState()
      const online = useOnlineTracks.getState()
      const userId = useAuth.getState().userId
      for (const group of groups) {
        const removedSnapshots = group.remove.map((track) => ({ ...track }))
        for (const track of group.remove) {
          if (onlineTracks.some((item) => item.id === track.id)) {
            online.remove(track.id)
          } else {
            await local.remove(track.id)
          }
          removedCount += 1
        }
        // Audit trail: best-effort, never blocks the cleanup.
        if (userId) {
          await logActivity({
            userId,
            action: 'track.cleanup',
            entityType: 'track',
            entityId: group.keep.id,
            previousData: { removedTracks: removedSnapshots, keptTrackId: group.keep.id },
            newData: { keptTrack: group.keep, removedIds: group.remove.map((track) => track.id) },
            actorRole: 'admin',
          })
        }
      }
      setDone({ groups: groups.length, removed: removedCount })
    } catch (err) {
      console.warn('[admin] duplicate cleanup failed', err)
      setError(`${t('admin.dup.failed')} ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('admin.dup.title')}
      className="fixed inset-0 z-[110] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose()
      }}
    >
      <div className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-md border-t border-line bg-base text-fg shadow-float sm:rounded-md sm:border">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold text-fg">{t('admin.dup.title')}</h2>
            <p className="mt-0.5 text-[11px] leading-relaxed text-dim">{t('admin.dup.hint')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={t('admin.dup.close')}
            title={t('admin.dup.close')}
            className="hairline grid h-8 w-8 shrink-0 place-items-center rounded-full bg-raised/40 text-dim transition-colors hover:bg-raised-2 hover:text-fg disabled:opacity-50"
          >
            <CloseIcon size={14} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          {error && (
            <p role="alert" className="mb-3 break-words rounded-md bg-accent/10 px-3 py-2 text-xs text-fg">
              {error}
            </p>
          )}

          {done ? (
            <div className="py-8 text-center">
              <p className="text-sm font-medium text-fg">{t('admin.dup.doneTitle')}</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-dim">
                {t('admin.dup.doneBody', { groups: done.groups, removed: done.removed })}
              </p>
            </div>
          ) : groups.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm font-medium text-fg">{t('admin.dup.emptyTitle')}</p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-dim">{t('admin.dup.emptyBody')}</p>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs text-dim">
                {t('admin.dup.summary', { groups: groups.length, tracks: totalRemoved })}
              </p>
              {groups.map((group) => (
                <section key={group.key} className="hairline rounded-md bg-raised/40 p-3">
                  <h3 className="mb-2 break-words text-xs font-semibold text-fg">
                    {group.displayArtist} — {group.displayTitle}
                  </h3>
                  <ul className="space-y-1">
                    <li className="hairline flex flex-wrap items-start justify-between gap-2 rounded-md bg-accent/10 px-2.5 py-1.5">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs text-fg">{group.keep.title}</span>
                        <span className="block truncate text-[10px] text-dim">{group.keep.artist}</span>
                      </span>
                      <span className="shrink-0 rounded-full bg-accent/20 px-2 py-0.5 text-[10px] font-medium text-accent">
                        {t('admin.dup.keep')}
                      </span>
                    </li>
                    {group.remove.map((track) => (
                      <li
                        key={track.id}
                        className="hairline flex flex-wrap items-start justify-between gap-2 rounded-md bg-base/30 px-2.5 py-1.5"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs text-fg">{track.title}</span>
                          <span className="block truncate text-[10px] text-dim">{track.artist}</span>
                        </span>
                        <span className="shrink-0 rounded-full bg-raised-2 px-2 py-0.5 text-[10px] font-medium text-dim">
                          {t('admin.dup.remove')}
                        </span>
                      </li>
                    ))}
                    {group.locked.map((track) => (
                      <li
                        key={track.id}
                        className="flex flex-wrap items-start justify-between gap-2 rounded-md px-2.5 py-1.5 opacity-70"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs text-fg">{track.title}</span>
                          <span className="block truncate text-[10px] text-dim">{track.artist}</span>
                        </span>
                        <span className="shrink-0 text-[10px] text-dim">{t('admin.dup.locked')}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              <p className="text-[11px] leading-relaxed text-dim">{t('admin.dup.auditNote')}</p>
            </div>
          )}
        </div>

        <div className="shrink-0 border-t border-line px-4 py-3">
          {confirming && !done ? (
            <div className="space-y-2">
              <p className="text-xs leading-relaxed text-fg">
                {t('admin.dup.confirmBody', { n: totalRemoved })}
              </p>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={GHOST_BUTTON}>
                  {t('admin.dup.cancel')}
                </button>
                <button type="button" onClick={() => void runCleanup()} disabled={busy} className={PRIMARY_BUTTON}>
                  {busy ? t('admin.dup.removing') : t('admin.dup.confirm')}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <button type="button" onClick={onClose} disabled={busy} className={GHOST_BUTTON}>
                {done ? t('admin.dup.close') : t('admin.dup.cancel')}
              </button>
              {!done && groups.length > 0 && (
                <button type="button" onClick={() => setConfirming(true)} disabled={busy} className={PRIMARY_BUTTON}>
                  {t('admin.dup.previewConfirm')}
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
