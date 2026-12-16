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

function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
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
      className={`rounded-2xl px-3.5 py-2 text-sm shadow-[0_1px_0_rgba(0,0,0,0.12)] ${
        isUser
          ? 'rounded-br-md bg-accent text-on-accent'
          : 'hairline rounded-bl-md bg-raised text-fg'
      }`}
    >
      <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{message.body}</p>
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
  const [includeContext, setIncludeContext] = useState(true)
  const [attachment, setAttachment] = useState<FeedbackAttachment | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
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

  const lastId = messages.length > 0 ? messages[messages.length - 1].id : ''
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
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

  const onPickImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = '' // allow picking the same file again after removing it
    if (!file) return
    setError('')
    if (!(FEEDBACK_IMAGE_TYPES as readonly string[]).includes(file.type)) {
      setError(t('help.feedback.imageType'))
      return
    }
    if (file.size > FEEDBACK_IMAGE_MAX_BYTES) {
      setError(t('help.feedback.imageTooLarge'))
      return
    }
    try {
      const dataUrl = await readImageFile(file)
      if (!/^data:image\/(?:png|jpeg|webp);base64,/.test(dataUrl)) {
        setError(t('help.feedback.imageType'))
        return
      }
      setAttachment({
        dataUrl,
        name: file.name.trim().slice(0, 80) || 'screenshot',
        mime: file.type,
        size: file.size,
      })
    } catch {
      setError(t('help.feedback.imageType'))
    }
  }

  const submit = async () => {
    if (!trimmed || sending) return
    setSending(true)
    setError('')
    const ok = await sendFeedback({
      message: trimmed,
      includeContext,
      ...(attachment ? { attachment: { dataUrl: attachment.dataUrl, name: attachment.name } } : {}),
    })
    if (!ok) {
      setSending(false)
      setError(t('help.feedback.error'))
      return
    }
    setText('')
    setAttachment(null)
    await refresh()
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
        className="hairline max-h-[45dvh] min-h-32 space-y-2.5 overflow-y-auto overscroll-contain rounded-xl bg-base/40 p-3 sm:max-h-80 sm:min-h-36"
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
          <div className="flex items-center gap-2 rounded-xl border border-line bg-base/50 p-1.5 pr-2">
            <img
              src={attachment.dataUrl}
              alt={attachment.name}
              className="h-10 w-10 shrink-0 rounded-lg border border-line object-cover"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11px] font-medium text-fg">{attachment.name}</p>
              <p className="text-[10px] text-dim">{formatAttachmentSize(attachment.size)}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setAttachment(null)
                setError('')
              }}
              aria-label={t('help.feedback.removeImage')}
              title={t('help.feedback.removeImage')}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-dim transition-colors hover:bg-raised hover:text-fg"
            >
              <CloseIcon size={14} />
            </button>
          </div>
        )}
        <textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              void submit()
            }
          }}
          rows={2}
          maxLength={MAX_MESSAGE}
          placeholder={t('help.feedback.placeholder')}
          aria-label={t('help.feedback.placeholder')}
          className="max-h-32 w-full resize-none rounded-xl border border-line bg-base/50 px-3.5 py-2.5 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none sm:max-h-36"
        />
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 text-[11px] leading-snug text-dim">
            <input
              type="checkbox"
              checked={includeContext}
              onChange={(event) => setIncludeContext(event.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-[var(--color-accent)]"
            />
            <span>{t('help.feedback.attachContext')}</span>
          </label>
          <label className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-[11px] font-medium text-dim transition-colors hover:border-line-strong hover:text-fg">
            <ImageIcon size={13} />
            {t('help.feedback.attachImage')}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={(event) => void onPickImage(event)}
            />
          </label>
        </div>
        {error && <p className="text-xs text-accent">{error}</p>}
        <div className="flex items-center gap-2">
          <span className="hidden min-w-0 flex-1 truncate text-[11px] text-dim sm:inline">
            {t('help.feedback.newlineHint')}
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-2 sm:ml-0">
            <span
              className={`tnum text-[10px] sm:text-[11px] ${
                text.length > MAX_MESSAGE - 200 ? 'text-accent' : 'text-dim'
              }`}
            >
              {t('help.feedback.counter', { n: text.length })}
            </span>
            <button
              type="submit"
              disabled={!trimmed || sending}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-accent px-3 py-1.5 text-xs font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-40 sm:gap-2 sm:px-4 sm:py-2 sm:text-sm"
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
