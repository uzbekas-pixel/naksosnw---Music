import { useEffect, useRef, useState } from 'react'
import { PlusIcon } from '@/components/icons-extra'
import { GooeyButton } from '@/components/ui/GooeyButton'
import { ImportLinkForm } from '@/components/import/ImportLinkForm'
import { useT } from '@/lib/i18n'
import { FILE_ACCEPT, pickAudioFiles } from '@/services/audioMeta'
import { useLocalTracks } from '@/store/localTracks'

/**
 * The single "+" affordance in the main Home / Albums views: a frosted floating button that opens a
 * mini menu with the two ways to grow the library — importing from a link, or uploading audio files
 * from this device. It replaces the old upload-only FAB so adding music happens in one place.
 */
export function AddMenu() {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [linkOpen, setLinkOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const supported = useLocalTracks((s) => s.supported)
  const busy = useLocalTracks((s) => s.importing !== null)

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
    'flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-fg transition-colors hover:bg-raised-2'

  return (
    <div ref={root} className="relative">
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

      {/* Link import form, anchored above the button so it never leaves the viewport. */}
      {linkOpen && (
        <div className="absolute bottom-full right-0 z-20 mb-2 w-[min(88vw,22rem)]">
          <ImportLinkForm onClose={() => setLinkOpen(false)} />
        </div>
      )}

      {open && (
        <div
          role="menu"
          className="hairline absolute bottom-full right-0 z-20 mb-2 min-w-52 overflow-hidden rounded-sm bg-raised py-1 shadow-float"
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

      <GooeyButton>
        <button
          type="button"
          aria-label={t('action.addTracks')}
          title={t('action.addTracks')}
          aria-haspopup="menu"
          aria-expanded={open || linkOpen}
          onClick={() => {
            setLinkOpen(false)
            setOpen((v) => !v)
          }}
          className="grid h-14 w-14 place-items-center rounded-full border border-accent/40 bg-raised/60 text-accent shadow-[0_8px_28px_rgba(0,0,0,0.5),0_0_22px_-4px_var(--color-accent)] backdrop-blur-md transition duration-200 ease-out hover:scale-105 hover:border-accent hover:bg-raised/80 active:scale-95"
        >
          <PlusIcon size={22} />
        </button>
      </GooeyButton>
    </div>
  )
}
