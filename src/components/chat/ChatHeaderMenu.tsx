import { useEffect, useRef, useState } from 'react'
import { ChevronUpIcon, NoteIcon, TrashIcon } from '@/components/icons'
import { HeadphonesIcon, MoreVerticalIcon, PaletteIcon, ResetIcon } from '@/components/icons-extra'
import { useT } from '@/lib/i18n'

interface ChatHeaderMenuProps {
  shareTrackDisabled: boolean
  stageOpen: boolean
  scrollFirstDisabled: boolean
  clearDisabled: boolean
  onShareTrack: () => void
  onToggleStage: () => void
  onScrollToFirst: () => void
  onChangeWallpaper: () => void
  onClearHistory: () => void
  onDeleteChat: () => void
}

/**
 * Compact header actions menu (vertical three dots). Search stays visible in the header; music
 * sharing, the shared session, navigation and chat management live here. Escape and outside clicks
 * close it, and Arrow keys move focus between the menu items.
 */
export function ChatHeaderMenu({
  shareTrackDisabled,
  stageOpen,
  scrollFirstDisabled,
  clearDisabled,
  onShareTrack,
  onToggleStage,
  onScrollToFirst,
  onChangeWallpaper,
  onClearHistory,
  onDeleteChat,
}: ChatHeaderMenuProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && rootRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKey)
    const first = menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')
    first?.focus()
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const moveFocus = (direction: 1 | -1) => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [],
    )
    if (items.length === 0) return
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement)
    const nextIndex = currentIndex < 0 ? 0 : (currentIndex + direction + items.length) % items.length
    items[nextIndex]?.focus()
  }

  const run = (action: () => void) => {
    setOpen(false)
    action()
  }

  const itemClass =
    'flex min-h-10 w-full min-w-0 items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-fg transition-colors hover:bg-fg/[0.07] disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/80'

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-label={t('chat.chatMenu')}
        title={t('chat.chatMenu')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="chat-header-menu"
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
          open ? 'bg-accent/15 text-accent' : 'text-dim hover:bg-fg/[0.07] hover:text-fg'
        }`}
      >
        <MoreVerticalIcon size={17} />
      </button>

      {open && (
        <div
          ref={menuRef}
          id="chat-header-menu"
          role="menu"
          aria-label={t('chat.chatMenu')}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault()
              moveFocus(1)
            } else if (event.key === 'ArrowUp') {
              event.preventDefault()
              moveFocus(-1)
            }
          }}
          className="absolute right-0 top-full z-40 mt-2 w-[min(17rem,calc(100vw-1.5rem))] min-w-0 animate-fade rounded-2xl border border-line bg-raised/95 p-1.5 text-sm shadow-[0_18px_50px_rgba(0,0,0,0.55)] backdrop-blur-xl"
        >
          <button
            type="button"
            role="menuitem"
            disabled={shareTrackDisabled}
            onClick={() => run(onShareTrack)}
            className={itemClass}
          >
            <NoteIcon size={15} className="shrink-0 text-accent" />
            <span className="min-w-0 truncate">{t('chat.shareTrack')}</span>
          </button>
          <button type="button" role="menuitem" onClick={() => run(onToggleStage)} className={itemClass}>
            <HeadphonesIcon size={15} className="shrink-0 text-accent" />
            <span className="min-w-0 truncate">
              {stageOpen ? t('chat.stageClose') : t('chat.listenTogether')}
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={scrollFirstDisabled}
            onClick={() => run(onScrollToFirst)}
            className={itemClass}
          >
            <ChevronUpIcon size={15} className="shrink-0 text-accent" />
            <span className="min-w-0 truncate">{t('chat.scrollToFirst')}</span>
          </button>
          <button type="button" role="menuitem" onClick={() => run(onChangeWallpaper)} className={itemClass}>
            <PaletteIcon size={15} className="shrink-0 text-accent" />
            <span className="min-w-0 truncate">{t('chat.changeWallpaper')}</span>
          </button>

          <div className="my-1 h-px bg-line" role="separator" />

          <button
            type="button"
            role="menuitem"
            disabled={clearDisabled}
            onClick={() => run(onClearHistory)}
            className={itemClass}
          >
            <ResetIcon size={15} className="shrink-0 text-dim" />
            <span className="min-w-0 truncate">{t('chat.clearHistory')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => run(onDeleteChat)}
            className={`${itemClass} text-red-300 hover:bg-red-500/10 focus-visible:ring-red-400/70`}
          >
            <TrashIcon size={15} className="shrink-0" />
            <span className="min-w-0 truncate">{t('chat.deleteChat')}</span>
          </button>
        </div>
      )}
    </div>
  )
}
