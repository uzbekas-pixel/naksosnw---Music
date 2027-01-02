import { useCallback, useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon, TrashIcon } from '@/components/icons'
import { CheckIcon, ImageIcon, PlusIcon } from '@/components/icons-extra'
import { ConfirmDialog } from '@/components/chat/ConfirmDialog'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useExitPresence } from '@/hooks/useExitPresence'
import { useT, type TKey } from '@/lib/i18n'
import { blobToDataUrl, resizeCoverImage } from '@/services/audioMeta'
import { fetchFriendsSnapshot, type FriendshipEntry } from '@/services/friends'
import {
  addGroupMember,
  deleteGroup,
  fetchGroupById,
  leaveGroup,
  removeGroupMember,
  setGroupMemberMuted,
  setGroupMemberRole,
  updateGroup,
  type ChatGroup,
  type GroupMember,
  type GroupPlaybackMode,
} from '@/services/groups'

interface GroupInfoPanelProps {
  selfId: string
  group: ChatGroup
  callJoined: boolean
  onMuteMember: (userId: string) => void
  onEndCall: () => void
  onGroupChange: (group: ChatGroup) => void
  onClose: () => void
  onExit: (reason: 'left' | 'deleted') => void
  onNotice: (key: TKey, params?: Record<string, string>) => void
}

const MAX_AVATAR_BYTES = 8 * 1024 * 1024
const ALLOWED_AVATAR_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

function friendName(entry: FriendshipEntry): string {
  return entry.profile?.displayName?.trim() || entry.profile?.username?.trim() || 'Listener'
}

/** Dedicated group info/settings panel: details, playback mode, members, call controls, lifecycle. */
export function GroupInfoPanel({
  selfId,
  group,
  callJoined,
  onMuteMember,
  onEndCall,
  onGroupChange,
  onClose,
  onExit,
  onNotice,
}: GroupInfoPanelProps) {
  const t = useT()
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const aliveRef = useRef(true)
  const { closing, requestClose } = useExitPresence(onClose)
  useDialogFocus(true, dialogRef)

  const me = group.members.find((member) => member.userId === selfId)
  const isOwner = me?.role === 'owner' || group.ownerId === selfId
  const canAdmin = isOwner || me?.role === 'admin'

  const [name, setName] = useState(group.name)
  const [description, setDescription] = useState(group.description ?? '')
  const [avatar, setAvatar] = useState<string | null>(group.avatar)
  const [detailsBusy, setDetailsBusy] = useState(false)
  const [detailsError, setDetailsError] = useState<TKey | null>(null)
  const [playbackBusy, setPlaybackBusy] = useState(false)
  const [playbackError, setPlaybackError] = useState<TKey | null>(null)
  const [friends, setFriends] = useState<FriendshipEntry[]>([])
  const [friendsLoaded, setFriendsLoaded] = useState(false)
  const [memberBusy, setMemberBusy] = useState<string | null>(null)
  const [memberError, setMemberError] = useState<TKey | null>(null)
  const [kickTarget, setKickTarget] = useState<GroupMember | null>(null)
  const [kickBusy, setKickBusy] = useState(false)
  const [kickError, setKickError] = useState<TKey | null>(null)
  const [lifecycleConfirm, setLifecycleConfirm] = useState<'leave' | 'delete' | null>(null)
  const [lifecycleBusy, setLifecycleBusy] = useState(false)
  const [lifecycleError, setLifecycleError] = useState<TKey | null>(null)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  // Sync the edit form when the group metadata changes (for example after another admin's edit).
  const detailKey = `${group.id}|${group.name}|${group.description ?? ''}|${group.avatar ?? ''}`
  const [syncedDetailKey, setSyncedDetailKey] = useState(detailKey)
  if (syncedDetailKey !== detailKey) {
    setSyncedDetailKey(detailKey)
    setName(group.name)
    setDescription(group.description ?? '')
    setAvatar(group.avatar)
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !kickTarget && !lifecycleConfirm && !detailsBusy && !playbackBusy) requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [detailsBusy, kickTarget, lifecycleConfirm, playbackBusy, requestClose])

  const loadFriends = useCallback(async () => {
    try {
      const snapshot = await fetchFriendsSnapshot(selfId)
      if (aliveRef.current) setFriends(snapshot.friends)
    } catch {
      if (aliveRef.current) setFriends([])
    } finally {
      if (aliveRef.current) setFriendsLoaded(true)
    }
  }, [selfId])

  useEffect(() => {
    if (!canAdmin) return
    const timer = window.setTimeout(() => {
      void loadFriends()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [canAdmin, loadFriends])

  const refreshGroup = useCallback(async () => {
    const fresh = await fetchGroupById(group.id)
    if (!aliveRef.current) return
    if (fresh) onGroupChange(fresh)
  }, [group.id, onGroupChange])

  const onPickAvatar = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!ALLOWED_AVATAR_TYPES.has(file.type)) {
      setDetailsError('chat.wallpaperUnsupported')
      return
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setDetailsError('chat.wallpaperTooLarge')
      return
    }
    try {
      const resized = await resizeCoverImage(file, 400)
      const dataUrl = resized ? await blobToDataUrl(resized) : null
      if (aliveRef.current && dataUrl) {
        setAvatar(dataUrl)
        setDetailsError(null)
      }
    } catch {
      if (aliveRef.current) setDetailsError('chat.wallpaperImageError')
    }
  }

  const saveDetails = async (event: FormEvent) => {
    event.preventDefault()
    if (detailsBusy || !canAdmin) return
    const trimmed = name.trim()
    if (!trimmed) {
      setDetailsError('chat.groups.saveFailed')
      return
    }
    setDetailsBusy(true)
    setDetailsError(null)
    try {
      await updateGroup(group.id, { name: trimmed, description, avatar })
      await refreshGroup()
      if (aliveRef.current) onNotice('chat.groups.saved')
    } catch {
      if (aliveRef.current) setDetailsError('chat.groups.saveFailed')
    } finally {
      if (aliveRef.current) setDetailsBusy(false)
    }
  }

  const setPlayback = async (mode: GroupPlaybackMode) => {
    if (playbackBusy || !canAdmin || mode === group.playbackMode) return
    setPlaybackBusy(true)
    setPlaybackError(null)
    try {
      await updateGroup(group.id, { playbackMode: mode })
      await refreshGroup()
    } catch {
      if (aliveRef.current) setPlaybackError('chat.groups.playbackFailed')
      await refreshGroup().catch(() => undefined)
    } finally {
      if (aliveRef.current) setPlaybackBusy(false)
    }
  }

  const addFriend = async (entry: FriendshipEntry) => {
    if (memberBusy) return
    const key = `add:${entry.userId}`
    setMemberBusy(key)
    setMemberError(null)
    try {
      await addGroupMember(group.id, entry.userId)
      await refreshGroup()
      if (aliveRef.current) onNotice('chat.groups.memberAdded', { name: friendName(entry) })
    } catch {
      if (aliveRef.current) setMemberError('chat.groups.memberAddFailed')
      await refreshGroup().catch(() => undefined)
    } finally {
      if (aliveRef.current) setMemberBusy(null)
    }
  }

  const toggleRole = async (member: GroupMember) => {
    if (memberBusy) return
    const nextRole = member.role === 'admin' ? 'member' : 'admin'
    setMemberBusy(`role:${member.userId}`)
    setMemberError(null)
    try {
      await setGroupMemberRole(group.id, member.userId, nextRole)
      await refreshGroup()
    } catch {
      if (aliveRef.current) setMemberError('chat.groups.roleFailed')
      await refreshGroup().catch(() => undefined)
    } finally {
      if (aliveRef.current) setMemberBusy(null)
    }
  }

  const toggleMute = async (member: GroupMember) => {
    if (memberBusy) return
    const nextMuted = !member.muted
    setMemberBusy(`mute:${member.userId}`)
    setMemberError(null)
    try {
      await setGroupMemberMuted(group.id, member.userId, nextMuted)
      if (nextMuted && callJoined) onMuteMember(member.userId)
      await refreshGroup()
    } catch {
      if (aliveRef.current) setMemberError('chat.groups.muteFailed')
      await refreshGroup().catch(() => undefined)
    } finally {
      if (aliveRef.current) setMemberBusy(null)
    }
  }

  const confirmKick = async () => {
    if (!kickTarget || kickBusy) return
    setKickBusy(true)
    setKickError(null)
    try {
      await removeGroupMember(group.id, kickTarget.userId)
      if (!aliveRef.current) return
      await refreshGroup().catch(() => undefined)
      setKickTarget(null)
    } catch {
      if (aliveRef.current) setKickError('chat.groups.kickFailed')
      await refreshGroup().catch(() => undefined)
    } finally {
      if (aliveRef.current) setKickBusy(false)
    }
  }

  const confirmLifecycle = async () => {
    if (!lifecycleConfirm || lifecycleBusy) return
    setLifecycleBusy(true)
    setLifecycleError(null)
    try {
      if (lifecycleConfirm === 'delete') await deleteGroup(group.id)
      else await leaveGroup(group.id, selfId)
      if (!aliveRef.current) return
      onExit(lifecycleConfirm === 'delete' ? 'deleted' : 'left')
      setLifecycleConfirm(null)
    } catch {
      if (aliveRef.current) {
        setLifecycleError(lifecycleConfirm === 'delete' ? 'chat.groups.deleteFailed' : 'chat.groups.leaveFailed')
      }
    } finally {
      if (aliveRef.current) setLifecycleBusy(false)
    }
  }

  const friendsNotInGroup = friends.filter((entry) => !group.members.some((m) => m.userId === entry.userId))

  return createPortal(
    <>
      <div
        ref={dialogRef}
        className="fixed inset-0 z-[120] flex items-stretch justify-end bg-black/55 backdrop-blur-sm sm:items-center sm:p-4"
        data-closing={closing ? 'true' : undefined}
        onClick={(event) => {
          if (event.target === event.currentTarget && !detailsBusy && !playbackBusy) requestClose()
        }}
      >
        <aside
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className="stage-shell flex h-[100dvh] w-full min-w-0 max-w-md flex-col overflow-hidden rounded-none text-fg sm:my-auto sm:h-[min(90dvh,780px)] sm:rounded-3xl"
        >
          <div className="flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-line/60 px-4 py-3.5">
            <h2 id={titleId} className="min-w-0 truncate text-sm font-semibold tracking-tight text-fg">
              {t('chat.groups.panel')}
            </h2>
            <button
              type="button"
              onClick={() => requestClose()}
              aria-label={t('chat.cancel')}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:h-9 sm:w-9"
            >
              <CloseIcon size={17} />
            </button>
          </div>

          <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-4 [padding-bottom:calc(env(safe-area-inset-bottom)+1rem)]">
            {/* Group details */}
            <section className="min-w-0">
              <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">
                {t('chat.groups.detailsSection')}
              </h3>
              <form onSubmit={(event) => void saveDetails(event)} className="min-w-0 rounded-2xl border border-line/60 bg-fg/[0.025] p-3">
                <div className="flex min-w-0 items-center gap-3">
                  <ProfileAvatar
                    name={name.trim() || group.name}
                    avatarUrl={avatar}
                    className="h-14 w-14 shrink-0 rounded-2xl text-base ring-1 ring-line"
                    iconSize={20}
                  />
                  {canAdmin && (
                    <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => fileRef.current?.click()}
                        disabled={detailsBusy}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line/70 bg-fg/[0.03] px-3 text-[11px] font-medium text-fg transition-colors hover:bg-fg/[0.06] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
                      >
                        <ImageIcon size={14} />
                        {t('chat.groups.avatarPick')}
                      </button>
                      {avatar && (
                        <button
                          type="button"
                          onClick={() => setAvatar(null)}
                          disabled={detailsBusy}
                          className="inline-flex min-h-11 items-center rounded-full border border-line/70 px-3 text-[11px] text-dim transition-colors hover:text-fg disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
                        >
                          {t('chat.groups.avatarRemove')}
                        </button>
                      )}
                      <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => void onPickAvatar(event)} />
                    </div>
                  )}
                </div>
                <label className="mt-3 block min-w-0">
                  <span className="mb-1 block text-[11px] font-medium text-dim">{t('chat.groups.name')}</span>
                  <input
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={80}
                    readOnly={!canAdmin}
                    disabled={detailsBusy}
                    className="h-11 w-full min-w-0 rounded-xl border border-line/70 bg-base/60 px-3 text-base text-fg transition-[border-color,box-shadow] focus:border-accent/50 focus:ring-2 focus:ring-accent/20 focus:outline-none read-only:opacity-70 disabled:opacity-60 sm:text-xs"
                  />
                </label>
                <label className="mt-3 block min-w-0">
                  <span className="mb-1 block text-[11px] font-medium text-dim">{t('chat.groups.description')}</span>
                  <textarea
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                    maxLength={240}
                    rows={2}
                    readOnly={!canAdmin}
                    disabled={detailsBusy}
                    placeholder={t('chat.groups.descriptionPlaceholder')}
                    className="w-full min-w-0 resize-none rounded-xl border border-line/70 bg-base/60 px-3 py-2.5 text-base text-fg placeholder:text-dim transition-[border-color,box-shadow] focus:border-accent/50 focus:ring-2 focus:ring-accent/20 focus:outline-none read-only:opacity-70 disabled:opacity-60 sm:text-xs"
                  />
                </label>
                {detailsError && (
                  <p role="alert" className="mt-2 break-words text-[11px] leading-relaxed text-red-400">{t(detailsError)}</p>
                )}
                {canAdmin && (
                  <div className="mt-3 flex justify-end">
                    <button
                      type="submit"
                      disabled={detailsBusy}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-accent px-4 text-[11px] font-semibold text-on-accent transition-opacity hover:opacity-90 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
                    >
                      <CheckIcon size={14} />
                      {detailsBusy ? t('common.loading') : t('action.save')}
                    </button>
                  </div>
                )}
              </form>
            </section>

            {/* Playback permission */}
            {canAdmin && (
              <section className="mt-4 min-w-0">
                <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">
                  {t('chat.groups.playbackSection')}
                </h3>
                <div className="min-w-0 rounded-2xl border border-line/60 bg-fg/[0.025] p-3">
                  <p className="break-words text-[11px] font-medium text-fg">{t('chat.groups.playbackMode')}</p>
                  <div className="mt-2 flex min-w-0 flex-col gap-1.5" role="radiogroup" aria-label={t('chat.groups.playbackMode')}>
                    {(['everyone', 'admins'] as const).map((mode) => {
                      const active = group.playbackMode === mode
                      return (
                        <button
                          key={mode}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={playbackBusy}
                          onClick={() => void setPlayback(mode)}
                          className={`flex min-h-11 min-w-0 items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-[11px] leading-relaxed transition-colors motion-reduce:transition-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-10 ${
                            active ? 'border-accent/45 bg-accent/[0.09] text-fg' : 'border-line/60 text-dim hover:bg-fg/[0.04] hover:text-fg'
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border ${active ? 'border-accent bg-accent' : 'border-line-strong'}`}
                          >
                            {active && <span className="h-1.5 w-1.5 rounded-full bg-on-accent" />}
                          </span>
                          <span className="min-w-0 break-words">
                            {t(mode === 'everyone' ? 'chat.groups.playbackEveryone' : 'chat.groups.playbackAdmins')}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                  {playbackError && (
                    <p role="alert" className="mt-2 break-words text-[11px] leading-relaxed text-red-400">{t(playbackError)}</p>
                  )}
                </div>
              </section>
            )}

            {/* Voice call admin controls */}
            {canAdmin && (
              <section className="mt-4 min-w-0">
                <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">
                  {t('chat.groups.callsSection')}
                </h3>
                <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-2xl border border-line/60 bg-fg/[0.025] p-3">
                  <p className="min-w-0 flex-1 break-words text-[11px] leading-relaxed text-dim">
                    {t('chat.groups.callAdminHint')}
                  </p>
                  <button
                    type="button"
                    disabled={!callJoined}
                    onClick={onEndCall}
                    className="inline-flex min-h-11 items-center rounded-full border border-red-400/40 bg-red-500/[0.08] px-3 text-[11px] font-semibold text-red-400 transition-colors hover:bg-red-500/[0.15] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
                  >
                    {t('chat.groups.callEndAll')}
                  </button>
                </div>
              </section>
            )}

            {/* Members */}
            <section className="mt-4 min-w-0">
              <h3 className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-dim">
                {t('chat.groups.membersSection')} · {group.members.length}
              </h3>
              {memberError && (
                <p role="alert" className="mb-2 break-words rounded-xl border border-red-400/35 bg-red-500/[0.08] px-3 py-2 text-[11px] leading-relaxed text-red-400">
                  {t(memberError)}
                </p>
              )}
              <ul className="flex min-w-0 flex-col gap-1.5">
                {group.members.map((member) => {
                  const isSelf = member.userId === selfId
                  const roleKey: TKey = member.role === 'owner' ? 'chat.groups.owner' : member.role === 'admin' ? 'chat.groups.admin' : 'chat.groups.member'
                  const canManage = canAdmin && member.role !== 'owner' && !isSelf
                  const busy = memberBusy !== null && memberBusy.endsWith(member.userId)
                  return (
                    <li key={member.userId} className="min-w-0 rounded-2xl border border-line/60 bg-fg/[0.025] p-2.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <ProfileAvatar name={member.name} avatarUrl={member.avatarUrl} className="h-9 w-9 shrink-0 rounded-full text-xs ring-1 ring-line" iconSize={14} />
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="min-w-0 truncate text-xs font-medium text-fg">{member.name}</span>
                            {isSelf && <span className="shrink-0 text-[10px] text-dim">({t('chat.groups.you')})</span>}
                          </span>
                          <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 text-[10px] text-dim">
                            <span className="rounded-full border border-line/70 px-1.5 py-0.5">{t(roleKey)}</span>
                            {member.handle && <span className="truncate font-mono">@{member.handle}</span>}
                            {member.muted && <span className="text-red-400">{t('chat.groups.muteInCall')}</span>}
                          </span>
                        </span>
                      </div>
                      {canManage && (
                        <div className="mt-2 flex min-w-0 flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={busy || memberBusy !== null}
                            onClick={() => void toggleRole(member)}
                            className="min-h-11 min-w-0 flex-1 rounded-xl border border-line/70 px-2 text-[10px] font-medium text-fg transition-colors hover:bg-fg/[0.05] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
                          >
                            {member.role === 'admin' ? t('chat.groups.demote') : t('chat.groups.promote')}
                          </button>
                          <button
                            type="button"
                            disabled={busy || memberBusy !== null || !callJoined}
                            onClick={() => void toggleMute(member)}
                            title={callJoined ? undefined : t('chat.groups.callJoin')}
                            className="min-h-11 min-w-0 flex-1 rounded-xl border border-line/70 px-2 text-[10px] font-medium text-fg transition-colors hover:bg-fg/[0.05] disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
                          >
                            {member.muted ? t('chat.groups.unmuteInCall') : t('chat.groups.muteInCall')}
                          </button>
                          <button
                            type="button"
                            disabled={busy || memberBusy !== null}
                            onClick={() => {
                              setKickError(null)
                              setKickTarget(member)
                            }}
                            aria-label={`${t('chat.groups.kick')} — ${member.name}`}
                            title={t('chat.groups.kick')}
                            className="grid min-h-11 min-w-11 place-items-center rounded-xl border border-line/70 text-dim transition-colors hover:border-red-400/40 hover:text-red-400 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9 sm:min-w-9"
                          >
                            <TrashIcon size={14} />
                          </button>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>

              {canAdmin && (
                <div className="mt-3 min-w-0 rounded-2xl border border-line/60 bg-fg/[0.025] p-3">
                  <p className="mb-2 text-[11px] font-medium text-fg">{t('chat.groups.addMember')}</p>
                  {!friendsLoaded ? (
                    <p className="text-[11px] text-dim">{t('common.loading')}</p>
                  ) : friendsNotInGroup.length === 0 ? (
                    <p className="break-words text-[11px] leading-relaxed text-dim">{t('chat.groups.noMoreFriends')}</p>
                  ) : (
                    <ul className="flex min-w-0 flex-col gap-1">
                      {friendsNotInGroup.map((entry) => {
                        const key = `add:${entry.userId}`
                        const busy = memberBusy === key
                        const name = friendName(entry)
                        return (
                          <li key={entry.id} className="flex min-w-0 items-center gap-2 rounded-xl px-1 py-1">
                            <ProfileAvatar name={name} avatarUrl={entry.profile?.avatarUrl ?? null} className="h-8 w-8 shrink-0 rounded-full text-[11px] ring-1 ring-line" iconSize={13} />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-fg">{name}</span>
                              {entry.profile?.username && <span className="block truncate font-mono text-[10px] text-dim">@{entry.profile.username}</span>}
                            </span>
                            <button
                              type="button"
                              disabled={memberBusy !== null}
                              onClick={() => void addFriend(entry)}
                              className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full bg-accent/15 px-3 text-[11px] font-semibold text-accent transition-colors hover:bg-accent/25 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-9"
                            >
                              <PlusIcon size={13} />
                              {busy ? t('common.loading') : t('chat.groups.addMember')}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              )}
            </section>

            {/* Lifecycle */}
            <section className="mt-4 min-w-0 border-t border-line/60 pt-4">
              {isOwner ? (
                <button
                  type="button"
                  onClick={() => {
                    setLifecycleError(null)
                    setLifecycleConfirm('delete')
                  }}
                  className="flex min-h-11 w-full min-w-0 items-center justify-center rounded-2xl border border-red-400/40 bg-red-500/[0.08] px-4 text-xs font-semibold text-red-400 transition-colors hover:bg-red-500/[0.15] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                >
                  {t('chat.groups.delete')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setLifecycleError(null)
                    setLifecycleConfirm('leave')
                  }}
                  className="flex min-h-11 w-full min-w-0 items-center justify-center rounded-2xl border border-line/70 px-4 text-xs font-semibold text-fg transition-colors hover:border-red-400/40 hover:text-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                >
                  {t('chat.groups.leave')}
                </button>
              )}
            </section>
          </div>
        </aside>
      </div>

      {kickTarget && (
        <ConfirmDialog
          title={t('chat.groups.kickConfirmTitle')}
          body={t('chat.groups.kickConfirmBody', { name: kickTarget.name })}
          confirmLabel={t('chat.groups.kick')}
          busy={kickBusy}
          error={kickError ? t(kickError) : null}
          onConfirm={() => void confirmKick()}
          onCancel={() => {
            if (!kickBusy) {
              setKickTarget(null)
              setKickError(null)
            }
          }}
        />
      )}
      {lifecycleConfirm && (
        <ConfirmDialog
          title={t(lifecycleConfirm === 'delete' ? 'chat.groups.deleteConfirmTitle' : 'chat.groups.leaveConfirmTitle')}
          body={t(lifecycleConfirm === 'delete' ? 'chat.groups.deleteConfirmBody' : 'chat.groups.leaveConfirmBody', { name: group.name })}
          confirmLabel={t(lifecycleConfirm === 'delete' ? 'chat.groups.delete' : 'chat.groups.leave')}
          busy={lifecycleBusy}
          error={lifecycleError ? t(lifecycleError) : null}
          onConfirm={() => void confirmLifecycle()}
          onCancel={() => {
            if (!lifecycleBusy) {
              setLifecycleConfirm(null)
              setLifecycleError(null)
            }
          }}
        />
      )}
    </>,
    document.body,
  )
}
