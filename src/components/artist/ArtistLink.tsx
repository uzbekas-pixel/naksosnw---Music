import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { UserIcon } from '@/components/icons-extra'
import { useArtistImage } from '@/hooks/useArtistImage'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'
import { artistHref, parseArtists } from '@/lib/artists'
import { useT } from '@/lib/i18n'
import { useUi } from '@/store/ui'

const PANEL_WIDTH = 240
const ITEM =
  'flex w-full items-center gap-3 px-4 py-3 text-left text-sm text-fg transition-colors hover:bg-raised-2 focus-visible:bg-raised-2 md:py-2'

/** Picker row thumbnail: manual photo first, then the automatic portrait, then the artist's initial. */
function ArtistThumb({ name }: { name: string }) {
  const { src: photo, onError } = useArtistImage(name)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  if (photo && failedSrc !== photo) {
    return (
      <img
        src={imageSrc(photo)}
        alt=""
        draggable={false}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={(event) => {
          if (isProxyFailure(event.currentTarget, photo)) {
            setFailedSrc(photo)
            onError()
          }
        }}
        onError={() => {
          setFailedSrc(photo)
          onError()
        }}
        className="h-9 w-9 shrink-0 rounded-full border border-line bg-raised-2 object-cover object-[center_20%]"
      />
    )
  }

  const initial = name.trim().charAt(0).toLocaleUpperCase()
  return (
    <span
      aria-hidden="true"
      className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-line bg-raised-2 text-sm font-semibold text-dim"
    >
      {initial || <UserIcon size={16} />}
    </span>
  )
}

interface Props {
  /** Raw artist credit from the track, e.g. "Каспийский Груз feat. Гио Пика". */
  artist: string
  className?: string
}

/**
 * Makes an artist credit interactive. A single artist navigates straight to their profile; a
 * featured credit opens a small picker so the user can choose which artist to open. Lives inside the
 * now-playing sheet, so opening a profile also dismisses it to reveal the page underneath.
 */
export function ArtistLink({ artist, className = '' }: Props) {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const [desktop, setDesktop] = useState(false)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const names = parseArtists(artist)

  // Record the view the profile was opened from, so its back button can return there exactly rather
  // than depending on the history stack (which is empty when the app was opened straight on a profile).
  const go = useCallback(
    (name: string) => {
      setOpen(false)
      useUi.getState().closeNowPlaying()
      navigate(artistHref(name), { state: { from: location.pathname } })
    },
    [navigate, location.pathname],
  )

  const close = useCallback(() => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [])

  const activate = () => {
    if (names.length === 0) return
    if (names.length === 1) {
      go(names[0])
      return
    }
    setDesktop(window.matchMedia('(min-width: 768px)').matches)
    setPos(null)
    setOpen(true)
  }

  // Dismiss on Escape / resize / outside scroll.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    const dismiss = () => setOpen(false)
    const onScroll = (e: Event) => {
      if (panelRef.current?.contains(e.target as Node)) return
      setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', dismiss)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', dismiss)
      document.removeEventListener('scroll', onScroll, true)
    }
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
    const left = Math.min(Math.max(8, r.left), window.innerWidth - PANEL_WIDTH - 8)
    setPos({ top, left })
  }, [open, desktop])

  useEffect(() => {
    if (open && desktop) panelRef.current?.querySelector<HTMLElement>('button[role="menuitem"]')?.focus()
  }, [open, desktop])

  if (names.length === 0) return <span className={className}>{artist}</span>

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={names.length > 1 ? t('artist.choose') : t('artist.open')}
        aria-haspopup={names.length > 1 ? 'menu' : undefined}
        aria-expanded={names.length > 1 ? open : undefined}
        onClick={activate}
        className={`block w-full max-w-full truncate text-left text-dim transition-colors hover:text-fg ${className}`}
      >
        {artist}
      </button>

      {open &&
        names.length > 1 &&
        createPortal(
          // React bubbles portal events through the React tree, so stop clicks reaching the sheet.
          <div className="fixed inset-0 z-[60]" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              tabIndex={-1}
              aria-label={t('action.close')}
              onClick={close}
              className="absolute inset-0 bg-black/50 md:bg-transparent"
            />
            <div
              ref={panelRef}
              role="menu"
              aria-label={t('artist.choose')}
              style={desktop ? { top: pos?.top ?? 0, left: pos?.left ?? 0, width: PANEL_WIDTH, visibility: pos ? 'visible' : 'hidden' } : undefined}
              className="pb-safe absolute inset-x-0 bottom-0 max-h-[75dvh] animate-sheet overflow-y-auto rounded-t-md border-t border-line bg-raised motion-reduce:animate-none md:inset-x-auto md:bottom-auto md:animate-none md:rounded-sm md:border md:pb-0 md:shadow-float"
            >
              <p className="truncate border-b border-line px-4 py-2 text-xs text-dim">{t('artist.choose')}</p>
              {names.map((name) => (
                <button key={name} role="menuitem" type="button" className={ITEM} onClick={() => go(name)}>
                  <ArtistThumb name={name} />
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                </button>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
