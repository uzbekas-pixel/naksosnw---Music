import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon } from '@/components/icons'
import { useExitPresence } from '@/hooks/useExitPresence'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useT } from '@/lib/i18n'

/** Full-size, keyboard/touch-dismissable image viewer used by chat image messages. */
export function ImageLightbox({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  const t = useT()
  const [failed, setFailed] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const { closing, requestClose } = useExitPresence(onClose)
  useDialogFocus(true, dialogRef)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose])

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={alt}
      data-closing={closing ? 'true' : undefined}
      className="overlay-fade fixed inset-0 z-[130] flex items-center justify-center bg-black/85 p-3 backdrop-blur-sm sm:p-6"
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose()
      }}
    >
      <button
        ref={closeRef}
        type="button"
        onClick={requestClose}
        disabled={closing}
        aria-label={t('chat.closeImage')}
        title={t('chat.closeImage')}
        className="absolute right-3 top-[calc(env(safe-area-inset-top)+0.75rem)] z-10 grid h-10 w-10 place-items-center rounded-full border border-white/15 bg-black/60 text-white transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
      >
        <CloseIcon size={18} />
      </button>
      {failed ? (
        <div className="flex max-w-sm flex-col items-center gap-2 rounded-2xl border border-white/15 bg-black/60 px-5 py-6 text-center text-sm text-white/85">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-white/10 text-white/80" aria-hidden="true">
            !
          </span>
          <p className="break-words">{t('chat.imageLoadFailed')}</p>
        </div>
      ) : (
        <img
          src={src}
          alt={alt}
          decoding="async"
          onError={() => setFailed(true)}
          className="max-h-[calc(100dvh-2rem)] max-w-full rounded-xl object-contain shadow-2xl sm:max-h-[calc(100dvh-3rem)]"
        />
      )}
    </div>,
    document.body,
  )
}
