import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BackIcon, CheckIcon, DotsIcon, DownloadIcon, LinkIcon, ListPlusIcon, MoreVerticalIcon, PencilIcon, PlusIcon, ShareIcon, TrashIcon } from '@/components/icons-extra'
import { NextIcon, NoteIcon, SearchIcon } from '@/components/icons'
import { TrackEditDialog } from '@/components/admin/TrackEditDialog'
import { PlaylistNameForm } from '@/components/playlists/PlaylistNameForm'
import { ShareSheet } from '@/components/share/ShareSheet'
import { TrackNoteSheet } from '@/components/tracklist/TrackNoteSheet'
import { useIsAdmin } from '@/hooks/useIsAdmin'
import { useT } from '@/lib/i18n'
import { presentTrackIds } from '@/lib/playlists'
import {
  cacheTrack,
  isTrackCached,
  removeCachedTrack,
  subscribeOfflineCache,
} from '@/services/offlineCache'
import { chainFrom, removeChain, setChain } from '@/services/trackChains'
import {
  clearTrimOverride,
  getTrimOverride,
  setTrimOverride,
  subscribeTrimSilence,
} from '@/services/trimSilence'
import { useHistory } from '@/store/history'
import { useLibrary } from '@/store/library'
import { livePlaybackTime, usePlayer } from '@/store/player'
import { useUserPlaylists } from '@/store/userPlaylists'
import type { Track } from '@/data/types'
import { useOnlineTracks } from '@/store/onlineTracks'
import { useStats } from '@/store/stats'

type View = 'main' | 'add' | 'new' | 'chain' | 'trim'

/** Re-render the menu when one of the small feature modules emits a change. */
function useMenuTick(subscribe: (listener: () => void) => () => void): number {
  const [tick, setTick] = useState(0)
  useEffect(() => subscribe(() => setTick((value) => value + 1)), [subscribe])
  return tick
}

const MENU_WIDTH = 272
const ITEM =
  'flex w-full min-w-0 items-center gap-3 px-4 py-2.5 text-left text-sm text-fg transition-colors hover:bg-fg/[0.06] active:bg-fg/[0.08] focus-visible:bg-fg/[0.07] focus-visible:outline-none md:py-2'
const DESTRUCTIVE_ITEM =
  'flex w-full min-w-0 items-center gap-3 px-4 py-2.5 text-left text-sm text-red-400 transition-colors hover:bg-red-500/10 active:bg-red-500/[0.14] focus-visible:bg-red-500/10 focus-visible:outline-none md:py-2'

/** Thin grouped divider between action families, inset from the panel edges. */
function MenuDivider() {
  return <div role="separator" className="mx-3 my-1 h-px bg-line/60" />
}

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
  const [adminEditing, setAdminEditing] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [noteOpen, setNoteOpen] = useState(false)
  const [chainQuery, setChainQuery] = useState('')
  const [chainError, setChainError] = useState(false)
  const [cacheBusy, setCacheBusy] = useState(false)
  useMenuTick(subscribeOfflineCache)
  useMenuTick(subscribeTrimSilence)
  const cached = isTrackCached(track)
  const outgoingChain = chainFrom(track)
  const trimOverride = getTrimOverride(track)
  const libraryTracks = useLibrary((s) => s.tracks)
  const queue = usePlayer((s) => s.queue)
  const historyEntries = useHistory((s) => s.entries)
  const isAdmin = useIsAdmin()
  const [desktop, setDesktop] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const playlists = useUserPlaylists((s) => s.playlists)
  const tracksById = useLibrary((s) => s.tracksById)
  // Only a track that is actually saved in the library can be removed from it; a plain search
  // result row carries `online: true` too, so check the saved list instead of the flag alone.
  const savedOnline = useOnlineTracks((s) => s.tracks.some((t) => t.id === track.id))
  const plays = useStats((s) => s.tracks[track.id]?.plays ?? 0)

  const close = useCallback(() => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [])

  const openMenu = () => {
    setDesktop(window.matchMedia('(min-width: 768px)').matches)
    setPos(null)
    setView('main')
    setChainQuery('')
    setChainError(false)
    setOpen(true)
  }

  // Candidate tracks for the chain picker: library + active queue + session history, deduped.
  const chainCandidates = (() => {
    const map = new Map<string, Track>()
    const add = (item: Track | undefined) => {
      if (!item || item.id === track.id || map.has(item.id)) return
      map.set(item.id, item)
    }
    libraryTracks.forEach(add)
    queue.forEach(add)
    for (let i = historyEntries.length - 1; i >= 0; i--) add(historyEntries[i].track)
    const q = chainQuery.trim().toLowerCase()
    const list = [...map.values()]
    if (!q) return list.slice(0, 60)
    return list
      .filter((item) => `${item.title} ${item.artist}`.toLowerCase().includes(q))
      .slice(0, 60)
  })()

  const toggleCache = () => {
    if (cacheBusy) return
    setCacheBusy(true)
    const run = cached ? removeCachedTrack(track) : cacheTrack(track, true).then(() => undefined)
    void run.finally(() => setCacheBusy(false))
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
        // Always visible so the per-track actions are discoverable.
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
              className="pb-safe absolute inset-x-0 bottom-0 max-h-[78dvh] animate-sheet overflow-y-auto overscroll-contain rounded-t-2xl border-t border-line/80 bg-raised/95 shadow-[0_-20px_60px_-24px_rgba(0,0,0,0.85)] backdrop-blur-xl motion-reduce:animate-none md:inset-x-auto md:bottom-auto md:animate-none md:rounded-2xl md:border md:border-line/80 md:pb-0 md:shadow-[0_24px_70px_-20px_rgba(0,0,0,0.9)]"
            >
              <span
                aria-hidden="true"
                className="mx-auto mb-1 mt-2 block h-1 w-10 rounded-full bg-fg/15 md:hidden"
              />
              {view === 'main' && (
                <>
                  <div className="border-b border-line/60 px-4 pb-3 pt-2 md:hidden">
                    <p className="truncate text-sm font-medium text-fg">{track.title}</p>
                    <p className="mt-0.5 truncate text-xs text-dim">{track.artist}</p>
                    {plays > 0 && (
                      <p className="tnum mt-1.5 font-mono text-[10px] uppercase tracking-[0.12em] text-dim/80">
                        {t('stats.playCount', { n: plays })}
                      </p>
                    )}
                  </div>
                  {plays > 0 && (
                    <p className="tnum hidden border-b border-line/60 px-4 py-2 font-mono text-[11px] uppercase tracking-[0.12em] text-dim md:block">
                      {t('stats.playCount', { n: plays })}
                    </p>
                  )}
                  <div className="py-1">
                    <button role="menuitem" type="button" className={ITEM} onClick={() => setView('add')}>
                      <ListPlusIcon size={16} className="shrink-0 text-dim" />
                      <span className="min-w-0 flex-1 truncate">{t('menu.addToPlaylist')}</span>
                    </button>
                    <button
                      role="menuitem"
                      type="button"
                      className={ITEM}
                      onClick={() => {
                        usePlayer.getState().playNext(track)
                        close()
                      }}
                    >
                      <NextIcon size={16} className="shrink-0 text-dim" />
                      <span className="min-w-0 flex-1 truncate">{t('menu.playNext')}</span>
                    </button>
                    <button
                      role="menuitem"
                      type="button"
                      className={ITEM}
                      onClick={() => {
                        usePlayer.getState().addToQueue(track)
                        close()
                      }}
                    >
                      <PlusIcon size={16} className="shrink-0 text-dim" />
                      <span className="min-w-0 flex-1 truncate">{t('menu.addToQueue')}</span>
                    </button>
                  </div>
                  <MenuDivider />
                  <div className="py-1">
                    {isAdmin && (
                      <button
                        role="menuitem"
                        type="button"
                        className={ITEM}
                        onClick={() => {
                          // Admin-only: the shared metadata editor works by track id even when the
                          // track is not saved in this library (a catalog / search result row).
                          setOpen(false)
                          setAdminEditing(true)
                        }}
                      >
                        <PencilIcon size={16} className="shrink-0 text-dim" />
                        <span className="min-w-0 flex-1 truncate">{t('menu.editInfo')}</span>
                      </button>
                    )}
                    <button
                      role="menuitem"
                      type="button"
                      className={ITEM}
                      onClick={() => {
                        setOpen(false)
                        setNoteOpen(true)
                      }}
                    >
                      <NoteIcon size={16} className="shrink-0 text-dim" />
                      <span className="min-w-0 flex-1 truncate">{t('note.add')}</span>
                    </button>
                    <button
                      role="menuitem"
                      type="button"
                      className={ITEM}
                      onClick={() => toggleCache()}
                    >
                      <DownloadIcon size={16} className={cached ? 'shrink-0 text-accent' : 'shrink-0 text-dim'} />
                      <span className="min-w-0 flex-1 truncate">
                        {cacheBusy ? t('offline.working') : cached ? t('offline.remove') : t('offline.download')}
                      </span>
                      {cached && (
                        <span className="shrink-0 rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[10px] font-medium leading-none text-accent">
                          {t('offline.cached')}
                        </span>
                      )}
                    </button>
                    <button
                      role="menuitem"
                      type="button"
                      className={ITEM}
                      onClick={() => {
                        setChainError(false)
                        setView('chain')
                      }}
                    >
                      <LinkIcon size={16} className={outgoingChain ? 'shrink-0 text-accent' : 'shrink-0 text-dim'} />
                      <span className="min-w-0 flex-1 truncate">{t('chain.link')}</span>
                      {outgoingChain && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />}
                    </button>
                    <button
                      role="menuitem"
                      type="button"
                      className={ITEM}
                      onClick={() => setView('trim')}
                    >
                      <span aria-hidden="true" className="grid h-4 w-4 shrink-0 place-items-center text-dim">
                        ✂
                      </span>
                      <span className="min-w-0 flex-1 truncate">{t('trim.menu')}</span>
                      {trimOverride && (trimOverride.startSec || trimOverride.endSec || trimOverride.skipSilence) && (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                      )}
                    </button>
                  </div>
                  <MenuDivider />
                  <div className="py-1">
                    <button
                      role="menuitem"
                      type="button"
                      className={ITEM}
                      onClick={() => {
                        setOpen(false)
                        setSharing(true)
                      }}
                    >
                      <ShareIcon size={16} className="shrink-0 text-dim" />
                      <span className="min-w-0 flex-1 truncate">{t('menu.share')}</span>
                    </button>
                  </div>
                  {((track.online && savedOnline) || playlistId) && <MenuDivider />}
                  <div className="py-1 pb-2 md:pb-1">
                    {track.online && savedOnline && (
                      <button
                        role="menuitem"
                        type="button"
                        className={DESTRUCTIVE_ITEM}
                        onClick={() => {
                          close()
                          useOnlineTracks.getState().remove(track.id)
                        }}
                      >
                        <TrashIcon size={16} className="shrink-0 text-red-400" />
                        <span className="min-w-0 flex-1 truncate">{t('menu.removeOnline')}</span>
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
                        <TrashIcon size={16} className="shrink-0 text-red-400" />
                        <span className="min-w-0 flex-1 truncate">{t('menu.removeFromPlaylist')}</span>
                      </button>
                    )}
                  </div>
                </>
              )}

              {view === 'add' && (
                <>
                  <div className="flex items-center gap-1 border-b border-line/60 bg-fg/[0.02] px-2 py-1.5">
                    <button
                      type="button"
                      aria-label={t('action.back')}
                      onClick={() => setView('main')}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.06] hover:text-fg"
                    >
                      <BackIcon size={16} />
                    </button>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{t('menu.addToPlaylist')}</span>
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
                              <span className="tnum font-mono text-xs text-dim">{presentTrackIds(p.trackIds, tracksById).length}</span>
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
                <div className="p-4">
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

              {view === 'chain' && (
                <>
                  <div className="flex items-center gap-1 border-b border-line/60 bg-fg/[0.02] px-2 py-1.5">
                    <button
                      type="button"
                      aria-label={t('action.back')}
                      onClick={() => setView('main')}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.06] hover:text-fg"
                    >
                      <BackIcon size={16} />
                    </button>
                    <span className="min-w-0 flex-1 truncate text-sm text-fg">{t('chain.title')}</span>
                  </div>
                  {outgoingChain && (
                    <button
                      role="menuitem"
                      type="button"
                      className={DESTRUCTIVE_ITEM}
                      onClick={() => {
                        removeChain(track)
                        close()
                      }}
                    >
                      <TrashIcon size={16} className="text-red-400" />
                      {t('chain.unlink')}
                    </button>
                  )}
                  <div className="border-b border-line p-2">
                    <label className="flex items-center gap-2 rounded-lg border border-line bg-base/40 px-2.5 py-1.5">
                      <SearchIcon size={15} className="shrink-0 text-dim" />
                      <input
                        type="search"
                        value={chainQuery}
                        onChange={(event) => setChainQuery(event.target.value)}
                        placeholder={t('chain.search')}
                        aria-label={t('chain.search')}
                        className="min-w-0 flex-1 bg-transparent text-sm text-fg placeholder:text-dim focus:outline-none"
                      />
                    </label>
                    {chainError && <p className="mt-2 px-1 text-xs text-accent">{t('chain.loop')}</p>}
                  </div>
                  {chainCandidates.length === 0 ? (
                    <p className="px-4 py-3 text-sm text-dim">{t('chain.empty')}</p>
                  ) : (
                    <ul>
                      {chainCandidates.map((candidate) => (
                        <li key={candidate.id}>
                          <button
                            role="menuitem"
                            type="button"
                            className={ITEM}
                            onClick={() => {
                              if (setChain(track, candidate)) close()
                              else setChainError(true)
                            }}
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-sm text-fg">{candidate.title}</span>
                              <span className="block truncate text-xs text-dim">{candidate.artist}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}

              {view === 'trim' && (
                <div>
                  <div className="flex items-center gap-1 border-b border-line/60 bg-fg/[0.02] px-2 py-1.5">
                    <button
                      type="button"
                      aria-label={t('action.back')}
                      onClick={() => setView('main')}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.06] hover:text-fg"
                    >
                      <BackIcon size={16} />
                    </button>
                    <span className="min-w-0 flex-1 truncate text-sm text-fg">{t('trim.title')}</span>
                  </div>
                  <div className="space-y-3 p-3">
                    <label className="block space-y-1">
                      <span className="text-xs text-dim">{t('trim.start')}</span>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          step={0.5}
                          value={trimOverride?.startSec ?? ''}
                          placeholder="0"
                          onChange={(event) => {
                            const value = Number(event.target.value)
                            setTrimOverride(track, { startSec: Number.isFinite(value) && value > 0 ? value : undefined })
                          }}
                          className="w-24 min-w-0 rounded-lg border border-line bg-base/40 px-2.5 py-1.5 text-sm text-fg focus:border-accent/60 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const now = usePlayer.getState().current?.id === track.id ? livePlaybackTime() : 0
                            setTrimOverride(track, { startSec: now > 0 ? now : undefined })
                          }}
                          className="min-w-0 flex-1 truncate rounded-lg border border-line px-2.5 py-1.5 text-xs text-dim hover:text-fg"
                        >
                          {t('trim.useCurrent')}
                        </button>
                      </div>
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs text-dim">{t('trim.end')}</span>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          step={0.5}
                          value={trimOverride?.endSec ?? ''}
                          placeholder={track.duration ? String(track.duration) : ''}
                          onChange={(event) => {
                            const value = Number(event.target.value)
                            setTrimOverride(track, { endSec: Number.isFinite(value) && value > 0 ? value : undefined })
                          }}
                          className="w-24 min-w-0 rounded-lg border border-line bg-base/40 px-2.5 py-1.5 text-sm text-fg focus:border-accent/60 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const now = usePlayer.getState().current?.id === track.id ? livePlaybackTime() : 0
                            setTrimOverride(track, { endSec: now > 0 ? now : undefined })
                          }}
                          className="min-w-0 flex-1 truncate rounded-lg border border-line px-2.5 py-1.5 text-xs text-dim hover:text-fg"
                        >
                          {t('trim.useCurrent')}
                        </button>
                      </div>
                    </label>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={Boolean(trimOverride?.skipSilence)}
                      onClick={() => setTrimOverride(track, { skipSilence: !trimOverride?.skipSilence })}
                      className="flex w-full items-center justify-between gap-3 rounded-lg border border-line px-3 py-2 text-left text-xs text-fg"
                    >
                      {t('trim.skipSilence')}
                      <span
                        aria-hidden="true"
                        className={`h-4 w-4 shrink-0 rounded-full border ${
                          trimOverride?.skipSilence ? 'border-accent bg-accent' : 'border-line'
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => clearTrimOverride(track)}
                      disabled={!trimOverride}
                      className="w-full rounded-lg border border-line px-3 py-2 text-xs text-dim transition-colors hover:border-accent/50 hover:text-fg disabled:opacity-40"
                    >
                      {t('trim.reset')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>,
          document.body,
        )}

      {isAdmin && adminEditing && <TrackEditDialog track={track} onClose={() => setAdminEditing(false)} />}
      {sharing && <ShareSheet track={track} onClose={() => setSharing(false)} />}
      {noteOpen && <TrackNoteSheet track={track} onClose={() => setNoteOpen(false)} />}
    </>
  )
}