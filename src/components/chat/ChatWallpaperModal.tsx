import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon } from '@/components/icons'
import { ImageIcon } from '@/components/icons-extra'
import { useExitPresence } from '@/hooks/useExitPresence'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useT, type TKey } from '@/lib/i18n'
import { blobToDataUrl, resizeCoverImage } from '@/services/audioMeta'
import {
  CHAT_WALLPAPERS,
  MAX_CUSTOM_WALLPAPER_DATA_URL_LENGTH,
  MAX_WALLPAPER_UPLOAD_BYTES,
  chatWallpaperClass,
  chatWallpaperStyle,
  isCustomWallpaperUrl,
  type ChatWallpaper,
} from '@/services/chatWallpaper'

interface ChatWallpaperModalProps {
  value: ChatWallpaper
  /** Applies and persists the wallpaper. Returns false when storage refused the write. */
  onSelect: (wallpaper: ChatWallpaper) => boolean
  onClose: () => void
}

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

/** Compact wallpaper picker: curated presets or a compressed custom image from the device. */
export function ChatWallpaperModal({ value, onSelect, onClose }: ChatWallpaperModalProps) {
  const t = useT()
  const closeRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const aliveRef = useRef(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<TKey | null>(null)
  const customUrl = value.id === 'custom' && isCustomWallpaperUrl(value.customUrl) ? value.customUrl : undefined
  const { closing, requestClose } = useExitPresence(onClose)
  useDialogFocus(true, dialogRef)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose])

  const choosePreset = (preview: ChatWallpaper) => {
    setError(null)
    if (!onSelect(preview)) setError('chat.wallpaperSaveFailed')
  }

  const onPickFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError(null)
    if (!ALLOWED_TYPES.has(file.type)) {
      setError('chat.wallpaperUnsupported')
      return
    }
    if (file.size > MAX_WALLPAPER_UPLOAD_BYTES) {
      setError('chat.wallpaperTooLarge')
      return
    }
    setBusy(true)
    try {
      let dataUrl = ''
      for (const [max, quality] of [
        [1600, 0.82],
        [1200, 0.72],
      ] as const) {
        const resized = await resizeCoverImage(file, max, quality)
        dataUrl = resized ? await blobToDataUrl(resized) : ''
        if (isCustomWallpaperUrl(dataUrl) && dataUrl.length <= MAX_CUSTOM_WALLPAPER_DATA_URL_LENGTH) break
      }
      if (!aliveRef.current) return
      if (!isCustomWallpaperUrl(dataUrl) || dataUrl.length > MAX_CUSTOM_WALLPAPER_DATA_URL_LENGTH) {
        setError('chat.wallpaperImageError')
        return
      }
      if (!onSelect({ id: 'custom', customUrl: dataUrl })) {
        setError('chat.wallpaperSaveFailed')
      }
    } catch {
      if (aliveRef.current) setError('chat.wallpaperImageError')
    } finally {
      if (aliveRef.current) setBusy(false)
    }
  }

  return createPortal(
    <div
      ref={dialogRef}
      className="stage-backdrop fixed inset-0 z-[125] flex items-center justify-center p-3 sm:p-4"
      data-closing={closing ? 'true' : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('chat.wallpaperTitle')}
        className="stage-shell flex max-h-[calc(100dvh-1.5rem)] w-full min-w-0 max-w-md flex-col overflow-hidden rounded-3xl text-fg"
      >
        <div className="flex min-w-0 shrink-0 items-center gap-2.5 border-b border-line/70 px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold tracking-tight text-fg">{t('chat.wallpaperTitle')}</h2>
            <p className="mt-0.5 break-words text-[11px] leading-relaxed text-dim">{t('chat.wallpaperHint')}</p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={requestClose}
            disabled={closing}
            aria-label={t('chat.wallpaperClose')}
            title={t('chat.wallpaperClose')}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-line/70 bg-fg/[0.03] text-dim transition-colors hover:bg-fg/[0.08] hover:text-fg motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            <CloseIcon size={15} />
          </button>
        </div>

        <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-4">
          <div className="grid min-w-0 grid-cols-2 gap-2.5 sm:grid-cols-3">
            {CHAT_WALLPAPERS.map((item) => {
              const active = value.id === item.id
              const preview = { id: item.id }
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => choosePreset(preview)}
                  disabled={busy || closing}
                  aria-pressed={active}
                  className={`group flex min-w-0 flex-col gap-2 rounded-2xl border p-2 text-left transition-transform duration-150 active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
                    active
                      ? 'border-accent/60 bg-accent/10'
                      : 'border-line/70 bg-fg/[0.03] hover:border-line-strong'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`chat-wallpaper chat-wallpaper-preview relative block h-16 w-full overflow-hidden rounded-xl border border-line/60 ${chatWallpaperClass(preview)}`}
                  />
                  <span className="flex min-w-0 items-center justify-between gap-1.5">
                    <span className="min-w-0 truncate text-[11px] font-medium text-fg">{t(item.labelKey)}</span>
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 shrink-0 rounded-full ${active ? 'bg-accent' : 'bg-dim/30'}`}
                    />
                  </span>
                </button>
              )
            })}
          </div>

          <div className="mt-3 min-w-0 rounded-2xl border border-line/70 bg-fg/[0.03] p-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden="true"
                className={`chat-wallpaper chat-wallpaper-preview flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line/60 ${
                  customUrl ? 'chat-wall-custom' : 'bg-fg/[0.04] text-dim'
                }`}
                style={customUrl ? chatWallpaperStyle({ id: 'custom', customUrl }) : undefined}
              >
                {!customUrl && <ImageIcon size={18} />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-fg">{t('chat.wallpaperCustom')}</p>
                <p className="mt-0.5 break-words text-[10px] leading-snug text-dim">
                  {t('chat.wallpaperCustomHint')}
                </p>
              </div>
              {customUrl && (
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full bg-accent"
                />
              )}
            </div>
            <button
              type="button"
              disabled={busy || closing}
              onClick={() => fileRef.current?.click()}
              className="mt-2.5 inline-flex h-9 w-full min-w-0 items-center justify-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 px-3 text-[11px] font-semibold text-accent transition-colors hover:bg-accent/20 disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              <ImageIcon size={13} className="shrink-0" />
              <span className="min-w-0 truncate">
                {busy ? t('common.loading') : t('chat.wallpaperPickImage')}
              </span>
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              onChange={onPickFile}
              className="hidden"
            />
            {error && (
              <p
                role="alert"
                className="mt-2 break-words rounded-xl border border-red-400/25 bg-red-500/10 px-2.5 py-2 text-[10px] leading-snug text-red-200"
              >
                {t(error)}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={requestClose}
            disabled={closing}
            className="mt-4 inline-flex h-10 w-full min-w-0 items-center justify-center rounded-full bg-accent px-4 text-xs font-semibold text-on-accent transition-opacity hover:opacity-90 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            {t('chat.wallpaperClose')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
