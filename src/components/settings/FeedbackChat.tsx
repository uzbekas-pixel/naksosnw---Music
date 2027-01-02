import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon } from '@/components/icons'
import { CheckIcon, ImageIcon, PencilIcon, TelegramIcon, TrashIcon } from '@/components/icons-extra'
import { useT } from '@/lib/i18n'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { recordMonitorEvent } from '@/services/monitoring'
import {
  FEEDBACK_IMAGE_MAX_BYTES,
  FEEDBACK_IMAGE_TYPES,
  FEEDBACK_REACTIONS,
  deleteFeedbackMessage,
  editFeedbackMessage,
  fetchFeedbackThread,
  markFeedbackRead,
  sendFeedback,
  toggleFeedbackReaction,
  type FeedbackAttachment,
  type FeedbackMessage,
  type FeedbackMessageAttachment,
  type FeedbackThreadState,
} from '@/services/feedback'
import { useAuth } from '@/store/auth'
import { useSettings } from '@/store/settings'

const MAX_MESSAGE = 2000
const POLL_MS = 5000
const LONG_PRESS_MS = 500

function readImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result)) // data:image/...
    reader.onerror = () => reject(new Error('Could not read image'))
    reader.readAsDataURL(file)
  })
}

/** Largest image edge sent to the server; bigger photos are scaled down first. */
const SEND_IMAGE_MAX_EDGE = 1280
/** Keep the JSON payload comfortably below the server limit (about 1.6 MB of image data). */
const SEND_DATA_URL_MAX_CHARS = Math.floor((1.6 * 1024 * 1024 * 4) / 3)

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not decode image'))
    }
    img.src = url
  })
}

/**
 * Scale and recompress a picked image (a 1 MB screenshot becomes a small JPEG) so the send request
 * stays well below the server body limit and uploads quickly. Falls back to the original data URL
 * only when it is already small enough.
 */
async function prepareImageFile(file: File): Promise<FeedbackAttachment> {
  try {
    const img = await loadImageElement(file)
    const naturalW = img.naturalWidth || img.width
    const naturalH = img.naturalHeight || img.height
    if (!naturalW || !naturalH) throw new Error('Empty image')
    let width = naturalW
    let height = naturalH
    const fit = (maxEdge: number) => {
      const scale = Math.min(1, maxEdge / Math.max(naturalW, naturalH))
      width = Math.max(1, Math.round(naturalW * scale))
      height = Math.max(1, Math.round(naturalH * scale))
    }
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas is not available')
    const render = (quality: number): string => {
      canvas.width = width
      canvas.height = height
      // White background so a transparent PNG does not turn black in JPEG.
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, width, height)
      context.drawImage(img, 0, 0, width, height)
      return canvas.toDataURL('image/jpeg', quality)
    }
    fit(SEND_IMAGE_MAX_EDGE)
    let dataUrl = render(0.82)
    if (dataUrl.length > SEND_DATA_URL_MAX_CHARS) dataUrl = render(0.65)
    if (dataUrl.length > SEND_DATA_URL_MAX_CHARS) {
      fit(960)
      dataUrl = render(0.7)
    }
    if (dataUrl.length > SEND_DATA_URL_MAX_CHARS) throw new Error('Image is too large')
    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1)
    const base = file.name.trim().replace(/\.[^.]+$/, '') || 'screenshot'
    return {
      dataUrl,
      name: `${base.slice(0, 72)}.jpg`,
      mime: 'image/jpeg',
      size: Math.floor((base64.length * 3) / 4),
    }
  } catch (err) {
    // Keep the original only when it already fits the compact send limit.
    const dataUrl = await readImageFile(file)
    if (dataUrl.length > SEND_DATA_URL_MAX_CHARS) throw err instanceof Error ? err : new Error('Image is too large')
    return {
      dataUrl,
      name: file.name.trim().slice(0, 80) || 'screenshot',
      mime: file.type,
      size: file.size,
    }
  }
}

function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/** Positions of the page / scroll-container ancestors that can move when the chat layout changes. */
interface PageScrollSnapshot {
  windowY: number
  ancestors: Array<{ el: HTMLElement; top: number }>
}

function capturePageScroll(node: HTMLElement | null): PageScrollSnapshot {
  const ancestors: Array<{ el: HTMLElement; top: number }> = []
  let parent = node?.parentElement ?? null
  while (parent) {
    if (parent.scrollHeight > parent.clientHeight + 1) {
      const overflowY = getComputedStyle(parent).overflowY
      if (overflowY === 'auto' || overflowY === 'scroll') ancestors.push({ el: parent, top: parent.scrollTop })
    }
    parent = parent.parentElement
  }
  return { windowY: window.scrollY, ancestors }
}

/** Restore the page / scroll-container position after the chat refreshes, so sending never moves it. */
function restorePageScroll(snapshot: PageScrollSnapshot): void {
  for (const { el, top } of snapshot.ancestors) {
    if (Math.abs(el.scrollTop - top) > 1) el.scrollTop = top
  }
  if (Math.abs(window.scrollY - snapshot.windowY) > 1) window.scrollTo({ top: snapshot.windowY, behavior: 'instant' })
}

/** True for an image URL that is safe to show inside a message bubble. */
function renderableImageSrc(dataUrl: string | undefined): string {
  if (typeof dataUrl !== 'string') return ''
  const value = dataUrl.trim()
  if (/^data:image\/(?:png|jpeg|webp);base64,/i.test(value)) return value
  if (/^https:\/\//i.test(value)) return value
  return ''
}

/** Full-screen viewer for a sent image. Closes on the close button, backdrop click and Escape. */
function ImageLightbox({ src, name, onClose }: { src: string; name: string; onClose: () => void }) {
  const t = useT()
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(true, dialogRef)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={name}
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <button
        type="button"
        onClick={onClose}
        aria-label={t('help.feedback.closeImage')}
        title={t('help.feedback.closeImage')}
        className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none"
      >
        <CloseIcon size={18} />
      </button>
      <img
        src={src}
        alt={name}
        decoding="async"
        className="max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] rounded-xl object-contain shadow-float"
      />
    </div>,
    document.body,
  )
}

/** Sent image inside a chat bubble, with a quiet fallback when the image cannot load. */
function MessageAttachment({ attachment }: { attachment: FeedbackMessageAttachment }) {
  const t = useT()
  const [failed, setFailed] = useState(false)
  const [viewing, setViewing] = useState(false)
  const src = renderableImageSrc(attachment.dataUrl)
  const name = typeof attachment.name === 'string' && attachment.name.trim() ? attachment.name.trim() : t('help.feedback.attachedImage')

  if (!src || failed) {
    return (
      <div className="m-2 inline-flex max-w-full items-center gap-1.5 rounded-lg bg-fg/[0.05] px-2 py-1.5 text-[11px] opacity-80">
        <ImageIcon size={14} className="shrink-0" />
        <span className="truncate">{t('help.feedback.imageUnavailable')}</span>
      </div>
    )
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setViewing(true)}
        aria-label={t('help.feedback.viewImage')}
        title={t('help.feedback.viewImage')}
        className="group block w-full cursor-zoom-in overflow-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50 focus-visible:outline-none"
      >
        <img
          src={src}
          alt={name}
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="block h-auto max-h-48 w-full object-cover transition-opacity group-hover:opacity-95 sm:max-h-60"
        />
      </button>
      {viewing && <ImageLightbox src={src} name={name} onClose={() => setViewing(false)} />}
    </>
  )
}

function formatStamp(iso: string, language: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const sameDay = new Date().toDateString() === date.toDateString()
  const locale = language === 'ru' ? 'ru-RU' : language === 'uz' ? 'uz-UZ' : 'en-US'
  try {
    return new Intl.DateTimeFormat(locale, {
      day: sameDay ? undefined : 'numeric',
      month: sameDay ? undefined : 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date)
  } catch {
    return date.toLocaleString()
  }
}

function MessageBubble({
  message,
  language,
  onChanged,
}: {
  message: FeedbackMessage
  language: string
  onChanged: () => Promise<void>
}) {
  const t = useT()
  const isUser = message.sender_role === 'user'
  const deleted = Boolean(message.deleted_at)
  const edited = Boolean(message.edited_at) && !deleted
  const stamp = formatStamp(message.created_at, language)
  const reactions = Array.isArray(message.reactions) ? message.reactions : []

  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(message.body)
  const [busy, setBusy] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null)
  const [error, setError] = useState('')
  const pressTimer = useRef<number>(0)
  const pressStart = useRef<{ x: number; y: number } | null>(null)

  useEffect(
    () => () => {
      window.clearTimeout(pressTimer.current)
    },
    [],
  )

  const openMenu = (x: number, y: number) => {
    if (deleted || editing) return
    const width = 208
    const height = 148
    const left = Math.max(8, Math.min(x, window.innerWidth - width - 8))
    const top = Math.max(8, Math.min(y, window.innerHeight - height - 8))
    setConfirmingDelete(false)
    setMenuPos({ left, top })
  }

  const closeMenu = () => {
    setMenuPos(null)
    setConfirmingDelete(false)
  }

  const onContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (deleted || editing) return
    event.preventDefault()
    openMenu(event.clientX, event.clientY)
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' || deleted || editing) return
    const { clientX, clientY } = event
    pressStart.current = { x: clientX, y: clientY }
    window.clearTimeout(pressTimer.current)
    pressTimer.current = window.setTimeout(() => {
      pressStart.current = null
      openMenu(clientX, clientY)
    }, LONG_PRESS_MS)
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = pressStart.current
    if (!start) return
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) {
      window.clearTimeout(pressTimer.current)
      pressStart.current = null
    }
  }

  const cancelLongPress = () => {
    window.clearTimeout(pressTimer.current)
    pressStart.current = null
  }

  const startEdit = () => {
    setDraft(message.body)
    setEditing(true)
    setError('')
    setMenuPos(null)
    setConfirmingDelete(false)
  }

  const saveEdit = async () => {
    const text = draft.trim()
    if (!text || busy) return
    setBusy(true)
    setError('')
    const ok = await editFeedbackMessage(message.id, text)
    if (ok) {
      setEditing(false)
      await onChanged()
    } else {
      setError(t('help.feedback.actionFailed'))
    }
    setBusy(false)
  }

  const remove = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    const ok = await deleteFeedbackMessage(message.id)
    if (ok) {
      closeMenu()
      await onChanged()
    } else {
      setError(t('help.feedback.actionFailed'))
      closeMenu()
    }
    setBusy(false)
  }

  const react = async (emoji: string) => {
    if (busy) return
    setBusy(true)
    setError('')
    const ok = await toggleFeedbackReaction(message.id, emoji)
    closeMenu()
    if (ok) {
      await onChanged()
    } else {
      setError(t('help.feedback.actionFailed'))
    }
    setBusy(false)
  }

  const bubble = deleted ? (
    <div className="hairline rounded-2xl rounded-br-md bg-raised/60 px-3.5 py-2 text-sm italic text-dim">
      {t('help.feedback.deleted')}
    </div>
  ) : editing ? (
    <div className="w-full">
      <textarea
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        rows={3}
        maxLength={MAX_MESSAGE}
        aria-label={t('help.feedback.edit')}
        className="w-full resize-none rounded-xl border border-line bg-base/60 px-3 py-2 text-sm text-fg focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none"
      />
      <div className="mt-1.5 flex items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={() => {
            setEditing(false)
            setError('')
          }}
          disabled={busy}
          className="rounded-md px-2 py-1 text-[11px] text-dim transition-colors hover:text-fg disabled:opacity-40"
        >
          {t('help.feedback.cancel')}
        </button>
        <button
          type="button"
          onClick={() => void saveEdit()}
          disabled={busy || !draft.trim()}
          className="rounded-md bg-accent px-2.5 py-1 text-[11px] font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          {t('help.feedback.save')}
        </button>
      </div>
    </div>
  ) : (
    <div
      className={`min-w-0 max-w-full rounded-2xl text-sm shadow-[0_1px_0_rgba(0,0,0,0.12)] ${
        message.attachment ? 'w-full overflow-hidden' : 'px-3.5 py-2'
      } ${
        isUser
          ? 'rounded-br-md bg-accent text-on-accent'
          : 'hairline rounded-bl-md bg-raised text-fg'
      }`}
    >
      {message.attachment && <MessageAttachment attachment={message.attachment} />}
      {message.body ? (
        <p
          className={`whitespace-pre-wrap break-words [overflow-wrap:anywhere] ${
            message.attachment ? 'px-3 py-2' : ''
          }`}
        >
          {message.body}
        </p>
      ) : null}
    </div>
  )

  const reactionBadges =
    !deleted && reactions.length > 0 ? (
      <div className="flex flex-wrap items-center gap-1">
        {reactions.map((emoji) => (
          <span
            key={emoji}
            className="rounded-full border border-accent/30 bg-accent/10 px-1.5 py-0.5 text-xs leading-none"
          >
            {emoji}
          </span>
        ))}
      </div>
    ) : null

  const meta = (
    <div className="flex flex-wrap items-center gap-1 px-1 text-[10px] text-dim">
      <span className="tnum">{stamp}</span>
      {edited && <span>· {t('help.feedback.edited')}</span>}
    </div>
  )

  const menu =
    menuPos && !deleted
      ? createPortal(
          <>
            <div className="fixed inset-0 z-[95]" onPointerDown={closeMenu} aria-hidden="true" />
            <div
              role="menu"
              aria-label={t('help.feedback.actions')}
              style={{ left: menuPos.left, top: menuPos.top }}
              className="fixed z-[96] w-52 rounded-xl border border-line bg-raised p-1.5 shadow-float"
            >
              {confirmingDelete ? (
                <div className="space-y-1.5 p-1">
                  <p className="text-[11px] text-fg">{t('help.feedback.deleteConfirm')}</p>
                  <div className="flex justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => setConfirmingDelete(false)}
                      className="rounded-md px-2 py-1 text-[11px] text-dim transition-colors hover:text-fg"
                    >
                      {t('help.feedback.cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={() => void remove()}
                      disabled={busy}
                      className="rounded-md bg-accent px-2.5 py-1 text-[11px] font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-40"
                    >
                      {t('help.feedback.delete')}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {isUser && (
                    <div className="flex flex-col">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={startEdit}
                        className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-fg transition-colors hover:bg-raised-2"
                      >
                        <PencilIcon size={14} />
                        {t('help.feedback.edit')}
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => setConfirmingDelete(true)}
                        className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-accent transition-colors hover:bg-accent/10"
                      >
                        <TrashIcon size={14} />
                        {t('help.feedback.delete')}
                      </button>
                    </div>
                  )}
                  <div
                    className={`flex items-center justify-between gap-0.5 ${
                      isUser ? 'mt-1 border-t border-line pt-1.5' : ''
                    }`}
                  >
                    {FEEDBACK_REACTIONS.map((emoji) => {
                      const active = reactions.includes(emoji)
                      return (
                        <button
                          key={emoji}
                          type="button"
                          role="menuitem"
                          onClick={() => void react(emoji)}
                          disabled={busy}
                          aria-label={`${t('help.feedback.react')}: ${emoji}`}
                          aria-pressed={active}
                          className={`grid h-8 w-8 place-items-center rounded-lg text-base transition-colors disabled:opacity-40 ${
                            active ? 'bg-accent/15' : 'hover:bg-raised-2'
                          }`}
                        >
                          {emoji}
                        </button>
                      )
                    })}
                  </div>
                </>
              )}
            </div>
          </>,
          document.body,
        )
      : null

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div
          onContextMenu={onContextMenu}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={cancelLongPress}
          onPointerCancel={cancelLongPress}
          onPointerLeave={cancelLongPress}
          className={`flex flex-col items-end gap-1 ${
            editing
              ? 'w-full min-w-[13rem] max-w-[86%] sm:max-w-[78%]'
              : message.attachment
                ? 'w-[min(17rem,80%)] max-w-[80%] select-none sm:w-[min(21rem,78%)] sm:max-w-[78%] md:select-text'
                : 'min-w-[4.5rem] max-w-[86%] select-none sm:max-w-[78%] md:select-text'
          }`}
        >
          {bubble}
          {reactionBadges}
          {meta}
          {error && <p className="px-1 text-right text-[10px] text-accent">{error}</p>}
          {menu}
        </div>
      </div>
    )
  }

  return (
    <div className="flex justify-start">
      <div
        onContextMenu={onContextMenu}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={cancelLongPress}
        onPointerCancel={cancelLongPress}
        onPointerLeave={cancelLongPress}
        className={`flex flex-col items-start gap-1 ${
          editing
            ? 'w-full min-w-[13rem] max-w-[88%] sm:max-w-[80%]'
            : message.attachment
              ? 'w-[min(20rem,88%)] max-w-[88%] select-none sm:w-[min(22rem,80%)] sm:max-w-[80%] md:select-text'
              : 'min-w-[5rem] max-w-[88%] select-none sm:max-w-[80%] md:select-text'
        }`}
      >
        <div className="flex flex-wrap items-center gap-1.5 px-1">
          <span className="grid h-5 w-5 place-items-center rounded-full bg-accent/15 text-accent">
            <CheckIcon size={11} />
          </span>
          <span className="text-[11px] font-medium text-fg">{t('help.feedback.developer')}</span>
          <span
            title={t('help.feedback.verified')}
            className="inline-flex items-center gap-0.5 rounded-full bg-accent/10 px-1.5 py-0.5 text-[9px] font-medium text-accent"
          >
            <CheckIcon size={9} />
            {t('help.feedback.verified')}
          </span>
          {!message.read_by_user && (
            <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-1.5 py-0.5 text-[9px] font-medium text-accent">
              <span className="h-1 w-1 rounded-full bg-accent" />
              {t('help.feedback.new')}
            </span>
          )}
        </div>
        {bubble}
        {reactionBadges}
        {meta}
        {error && <p className="px-1 text-[10px] text-accent">{error}</p>}
        {menu}
      </div>
    </div>
  )
}

/**
 * Two-way support chat shown in Settings → Feedback. Polls the server every few seconds while
 * open, auto-scrolls to the newest message, and marks developer replies as read on interaction.
 */
export function FeedbackChat() {
  const userId = useAuth((s) => s.userId)
  // Remount the chat session whenever the signed-in account changes, so no previous account's
  // messages or local cache can stay on screen.
  return <FeedbackChatSession key={userId ?? 'guest'} />
}

function FeedbackChatSession() {
  const t = useT()
  const language = useSettings((s) => s.language)
  const [messages, setMessages] = useState<FeedbackMessage[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [attachment, setAttachment] = useState<FeedbackAttachment | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  /** Page position remembered when the image picker opens, restored when it closes. */
  const pickScrollRef = useRef<PageScrollSnapshot | null>(null)
  /** True while the chat should follow new messages (initial load, own send, near the bottom). */
  const stickToBottom = useRef(true)
  const trimmed = text.trim()

  const applyState = useCallback((state: FeedbackThreadState) => {
    setMessages(state.messages)
    setUnreadCount(state.unreadCount)
    setLoading(false)
  }, [])

  const refresh = useCallback(async () => {
    applyState(await fetchFeedbackThread())
  }, [applyState])

  useEffect(() => {
    let cancelled = false
    const tick = () => {
      void fetchFeedbackThread().then((state) => {
        if (!cancelled) applyState(state)
      })
    }
    tick()
    const timer = window.setInterval(tick, POLL_MS)
    const onResume = () => {
      if (document.visibilityState === 'visible') tick()
    }
    document.addEventListener('visibilitychange', onResume)
    window.addEventListener('focus', onResume)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onResume)
      window.removeEventListener('focus', onResume)
    }
  }, [applyState])

  /** Grow the composer to fit typed lines; an empty box stays one line for the short placeholder. */
  const resizeComposer = useCallback(() => {
    const el = composerRef.current
    if (!el) return
    el.style.height = 'auto'
    const lineHeight = 24 // matches leading-6
    const verticalPadding = 20 // matches py-2.5 (top + bottom)
    const base = verticalPadding + lineHeight
    el.style.height = `${Math.max(el.scrollHeight, base)}px`
  }, [])

  useEffect(() => {
    resizeComposer()
  }, [text, language, resizeComposer])

  useEffect(() => {
    window.addEventListener('resize', resizeComposer)
    return () => window.removeEventListener('resize', resizeComposer)
  }, [resizeComposer])

  const lastId = messages.length > 0 ? messages[messages.length - 1].id : ''
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !stickToBottom.current) return
    // Scroll only the chat message container itself (never the page) on the next frame, after the
    // new message has been laid out.
    const frame = window.requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight
    })
    return () => window.cancelAnimationFrame(frame)
  }, [messages.length, lastId])

  const markSeen = useCallback(() => {
    if (unreadCount <= 0) return
    void markFeedbackRead().then(() => {
      setMessages((prev) =>
        prev.map((message) =>
          message.sender_role === 'developer' ? { ...message, read_by_user: true } : message,
        ),
      )
      setUnreadCount(0)
    })
  }, [unreadCount])

  /** Restore the page / scroll container position on the next frame, after React lays out a change. */
  const restoreAfterLayout = useCallback((snapshot: PageScrollSnapshot) => {
    window.requestAnimationFrame(() => restorePageScroll(snapshot))
  }, [])

  /** Open the native picker from a hidden input that never takes focus or affects layout. */
  const openImagePicker = () => {
    pickScrollRef.current = capturePageScroll(scrollRef.current)
    // The picker can close without a `change` event (cancel): restore the scroll on window focus too.
    const onFocusBack = () => {
      window.setTimeout(() => {
        const snapshot = pickScrollRef.current
        pickScrollRef.current = null
        if (snapshot) restorePageScroll(snapshot)
      }, 0)
    }
    window.addEventListener('focus', onFocusBack, { once: true })
    fileInputRef.current?.click()
  }

  const onPickImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = '' // allow picking the same file again after removing it
    // Restore where the page was before the picker opened; the preview must not scroll it.
    const snapshot = pickScrollRef.current ?? capturePageScroll(scrollRef.current)
    pickScrollRef.current = null
    if (!file) {
      restoreAfterLayout(snapshot)
      return
    }
    setError('')
    if (!(FEEDBACK_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      setError(t('help.feedback.imageType'))
      restoreAfterLayout(snapshot)
      return
    }
    if (file.size > FEEDBACK_IMAGE_MAX_BYTES) {
      setError(t('help.feedback.imageTooLarge'))
      restoreAfterLayout(snapshot)
      return
    }
    try {
      const prepared = await prepareImageFile(file)
      if (!/^data:image\/(?:png|jpeg|webp);base64,/.test(prepared.dataUrl)) {
        setError(t('help.feedback.imageType'))
        restoreAfterLayout(snapshot)
        return
      }
      setAttachment(prepared)
      restoreAfterLayout(snapshot)
    } catch (err) {
      console.warn('[feedback] could not prepare image', err instanceof Error ? err.message : err)
      recordMonitorEvent({
        type: 'image_upload',
        message: `${t('admin.monitor.type.image')}: ${err instanceof Error ? err.message : String(err)}`,
      })
      setError(t('help.feedback.imageTooLarge'))
      restoreAfterLayout(snapshot)
    }
  }

  const removeAttachment = () => {
    const snapshot = capturePageScroll(scrollRef.current)
    setAttachment(null)
    setError('')
    restoreAfterLayout(snapshot)
  }

  const submit = async () => {
    if (!trimmed || sending) return
    setSending(true)
    setError('')
    stickToBottom.current = true
    // Remember where the page was before the composer content changes (attachment removed, new
    // bubble added), so the refresh can never scroll the page down into lower sections.
    const pageScroll = capturePageScroll(scrollRef.current)
    const result = await sendFeedback({
      message: trimmed,
      ...(attachment
        ? {
            attachment: {
              dataUrl: attachment.dataUrl,
              name: attachment.name,
              mime: attachment.mime,
              size: attachment.size,
            },
          }
        : {}),
    })
    if (!result.ok) {
      setSending(false)
      console.error('[feedback] message was not sent', result)
      const tooLarge =
        result.status === 413 ||
        result.code === 'PAYLOAD_TOO_LARGE' ||
        result.code === 'ATTACHMENT_INVALID' ||
        /too large|invalid/i.test(result.error ?? '')
      if (tooLarge) setError(t('help.feedback.imageSendTooLarge'))
      else if (result.code === 'ATTACHMENT_COLUMN_MISSING') setError(t('help.feedback.attachmentSchemaHint'))
      else setError(t('help.feedback.error'))
      return
    }
    if (result.warning === 'attachment_column_missing') {
      console.warn('[feedback] message sent, but the image was not saved: attachment column is missing')
      setError(t('help.feedback.attachmentSchemaHint'))
    }
    setText('')
    setAttachment(null)
    await refresh()
    // Restore the page position after the layout update, then keep the chat pinned to its newest
    // message inside its own scroll container.
    window.requestAnimationFrame(() => {
      restorePageScroll(pageScroll)
      const el = scrollRef.current
      if (el) el.scrollTop = el.scrollHeight
    })
    setSending(false)
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    void submit()
  }

  return (
    <div className="space-y-3 p-3 sm:p-4" onPointerDown={markSeen} onFocus={markSeen}>
      <div className="flex items-start gap-3">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
          <TelegramIcon size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-fg">{t('help.feedback.title')}</p>
            {unreadCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-medium text-accent">
                <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                {t('help.feedback.unread', { n: unreadCount })}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-dim">{t('help.feedback.hint')}</p>
        </div>
      </div>

      <div
        ref={scrollRef}
        aria-live="polite"
        onScroll={(event) => {
          const el = event.currentTarget
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
        }}
        className="hairline h-72 space-y-2.5 overflow-y-auto overscroll-contain rounded-xl bg-base/40 p-3 sm:h-80"
      >
        {loading ? (
          <p className="grid min-h-28 animate-pulse place-items-center text-xs text-dim">
            {t('help.feedback.loading')}
          </p>
        ) : messages.length === 0 ? (
          <div className="flex min-h-28 flex-col items-center justify-center gap-2 px-4 text-center">
            <TelegramIcon size={22} className="text-dim/70" />
            <p className="text-xs font-medium text-fg">{t('help.feedback.emptyTitle')}</p>
            <p className="max-w-xs text-[11px] leading-relaxed text-dim">{t('help.feedback.emptyBody')}</p>
          </div>
        ) : (
          messages.map((message) => (
            <MessageBubble key={message.id} message={message} language={language} onChanged={refresh} />
          ))
        )}
      </div>

      <form onSubmit={onSubmit} className="space-y-2">
        {attachment && (
          <div className="flex items-center gap-2 rounded-xl border border-line bg-base/50 p-1.5 pr-1.5">
            <img
              src={attachment.dataUrl}
              alt={attachment.name}
              className="h-9 w-9 shrink-0 rounded-lg border border-line object-cover"
            />
            <p className="min-w-0 flex-1 truncate text-[11px] text-dim">
              <span className="font-medium text-fg">{attachment.name}</span> · {formatAttachmentSize(attachment.size)}
            </p>
            <button
              type="button"
              onClick={removeAttachment}
              aria-label={t('help.feedback.removeImage')}
              title={t('help.feedback.removeImage')}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-dim transition-colors hover:bg-raised hover:text-fg focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
            >
              <CloseIcon size={14} />
            </button>
          </div>
        )}
        {/* Attachment button sits inside the message box, bottom-right, like Telegram. */}
        <div className="relative">
          <textarea
            ref={composerRef}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void submit()
              }
            }}
            rows={1}
            maxLength={MAX_MESSAGE}
            placeholder={t('help.feedback.placeholder')}
            aria-label={t('help.feedback.placeholder')}
            className="block max-h-32 min-h-11 w-full resize-none rounded-xl border border-line bg-base/50 py-2.5 pl-3.5 pr-12 text-sm leading-6 text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none sm:max-h-36"
          />
          <button
            type="button"
            onClick={openImagePicker}
            aria-label={t('help.feedback.attachImage')}
            title={t('help.feedback.attachImage')}
            className="absolute bottom-1.5 right-2 inline-grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-lg text-fg/60 transition-colors hover:bg-raised-2 hover:text-fg focus-visible:text-fg focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none active:bg-raised-2"
          >
            <ImageIcon size={19} />
          </button>
        </div>
        {/* Hidden file input: `hidden` removes it from layout and focus, so opening the picker
            never scrolls the page to reveal it. */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          tabIndex={-1}
          aria-hidden="true"
          className="hidden"
          onChange={(event) => void onPickImage(event)}
        />
        {error && <p className="text-xs text-accent">{error}</p>}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className="hidden min-w-0 flex-1 truncate text-[11px] text-dim sm:inline">
            {t('help.feedback.newlineHint')}
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-2.5 sm:ml-0 sm:gap-2">
            <span
              className={`tnum shrink-0 whitespace-nowrap text-[11px] ${
                text.length > MAX_MESSAGE - 200 ? 'text-accent' : 'text-dim'
              }`}
            >
              {t('help.feedback.counter', { n: text.length })}
            </span>
            <button
              type="submit"
              disabled={!trimmed || sending}
              className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-accent px-3.5 py-2 text-xs font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-40 sm:min-h-0 sm:gap-2 sm:px-4 sm:py-2 sm:text-sm"
            >
              {sending && (
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-on-accent/40 border-t-on-accent motion-reduce:animate-none sm:h-3.5 sm:w-3.5" />
              )}
              {sending ? t('help.feedback.sending') : t('help.feedback.submit')}
            </button>
          </div>
        </div>
      </form>
    </div>
  )
}
