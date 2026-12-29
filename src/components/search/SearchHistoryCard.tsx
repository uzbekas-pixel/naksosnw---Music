import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PauseIcon, PlayIcon } from '@/components/icons'
import { DotsIcon, PlusIcon, TrashIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import { formatTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { usePlayer } from '@/store/player'
import { useSearchHistory } from '@/store/searchHistory'
import type { Track } from '@/data/types'

const MENU_WIDTH = 208
const ITEM =
  'flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-fg transition-colors hover:bg-raised-2 focus-visible:bg-raised-2'
const DESTRUCTIVE_ITEM =
  'flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-red-400 transition-colors hover:bg-red-500/10 focus-visible:bg-red-500/10'

/**
 * One History card: cover thumbnail, title + meta row (artist, duration, source badge) and a
 * compact "⋯" menu with Play, Add to queue and Remove from history. Clicking the card plays the
 * track right away.
 */
export function SearchHistoryCard({ track }: { track: Track }) {
  const t = useT()
  const isCurrent = usePlayer((s) => s.current?.id === track.id)
  const isPlaying = usePlayer((s) => isCurrent && s.status === 'playing')
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  const close = useCallback(() => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [])

  const play = useCallback(() => {
    const player = usePlayer.getState()
    if (player.current?.id === track.id) player.togglePlay()
    else player.playQueue([track], 0, { type: 'search', query: `${track.artist} ${track.title}`.trim() })
  }, [track])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  // Anchor the menu to the trigger, flipping above it near the bottom edge and staying on screen.
  useLayoutEffect(() => {
    if (!open) return
    const trigger = triggerRef.current
    const panel = panelRef.current
    if (!trigger || !panel) return
    const r = trigger.getBoundingClientRect()
    const h = panel.offsetHeight
    let top = r.bottom + 4
    if (top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 4)
    const left = Math.min(Math.max(8, r.right - MENU_WIDTH), window.innerWidth - MENU_WIDTH - 8)
    setPos({ top, left })
  }, [open])

  useEffect(() => {
    if (open && pos) panelRef.current?.querySelector<HTMLElement>('button[role="menuitem"]')?.focus()
  }, [open, pos])

  return (
    <li className="relative">
      <div
        className={`flex items-center gap-1.5 rounded-2xl border border-line/70 bg-raised/50 p-1.5 pl-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-md transition-colors duration-150 hover:border-accent/40 motion-reduce:transition-none ${
          isCurrent ? 'border-accent/50 bg-accent/[0.06]' : ''
        }`}
      >
        <button
          type="button"
          onClick={play}
          aria-label={`${isCurrent && isPlaying ? t('action.pause') : t('action.play')} — ${track.title}`}
          className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
        >
          <span className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl">
            <Artwork track={track} className="h-full w-full" />
            <span
              aria-hidden="true"
              className={`absolute inset-0 grid place-items-center rounded-xl bg-black/45 transition-opacity duration-150 motion-reduce:transition-none ${
                isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
              }`}
            >
              {isCurrent && isPlaying ? (
                <PauseIcon size={15} className="text-accent" />
              ) : (
                <PlayIcon size={15} className="text-white" />
              )}
            </span>
          </span>
          <span className="min-w-0 flex-1">
            <span className={`block truncate text-sm font-medium ${isCurrent ? 'text-accent' : 'text-fg'}`}>
              {track.title}
            </span>
            <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-dim">
              <span className="truncate">{track.artist}</span>
              {track.duration ? (
                <span className="tnum shrink-0 font-mono text-[11px] text-dim/70">{formatTime(track.duration)}</span>
              ) : null}
            </span>
          </span>
        </button>

        <button
          ref={triggerRef}
          type="button"
          aria-label={t('menu.trackOptions')}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => {
            setPos(null)
            setOpen((v) => !v)
          }}
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
            open ? 'bg-fg/[0.12] text-fg' : 'text-dim hover:bg-fg/[0.08] hover:text-fg'
          }`}
        >
          <DotsIcon size={18} />
        </button>
      </div>

      {open &&
        createPortal(
          <div className="fixed inset-0 z-[70]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              tabIndex={-1}
              aria-label={t('menu.close')}
              onClick={close}
              className="absolute inset-0 bg-black/40"
            />
            <div
              ref={panelRef}
              role="menu"
              aria-label={t('menu.trackOptions')}
              style={{
                top: pos?.top ?? 0,
                left: pos?.left ?? 0,
                width: MENU_WIDTH,
                visibility: pos ? 'visible' : 'hidden',
              }}
              className="absolute animate-fade overflow-hidden rounded-2xl border border-line/80 bg-raised/95 shadow-[0_24px_70px_-20px_rgba(0,0,0,0.9)] backdrop-blur-xl"
            >
              <button
                role="menuitem"
                type="button"
                className={ITEM}
                onClick={() => {
                  close()
                  play()
                }}
              >
                <PlayIcon size={15} className="text-dim" />
                {t('action.play')}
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
                <PlusIcon size={15} className="text-dim" />
                {t('menu.addToQueue')}
              </button>
              <button
                role="menuitem"
                type="button"
                className={DESTRUCTIVE_ITEM}
                onClick={() => {
                  useSearchHistory.getState().remove(track.id)
                  setOpen(false)
                }}
              >
                <TrashIcon size={15} className="text-red-400" />
                {t('search.history.remove')}
              </button>
            </div>
          </div>,
          document.body,
        )}
    </li>
  )
}
