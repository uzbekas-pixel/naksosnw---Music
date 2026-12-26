import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon } from '@/components/icons'
import { ImageIcon } from '@/components/icons-extra'
import { useT } from '@/lib/i18n'
import {
  loadFeedbackInbox,
  replyToFeedbackThread,
  setFeedbackThreadStatus,
  type AdminFeedbackThread,
  type FeedbackThreadStatus,
} from '@/services/adminFeedback'
import type { FeedbackMessage, FeedbackMessageAttachment } from '@/services/feedback'

const INPUT =
  'w-full rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none'
const PRIMARY_BUTTON =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-accent px-3.5 py-2 text-xs font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-50'
const GHOST_BUTTON =
  'hairline inline-flex items-center justify-center gap-2 rounded-xl bg-raised/40 px-3 py-1.5 text-[11px] font-medium text-fg transition-colors hover:bg-raised-2 disabled:opacity-50'

type InboxFilter = 'all' | 'open' | 'closed'

function imageSrc(dataUrl: string | undefined): string {
  if (typeof dataUrl !== 'string') return ''
  const value = dataUrl.trim()
  if (/^data:image\/(?:png|jpeg|webp);base64,/i.test(value)) return value
  if (/^https:\/\//i.test(value)) return value
  return ''
}

function formatStamp(iso: string | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  try {
    return date.toLocaleString()
  } catch {
    return date.toLocaleString()
  }
}

/** Sender label: display name first, clean fallback, never a noisy `@username` prefix. */
function senderLabel(thread: AdminFeedbackThread, fallback: string): string {
  const name = thread.display_name?.trim()
  if (name) return name.replace(/^@+/, '')
  return fallback
}

function lastVisibleMessage(thread: AdminFeedbackThread): FeedbackMessage | undefined {
  for (let i = thread.messages.length - 1; i >= 0; i--) {
    if (!thread.messages[i].deleted_at) return thread.messages[i]
  }
  return undefined
}

function needsReply(thread: AdminFeedbackThread): boolean {
  return lastVisibleMessage(thread)?.sender_role === 'user'
}

function Lightbox({ src, name, onClose }: { src: string; name: string; onClose: () => void }) {
  const t = useT()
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
        aria-label={t('admin.feedback.lightboxClose')}
        title={t('admin.feedback.lightboxClose')}
        className="absolute right-4 top-4 grid h-10 w-10 place-items-center rounded-full bg-black/50 text-white transition-colors hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none"
      >
        <CloseIcon size={18} />
      </button>
      <img
        src={src}
        alt={name}
        className="max-h-[calc(100dvh-2rem)] max-w-[calc(100vw-2rem)] rounded-xl object-contain shadow-float"
      />
    </div>,
    document.body,
  )
}

function AttachmentPreview({
  attachment,
  onOpen,
}: {
  attachment: FeedbackMessageAttachment
  onOpen: (src: string, name: string) => void
}) {
  const t = useT()
  const [failed, setFailed] = useState(false)
  const src = imageSrc(attachment.dataUrl)
  const name = attachment.name?.trim() || t('help.feedback.attachedImage')
  if (!src || failed) {
    return (
      <span className="mt-1.5 inline-flex max-w-full items-center gap-1.5 rounded-md bg-base/40 px-2 py-1 text-[11px] text-dim">
        <ImageIcon size={13} className="shrink-0" />
        <span className="truncate">{t('help.feedback.imageUnavailable')}</span>
      </span>
    )
  }
  return (
    <button
      type="button"
      onClick={() => onOpen(src, name)}
      aria-label={t('help.feedback.viewImage')}
      title={t('help.feedback.viewImage')}
      className="mt-1.5 block cursor-zoom-in overflow-hidden rounded-md border border-line focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
    >
      <img
        src={src}
        alt={name}
        loading="lazy"
        onError={() => setFailed(true)}
        className="h-20 w-auto max-w-full object-cover sm:h-24"
      />
    </button>
  )
}

/**
 * Admin-only Feedback Inbox: lists every feedback thread from Supabase, filters by open/closed,
 * shows the full conversation with image attachments, lets the admin reply (stored as a
 * `developer` message so it appears in the user's FeedbackChat) and toggle the thread status.
 * Every request is verified server-side against `profiles.role = 'admin'`.
 */
export function FeedbackInboxPanel({ publish }: { publish: boolean }) {
  const t = useT()
  const [threads, setThreads] = useState<AdminFeedbackThread[]>([])
  const [loading, setLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<InboxFilter>('all')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [updatingStatus, setUpdatingStatus] = useState(false)
  const [lightbox, setLightbox] = useState<{ src: string; name: string } | null>(null)

  const load = useCallback(
    async (background = false) => {
      if (background) setRefreshing(true)
      else setLoading(true)
      setError('')
      try {
        const list = await loadFeedbackInbox()
        setThreads(list)
      } catch (err) {
        setError(`${t('admin.feedback.loadFailed')} ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        setLoading(false)
        setRefreshing(false)
      }
    },
    [t],
  )

  useEffect(() => {
    if (!publish) return
    const timer = window.setTimeout(() => void load(false), 0)
    return () => window.clearTimeout(timer)
  }, [publish, load])

  const selected = useMemo(() => threads.find((thread) => thread.id === selectedId) ?? null, [threads, selectedId])

  const filtered = useMemo(() => {
    if (filter === 'all') return threads
    return threads.filter((thread) => thread.status === filter)
  }, [threads, filter])

  const filterItems: { id: InboxFilter; label: string }[] = [
    { id: 'all', label: t('admin.feedback.filter.all') },
    { id: 'open', label: t('admin.feedback.filter.open') },
    { id: 'closed', label: t('admin.feedback.filter.closed') },
  ]

  const selectThread = (thread: AdminFeedbackThread) => {
    setSelectedId(thread.id)
    setDraft('')
    setError('')
  }

  const onReply = async (event: FormEvent) => {
    event.preventDefault()
    if (!selected || sending) return
    const text = draft.trim()
    if (!text) return
    setSending(true)
    setError('')
    try {
      const result = await replyToFeedbackThread(selected.id, text)
      const now = new Date().toISOString()
      const reply: FeedbackMessage = result.message ?? {
        id: `local-${Date.now()}`,
        thread_id: selected.id,
        sender_role: 'developer',
        body: text,
        created_at: now,
        read_by_user: false,
        pending: true,
      }
      setThreads((list) =>
        list.map((thread) =>
          thread.id === selected.id
            ? { ...thread, messages: [...thread.messages, reply], last_message_at: reply.created_at }
            : thread,
        ),
      )
      setDraft('')
    } catch (err) {
      setError(`${t('admin.feedback.replyFailed')} ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setSending(false)
    }
  }

  const toggleStatus = async () => {
    if (!selected || updatingStatus) return
    const next: FeedbackThreadStatus = selected.status === 'closed' ? 'open' : 'closed'
    setUpdatingStatus(true)
    setError('')
    try {
      const saved = await setFeedbackThreadStatus(selected.id, next)
      setThreads((list) => list.map((thread) => (thread.id === selected.id ? { ...thread, status: saved } : thread)))
    } catch (err) {
      setError(`${t('admin.feedback.statusFailed')} ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setUpdatingStatus(false)
    }
  }

  if (!publish) {
    return (
      <div className="hairline rounded-md bg-raised/40 p-6 text-center">
        <p className="text-sm font-medium text-fg">{t('admin.feedback.cloudOnlyTitle')}</p>
        <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-dim">{t('admin.feedback.cloudOnly')}</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="hairline rounded-md bg-raised/40 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-medium text-fg">{t('admin.feedback.title')}</p>
            <p className="mt-1 text-xs leading-relaxed text-dim">{t('admin.feedback.hint')}</p>
          </div>
          <button type="button" onClick={() => void load(true)} disabled={refreshing || loading} className={GHOST_BUTTON}>
            {refreshing ? t('admin.feedback.refreshing') : t('admin.feedback.refresh')}
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="hairline flex items-start justify-between gap-3 rounded-md bg-accent/10 px-3 py-2">
          <p className="min-w-0 break-words text-xs leading-relaxed text-fg">{error}</p>
          <button type="button" onClick={() => setError('')} className="shrink-0 text-xs text-dim hover:text-fg">
            {t('admin.cancel')}
          </button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.35fr)]">
        <div className="min-w-0 space-y-3">
          <div role="group" aria-label={t('admin.feedback.filter.label')} className="flex flex-wrap items-center gap-1.5">
            {filterItems.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={filter === item.id}
                onClick={() => setFilter(item.id)}
                className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  filter === item.id
                    ? 'bg-accent text-on-accent'
                    : 'hairline bg-raised/40 text-dim hover:bg-raised-2 hover:text-fg'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {loading && threads.length === 0 ? (
            <p className="py-6 text-sm text-dim">{t('admin.feedback.loading')}</p>
          ) : filtered.length === 0 ? (
            <div className="px-2 py-6">
              <p className="text-sm font-medium text-fg">{t('admin.feedback.emptyTitle')}</p>
              <p className="mt-1 text-xs leading-relaxed text-dim">{t('admin.feedback.emptyBody')}</p>
            </div>
          ) : (
            <ul className="max-h-[60dvh] space-y-0.5 overflow-y-auto">
              {filtered.map((thread) => {
                const isSelected = selectedId === thread.id
                const unread = needsReply(thread)
                const last = lastVisibleMessage(thread)
                const attachment = last?.attachment
                return (
                  <li key={thread.id}>
                    <button
                      type="button"
                      aria-current={isSelected || undefined}
                      onClick={() => selectThread(thread)}
                      className={`flex w-full items-start gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-raised-2 ${
                        isSelected ? 'bg-accent/[0.08]' : ''
                      }`}
                    >
                      <span className="mt-1.5 shrink-0">
                        {unread ? (
                          <span
                            aria-label={t('admin.feedback.unread')}
                            title={t('admin.feedback.unread')}
                            className="block h-2 w-2 rounded-full bg-accent"
                          />
                        ) : (
                          <span className="block h-2 w-2 rounded-full bg-line" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="min-w-0 truncate text-sm text-fg">
                            {senderLabel(thread, t('admin.feedback.guest'))}
                          </span>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              thread.status === 'closed'
                                ? 'bg-raised-2 text-dim'
                                : 'bg-accent/15 text-accent'
                            }`}
                          >
                            {thread.status === 'closed'
                              ? t('admin.feedback.status.closed')
                              : t('admin.feedback.status.open')}
                          </span>
                        </span>
                        <span className="mt-0.5 line-clamp-1 block text-xs text-dim">
                          {last?.body?.trim() || (attachment ? t('help.feedback.attachedImage') : t('admin.feedback.noMessages'))}
                        </span>
                        <span className="mt-0.5 block font-mono text-[10px] text-dim/80">
                          {formatStamp(thread.last_message_at || thread.updated_at || thread.created_at)}
                        </span>
                      </span>
                      {attachment ? (
                        <span className="mt-1 shrink-0 text-dim" aria-hidden="true">
                          <ImageIcon size={14} />
                        </span>
                      ) : null}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <aside className="hairline min-w-0 rounded-md bg-raised/40 p-4 sm:p-5 lg:sticky lg:top-4 lg:self-start">
          {!selected ? (
            <div className="flex min-h-56 flex-col items-center justify-center gap-2 px-6 py-8 text-center">
              <p className="text-sm font-medium text-fg">{t('admin.feedback.selectTitle')}</p>
              <p className="max-w-xs text-xs leading-relaxed text-dim">{t('admin.feedback.selectBody')}</p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-base font-semibold text-fg">
                    {senderLabel(selected, t('admin.feedback.guest'))}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-dim/80">
                    {formatStamp(selected.created_at)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void toggleStatus()}
                  disabled={updatingStatus}
                  className={GHOST_BUTTON}
                >
                  {updatingStatus
                    ? t('admin.feedback.updatingStatus')
                    : selected.status === 'closed'
                      ? t('admin.feedback.reopenThread')
                      : t('admin.feedback.closeThread')}
                </button>
              </div>

              <div className="hairline max-h-[46dvh] space-y-3 overflow-y-auto rounded-md bg-base/30 p-3">
                {selected.messages.length === 0 ? (
                  <p className="py-4 text-center text-xs text-dim">{t('admin.feedback.noMessages')}</p>
                ) : (
                  selected.messages.map((message) => {
                    const fromAdmin = message.sender_role !== 'user'
                    const deleted = Boolean(message.deleted_at)
                    return (
                      <div key={message.id} className={`flex ${fromAdmin ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`max-w-[92%] min-w-0 rounded-xl px-3 py-2 text-xs leading-relaxed break-words sm:max-w-[85%] ${
                            fromAdmin
                              ? 'bg-accent/15 text-fg'
                              : 'hairline bg-raised text-fg'
                          }`}
                        >
                          <p
                            className={`mb-1 font-mono text-[9px] uppercase tracking-wider ${
                              fromAdmin ? 'text-accent/90' : 'text-dim'
                            }`}
                          >
                            {fromAdmin ? t('admin.feedback.senderAdmin') : t('admin.feedback.senderUser')} ·{' '}
                            {formatStamp(message.created_at)}
                          </p>
                          {deleted ? (
                            <p className="text-dim italic">{t('admin.feedback.deleted')}</p>
                          ) : (
                            <p className="whitespace-pre-wrap break-words">{message.body}</p>
                          )}
                          {!deleted && message.attachment && (
                            <AttachmentPreview
                              attachment={message.attachment}
                              onOpen={(src, name) => setLightbox({ src, name })}
                            />
                          )}
                        </div>
                      </div>
                    )
                  })
                )}
              </div>

              <form onSubmit={(event) => void onReply(event)} className="space-y-2">
                <textarea
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  rows={3}
                  maxLength={2000}
                  placeholder={t('admin.feedback.replyPlaceholder')}
                  aria-label={t('admin.feedback.replyPlaceholder')}
                  className={`${INPUT} resize-y`}
                />
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button type="submit" disabled={sending || !draft.trim()} className={PRIMARY_BUTTON}>
                    {sending ? t('admin.feedback.sending') : t('admin.feedback.send')}
                  </button>
                </div>
              </form>
            </div>
          )}
        </aside>
      </div>

      {lightbox && <Lightbox src={lightbox.src} name={lightbox.name} onClose={() => setLightbox(null)} />}
    </div>
  )
}
