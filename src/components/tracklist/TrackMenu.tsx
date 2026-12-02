import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { HeartIcon } from '@/components/icons'
import { BackIcon, CheckIcon, DotsIcon, ListPlusIcon, MoreVerticalIcon, PencilIcon, PlusIcon, TrashIcon } from '@/components/icons-extra'
import { PlaylistNameForm } from '@/components/playlists/PlaylistNameForm'
import { TrackInfoEditor } from '@/components/tracklist/TrackInfoEditor'
import { useT } from '@/lib/i18n'
import { useUserPlaylists } from '@/store/userPlaylists'
import type { Track } from '@/data/types'
import { useLocalTracks } from '@/store/localTracks'
import { useOnlineTracks } from '@/store/onlineTracks'
import { useIsLiked, useLikes } from '@/store/likes'
import { useStats } from '@/store/stats'

type View = 'main' | 'add' | 'new'

const MENU_WIDTH = 248
const ITEM =
  'flex w-full items-center gap-3 px-4 py-3 text-left text-sm text-fg transition-colors hover:bg-raised-2 focus-visible:bg-raised-2 md:py-2'
const DESTRUCTIVE_ITEM =
  'flex w-full items-center gap-3 px-4 py-3 text-left text-sm text-red-400 transition-colors hover:bg-red-500/10 focus-visible:bg-red-500/10 md:py-2'

interface Props {
  track: Track
  /** Set when the list being shown is a user playlist; enables "Remove from playlist". */
  playlistId?: string
  /** Trigger glyph: horizontal ⋯ for list rows, vertical ⋮ for the full-screen player. */
  triggerIcon?: 'horizontal' | 'vertical'
  /** Trigger size; `lg` matches the full-screen player's large controls. */
  triggerSize?: 'md' | 'lg'
}

const TRIGGERS = {
  md: { button: 'h-8 w-8', icon: 18, idle: 'bg-fg/[0.06] text-fg/70' },
  lg: { button: 'h-12 w-12', icon: 20, idle: 'text-dim' },
} as const

export function TrackMenu({ track, playlistId, triggerIcon = 'horizontal', triggerSize = 'md' }: Props) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<View>('main')
  const [editing, setEditing] = useState(false)
  const [desktop, setDesktop] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const playlists = useUserPlaylists((s) => s.playlists)
  const liked = useIsLiked(track.id)
  const toggleLike = useLikes((s) => s.toggle)
  const plays = useStats((s) => s.tracks[track.id]?.plays ?? 0)

  const close = useCallback(() => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [])

  const openMenu = () => {
    setDesktop(window.matchMedia('(min-width: 768px)').matches)
    setPos(null)
    setView('main')
    setOpen(true)
  }

  // Dismiss on Escape only. Scroll and resize listeners are intentionally omitted: a stray scroll
  // (momentum swipe, programmatic scroll, mobile URL-bar resize) would otherwise close the menu the
  // instant it opened. The menu stays until the user picks an option or clicks the backdrop.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  // Desktop: anchor under the trigger, flip upward near the bottom edge.
  useLayoutEffect(() => {
    if (!open || !desktop) return
    const trigger = triggerRef.current
    const panel = panelRef.current
    if (!trigger || !panel) return
    const r = trigger.getBoundingClientRect()
    const h = panel.offsetHeight
    let top = r.bottom + 4
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4)
    const left = Math.min(Math.max(8, r.right - MENU_WIDTH), window.innerWidth - MENU_WIDTH - 8)
    setPos({ top, left })
  }, [open, desktop, view])

  useEffect(() => {
    if (open && view !== 'new') panelRef.current?.querySelector<HTMLElement>('button[role^="menuitem"]')?.focus()
  }, [open, view])

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={t('menu.trackOptions')}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation() // don't trigger the row's play action
          openMenu()
        }}
        // Always visible so the per-track actions (including delete) are discoverable.
        className={`grid ${TRIGGERS[triggerSize].button} shrink-0 place-items-center rounded-sm transition-colors ${
          open
            ? 'bg-fg/[0.12] text-fg'
            : `${TRIGGERS[triggerSize].idle} hover:bg-fg/[0.12] hover:text-fg`
        }`}
      >
        {triggerIcon === 'vertical' ? (
          <MoreVerticalIcon size={TRIGGERS[triggerSize].icon} />
        ) : (
          <DotsIcon size={TRIGGERS[triggerSize].icon} />
        )}
      </button>

      {open &&
        createPortal(
          // React bubbles portal events through the React tree, so stop clicks reaching the row.
          <div className="fixed inset-0 z-[60]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              tabIndex={-1}
              aria-label={t('menu.close')}
              onClick={close}
              className="absolute inset-0 bg-black/50 md:bg-transparent"
            />
            <div
              ref={panelRef}
              role="menu"
              aria-label={t('menu.trackOptions')}
              style={
                desktop
                  ? { top: pos?.top ?? 0, left: pos?.left ?? 0, width: MENU_WIDTH, visibility: pos ? 'visible' : 'hidden' }
                  : undefined
              }
              className="pb-safe absolute inset-x-0 bottom-0 max-h-[75dvh] animate-sheet overflow-y-auto rounded-t-md border-t border-line bg-raised motion-reduce:animate-none md:inset-x-auto md:bottom-auto md:animate-none md:rounded-sm md:border md:pb-0 md:shadow-float"
            >
              {view === 'main' && (
                <>
                  <p className="truncate border-b border-line px-4 py-2 text-xs text-dim md:hidden">{track.title}</p>
                  {plays > 0 && (
                    <p className="tnum border-b border-line px-4 py-1.5 font-mono text-xs text-dim">
                      {t('stats.playCount', { n: plays })}
                    </p>
                  )}
                  <button
                    role="menuitem"
                    type="button"
                    className={ITEM}
                    onClick={() => toggleLike(track.id)}
                  >
                    <HeartIcon size={16} className={liked ? 'text-accent' : 'text-dim'} filled={liked} />
                    {liked ? t('action.unlike') : t('action.like')}
                  </button>
                  <button role="menuitem" type="button" className={ITEM} onClick={() => setView('add')}>
                    <ListPlusIcon size={16} className="text-dim" />
                    {t('menu.addToPlaylist')}
                  </button>
                  <button
                    role="menuitem"
                    type="button"
                    className={ITEM}
                    onClick={() => {
                      setOpen(false)
                      setEditing(true)
                    }}
                  >
                    <PencilIcon size={16} className="text-dim" />
                    {t('menu.editInfo')}
                  </button>
                  {track.local && (
                    <button
                      role="menuitem"
                      type="button"
                      className={DESTRUCTIVE_ITEM}
                      onClick={() => {
                        close()
                        if (window.confirm(t('menu.deleteConfirm', { title: track.title }))) {
                          void useLocalTracks.getState().remove(track.id)
                        }
                      }}
                    >
                      <TrashIcon size={16} className="text-red-400" />
                      {t('menu.deleteLocal')}
                    </button>
                  )}
                  {track.online && (
                    <button
                      role="menuitem"
                      type="button"
                      className={DESTRUCTIVE_ITEM}
                      onClick={() => {
                        close()
                        useOnlineTracks.getState().remove(track.id)
                      }}
                    >
                      <TrashIcon size={16} className="text-red-400" />
                      {t('menu.removeOnline')}
                    </button>
                  )}
                  {playlistId && (
                    <button
                      role="menuitem"
                      type="button"
                      className={DESTRUCTIVE_ITEM}
                      onClick={() => {
                        useUserPlaylists.getState().removeTrack(playlistId, track.id)
                        close()
                      }}
                    >
                      <TrashIcon size={16} className="text-red-400" />
                      {t('menu.removeFromPlaylist')}
                    </button>
                  )}
                </>
              )}

              {view === 'add' && (
                <>
                  <div className="flex items-center gap-1 border-b border-line px-2 py-1">
                    <button
                      type="button"
                      aria-label={t('action.back')}
                      onClick={() => setView('main')}
                      className="grid h-8 w-8 place-items-center text-dim hover:text-fg"
                    >
                      <BackIcon size={16} />
                    </button>
                    <span className="text-sm text-fg">{t('menu.addToPlaylist')}</span>
                  </div>
                  {playlists.length === 0 && <p className="px-4 py-3 text-sm text-dim">{t('menu.noPlaylists')}</p>}
                  <ul>
                    {playlists.map((p) => {
                      const has = p.trackIds.includes(track.id)
                      return (
                        <li key={p.id}>
                          <button
                            role="menuitemcheckbox"
                            aria-checked={has}
                            type="button"
                            className={ITEM}
                            onClick={() => {
                              const store = useUserPlaylists.getState()
                              if (has) store.removeTrack(p.id, track.id)
                              else store.addTrack(p.id, track.id)
                            }}
                          >
                            <span className="min-w-0 flex-1 truncate">{p.name}</span>
                            {has ? (
                              <CheckIcon size={16} className="text-accent" />
                            ) : (
                              <span className="tnum font-mono text-xs text-dim">{p.trackIds.length}</span>
                            )}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                  <button role="menuitem" type="button" className={`${ITEM} border-t border-line`} onClick={() => setView('new')}>
                    <PlusIcon size={16} className="text-dim" />
                    {t('playlist.new')}
                  </button>
                </>
              )}

              {view === 'new' && (
                <div className="p-3">
                  <PlaylistNameForm
                    stacked
                    submitLabel={t('menu.createAndAdd')}
                    onSubmit={(name) => {
                      useUserPlaylists.getState().create(name, [track.id])
                      close()
                    }}
                    onCancel={() => setView('add')}
                  />
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}

      {editing && <TrackInfoEditor track={track} onClose={() => setEditing(false)} />}
    </>
  )
}