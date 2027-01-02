import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon } from '@/components/icons'
import { ImageIcon, PlusIcon } from '@/components/icons-extra'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useExitPresence } from '@/hooks/useExitPresence'
import { useT, type TKey } from '@/lib/i18n'
import { blobToDataUrl, resizeCoverImage } from '@/services/audioMeta'
import { createGroup, GroupCreateError, type ChatGroup, type GroupCreateErrorCode } from '@/services/groups'
import type { FriendshipEntry } from '@/services/friends'
import type { ChatPartner } from '@/lib/chatPartners'

interface CreateGroupDialogProps {
  selfId: string
  /** Confirmed friends only (the caller passes the accepted friendship list). */
  friends: FriendshipEntry[]
  onClose: () => void
  onCreated: (group: ChatGroup) => void
}

function friendPartner(entry: FriendshipEntry): ChatPartner {
  if (entry.profile) {
    const handle = entry.profile.username?.trim() ?? ''
    const name = entry.profile.displayName?.trim() || handle || 'Listener'
    return {
      id: entry.userId,
      name,
      handle,
      avatarUrl: entry.profile.avatarUrl,
      premium: entry.profile.premiumUntil != null && entry.profile.premiumUntil > Date.now(),
      badge: entry.profile.badge ?? null,
    }
  }
  return { id: entry.userId, name: 'Listener', handle: '', avatarUrl: null, premium: false, badge: null }
}

const MAX_AVATAR_BYTES = 8 * 1024 * 1024
const ALLOWED_AVATAR_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

const CREATE_ERROR_KEYS: Record<GroupCreateErrorCode, TKey> = {
  not_signed_in: 'chat.groups.errSignIn',
  invalid_name: 'chat.groups.errName',
  invalid_description: 'chat.groups.errDescription',
  invalid_avatar: 'chat.groups.errAvatar',
  permission: 'chat.groups.errPermission',
  members: 'chat.groups.errMembers',
  load_failed: 'chat.groups.createFailed',
  unknown: 'chat.groups.createFailed',
}

/** Create-group modal: name + optional avatar/description + members picked strictly from friends. */
export function CreateGroupDialog({ selfId, friends, onClose, onCreated }: CreateGroupDialogProps) {
  const t = useT()
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const aliveRef = useRef(true)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [avatar, setAvatar] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<TKey | null>(null)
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
      if (event.key === 'Escape' && !busy) requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, requestClose])

  const onPickAvatar = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
      setError('chat.wallpaperUnsupported')
      return
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setError('chat.wallpaperTooLarge')
      return
    }
    try {
      const resized = await resizeCoverImage(file, 400)
      const dataUrl = resized ? await blobToDataUrl(resized) : null
      if (aliveRef.current && dataUrl) {
        setAvatar(dataUrl)
        setError(null)
      }
    } catch {
      if (aliveRef.current) setError('chat.wallpaperImageError')
    }
  }

  const toggleMember = (userId: string) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(userId)) next.delete(userId)
      else next.add(userId)
      return next
    })
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    const trimmed = name.trim()
    if (!trimmed || trimmed.length > 80) {
      setError('chat.groups.errName')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const created = await createGroup(selfId, {
        name: trimmed,
        description,
        avatar,
        memberIds: [...selected],
      })
      if (aliveRef.current) onCreated(created)
    } catch (err) {
      if (aliveRef.current) {
        setError(err instanceof GroupCreateError ? CREATE_ERROR_KEYS[err.code] : 'chat.groups.createFailed')
      }
    } finally {
      if (aliveRef.current) setBusy(false)
    }
  }

  return createPortal(
    <div
      ref={dialogRef}
      className="stage-backdrop fixed inset-0 z-[140] flex items-center justify-center p-3 sm:p-4"
      data-closing={closing ? 'true' : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) requestClose()
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onSubmit={(event) => void submit(event)}
        className="stage-shell flex max-h-[min(90dvh,720px)] w-full min-w-0 max-w-md flex-col overflow-hidden rounded-3xl text-fg"
      >
        <div className="flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-line/60 px-4 py-3.5">
          <h2 id={titleId} className="min-w-0 truncate text-sm font-semibold tracking-tight text-fg">
            {t('chat.groups.newTitle')}
          </h2>
          <button
            type="button"
            onClick={() => !busy && requestClose()}
            disabled={busy}
            aria-label={t('chat.cancel')}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:h-9 sm:w-9"
          >
            <CloseIcon size={17} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-4">
          <div className="flex min-w-0 items-center gap-3">
            <ProfileAvatar
              name={name.trim() || 'G'}
              avatarUrl={avatar}
              className="h-14 w-14 shrink-0 rounded-2xl text-base ring-1 ring-line"
              iconSize={20}
            />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-dim">{t('chat.groups.avatar')}</span>
              <div className="flex min-w-0 flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={busy}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line/70 bg-fg/[0.03] px-3 text-[11px] font-medium text-fg transition-colors hover:bg-fg/[0.06] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
                >
                  <ImageIcon size={14} />
                  {t('chat.groups.avatarPick')}
                </button>
                {avatar && (
                  <button
                    type="button"
                    onClick={() => setAvatar(null)}
                    disabled={busy}
                    className="inline-flex min-h-11 items-center rounded-full border border-line/70 px-3 text-[11px] text-dim transition-colors hover:text-fg disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
                  >
                    {t('chat.groups.avatarRemove')}
                  </button>
                )}
              </div>
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => void onPickAvatar(event)} />
            </div>
          </div>

          <label className="mt-4 block min-w-0">
            <span className="mb-1 block text-[11px] font-medium text-dim">{t('chat.groups.name')}</span>
            <input
              autoFocus
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t('chat.groups.namePlaceholder')}
              maxLength={80}
              disabled={busy}
              className="h-11 w-full min-w-0 rounded-xl border border-line/70 bg-base/60 px-3 text-base text-fg placeholder:text-dim transition-[border-color,box-shadow] focus:border-accent/50 focus:ring-2 focus:ring-accent/20 focus:outline-none disabled:opacity-60 sm:text-xs"
            />
          </label>

          <label className="mt-3 block min-w-0">
            <span className="mb-1 block text-[11px] font-medium text-dim">{t('chat.groups.description')}</span>
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t('chat.groups.descriptionPlaceholder')}
              maxLength={240}
              rows={2}
              disabled={busy}
              className="w-full min-w-0 resize-none rounded-xl border border-line/70 bg-base/60 px-3 py-2.5 text-base text-fg placeholder:text-dim transition-[border-color,box-shadow] focus:border-accent/50 focus:ring-2 focus:ring-accent/20 focus:outline-none disabled:opacity-60 sm:text-xs"
            />
          </label>

          <div className="mt-4 min-w-0">
            <div className="mb-1 flex min-w-0 items-baseline justify-between gap-2">
              <span className="text-[11px] font-medium text-fg">{t('chat.groups.pickMembers')}</span>
              <span className="shrink-0 text-[10px] text-dim">{selected.size}</span>
            </div>
            <p className="mb-2 break-words text-[10px] leading-relaxed text-dim">{t('chat.groups.pickMembersHint')}</p>
            {friends.length === 0 ? (
              <p className="break-words rounded-xl border border-dashed border-line/70 px-3 py-3 text-[11px] leading-relaxed text-dim">
                {t('chat.groups.noFriendsToAdd')}
              </p>
            ) : (
              <ul className="flex max-h-56 min-w-0 flex-col gap-1 overflow-x-hidden overflow-y-auto overscroll-contain pr-0.5">
                {friends.map((entry) => {
                  const partner = friendPartner(entry)
                  const checked = selected.has(entry.userId)
                  return (
                    <li key={entry.id} className="min-w-0">
                      <label
                        className={`flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border px-2.5 py-1.5 transition-colors motion-reduce:transition-none ${
                          checked ? 'border-accent/40 bg-accent/[0.08]' : 'border-line/60 bg-fg/[0.02] hover:bg-fg/[0.04]'
                        } ${busy ? 'cursor-not-allowed opacity-60' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleMember(entry.userId)}
                          disabled={busy}
                          className="h-4 w-4 shrink-0 accent-[var(--accent)]"
                        />
                        <ProfileAvatar name={partner.name} avatarUrl={partner.avatarUrl} className="h-8 w-8 shrink-0 rounded-full text-[11px] ring-1 ring-line" iconSize={13} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-fg">{partner.name}</span>
                          {partner.handle && <span className="block truncate font-mono text-[10px] text-dim">@{partner.handle}</span>}
                        </span>
                      </label>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          {error && (
            <p role="alert" className="mt-3 break-words rounded-xl border border-red-400/35 bg-red-500/[0.08] px-3 py-2 text-[11px] leading-relaxed text-red-400">
              {t(error)}
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-line/60 px-4 py-3">
          <button
            type="button"
            onClick={() => !busy && requestClose()}
            disabled={busy}
            className="min-h-11 rounded-full border border-line/70 px-4 text-[11px] font-medium text-dim transition-colors hover:text-fg disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
          >
            {t('chat.cancel')}
          </button>
          <button
            type="submit"
            disabled={busy || name.trim().length === 0}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-accent px-4 text-[11px] font-semibold text-on-accent transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
          >
            <PlusIcon size={14} />
            {busy ? t('common.loading') : t('chat.groups.create')}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
