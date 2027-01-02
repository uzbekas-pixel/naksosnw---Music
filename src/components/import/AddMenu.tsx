import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { PlusIcon } from '@/components/icons-extra'
import { ImportLinkForm } from '@/components/import/ImportLinkForm'
import { useT } from '@/lib/i18n'
import { FILE_ACCEPT, pickAudioFiles } from '@/services/audioMeta'
import { useLocalTracks } from '@/store/localTracks'

/**
 * The single "+" add-music affordance. It lives inside the Search screen (next to the discovery
 * tabs) and opens a small menu with the two ways to grow the library: import from a link, or
 * upload audio files from this device.
 */
export function AddMenu() {
  const t = useT()
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const [highlight, setHighlight] = useState(() => Boolean((location.state as { highlightImport?: boolean } | null)?.highlightImport))
  const root = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const supported = useLocalTracks((s) => s.supported)
  const busy = useLocalTracks((s) => s.importing !== null)

  // The Imported empty state routes here with a one-shot flag so the + button stands out briefly.
  useEffect(() => {
    if (!highlight) return
    const timer = window.setTimeout(() => setHighlight(false), 6000)
    return () => window.clearTimeout(timer)
  }, [highlight])

  // Dismiss the menu (and the link form) on an outside click or Escape, the way a native popover does.
  useEffect(() => {
    if (!open && !linkOpen) return
    const onPointerDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) {
        setOpen(false)
        setLinkOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        setLinkOpen(false)
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, linkOpen])

  /**
   * Prefer the File System Access API (no Android "Voice Recorder" intent chooser). Anything else —
   * unsupported browser, cancellation — drops back to the hidden `<input type="file">`.
   */
  const upload = async () => {
    setOpen(false)
    const files = await pickAudioFiles()
    if (files && files.length > 0) {
      void useLocalTracks.getState().importFiles(files)
      return
    }
    inputRef.current?.click()
  }

  const itemClass =
    'flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-fg transition-colors hover:bg-raised-2 focus-visible:outline-none focus-visible:bg-raised-2'

  return (
    <div ref={root} data-onboard="add-tracks" className="relative shrink-0">
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={FILE_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []) // copy before resetting the input
          e.target.value = ''
          if (files.length > 0) void useLocalTracks.getState().importFiles(files)
        }}
      />

      {/* Link import form, anchored below the button inside the sheet. */}
      {linkOpen && (
        <div className="absolute right-0 top-full z-30 mt-2 w-[min(84vw,22rem)]">
          <ImportLinkForm onClose={() => setLinkOpen(false)} />
        </div>
      )}

      {open && (
        <div
          role="menu"
          className="hairline absolute right-0 top-full z-30 mt-2 min-w-52 overflow-hidden rounded-lg bg-raised py-1 shadow-float"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false)
              setLinkOpen(true)
            }}
            className={itemClass}
          >
            {t('import.link')}
          </button>
          {supported && (
            <button
              type="button"
              role="menuitem"
              disabled={busy}
              onClick={() => {
                void upload()
              }}
              className={`${itemClass} disabled:opacity-40`}
            >
              {t('import.upload')}
            </button>
          )}
        </div>
      )}

      <button
        type="button"
        aria-label={t('action.addTracks')}
        title={t('action.addTracks')}
        aria-haspopup="menu"
        aria-expanded={open || linkOpen}
        data-highlight={highlight || undefined}
        onClick={() => {
          setLinkOpen(false)
          setOpen((v) => !v)
        }}
        className={`relative grid h-9 w-9 touch-manipulation select-none place-items-center rounded-full border bg-raised/70 transition-colors duration-150 hover:bg-raised-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none ${
          highlight
            ? 'border-accent text-accent ring-2 ring-accent/60'
            : open || linkOpen
              ? 'border-accent/60 text-accent'
              : 'border-line text-dim hover:border-accent/45 hover:text-accent'
        }`}
      >
        {highlight && <span aria-hidden="true" className="add-menu-pulse pointer-events-none absolute inset-0 rounded-full border-2 border-accent" />}
        <PlusIcon size={17} />
      </button>
    </div>
  )
}
