import { useCallback, useEffect, useId, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon, MicIcon, PauseIcon, PlayIcon, TrashIcon } from '@/components/icons'
import { ArrowUpRightIcon, BackIcon, CheckIcon, ImageIcon, LinkIcon, MoreVerticalIcon, PaletteIcon, PencilIcon, PlusIcon, UserIcon } from '@/components/icons-extra'
import { ConfirmDialog } from '@/components/chat/ConfirmDialog'
import { ImageLightbox } from '@/components/chat/ImageLightbox'
import { VoiceWaveform } from '@/components/chat/VoiceWaveform'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useExitPresence } from '@/hooks/useExitPresence'
import { formatTime } from '@/lib/format'
import { useT, type TKey } from '@/lib/i18n'
import { supabase } from '@/lib/supabase'
import { blobToDataUrl, resizeCoverImage } from '@/services/audioMeta'
import { CHAT_PRESENCE_TTL_MS, fetchPresence } from '@/services/chat'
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
import { useChat, type ChatMessage, type PartnerPresence } from '@/store/chat'

interface GroupInfoPanelProps {
  selfId: string
  group: ChatGroup
  messages: ChatMessage[]
  callJoined: boolean
  onMuteMember: (userId: string) => void
  onEndCall: () => void
  onGroupChange: (group: ChatGroup) => void
  onClose: () => void
  onOpenWallpaper: () => void
  onExit: (reason: 'left' | 'deleted') => void
  onNotice: (key: TKey, params?: Record<string, string>) => void
}

type GroupTab = 'members' | 'photos' | 'links' | 'voice'

const TABS: readonly GroupTab[] = ['members', 'photos', 'links', 'voice']

const MAX_AVATAR_BYTES = 8 * 1024 * 1024
const ALLOWED_AVATAR_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const URL_PATTERN = /https?:\/\/[^\s<>"']+/g

function friendName(entry: FriendshipEntry): string {
  return entry.profile?.displayName?.trim() || entry.profile?.username?.trim() || 'Listener'
}

function cleanUrl(raw: string): string {
  return raw.replace(/[.,;:!?)\]}]+$/, '')
}

function safeHttpUrl(raw: string): string | null {
  try {
    const url = new URL(raw)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function clockText(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

function dayText(ts: number): string {
  try {
    return new Date(ts).toLocaleDateString([], { day: '2-digit', month: 'short' })
  } catch {
    return ''
  }
}

/** Group profile view: hero, members/photos/links/voice tabs and a separate edit/settings sub-view. */
export function GroupInfoPanel({
  selfId,
  group,
  messages,
  callJoined,
  onMuteMember,
  onEndCall,
  onGroupChange,
  onClose,
  onOpenWallpaper,
  onExit,
  onNotice,
}: GroupInfoPanelProps) {
  const t = useT()
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const voiceAudioRef = useRef<HTMLAudioElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuBtnRef = useRef<HTMLButtonElement>(null)
  const aliveRef = useRef(true)
  const { closing, requestClose } = useExitPresence(onClose)
  useDialogFocus(true, dialogRef)

  const me = group.members.find((member) => member.userId === selfId)
  const isOwner = me?.role === 'owner' || group.ownerId === selfId
  const canAdmin = isOwner || me?.role === 'admin'

  const [tab, setTab] = useState<GroupTab>('members')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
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
  const [presence, setPresence] = useState<Record<string, PartnerPresence>>(() => useChat.getState().presence)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [preview, setPreview] = useState<string | null>(null)
  const [voicePlaying, setVoicePlaying] = useState<string | null>(null)
  const [voiceTime, setVoiceTime] = useState(0)

  const memberIds = useMemo(() => group.members.map((member) => member.userId), [group.members])

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  // Live presence for the member list, shared with the direct-chat presence store.
  useEffect(() => {
    let disposed = false
    const refresh = () => {
      if (memberIds.length === 0) return
      void fetchPresence(memberIds)
        .then((map) => {
          if (disposed) return
          setPresence((prev) => ({ ...prev, ...map }))
          for (const [id, entry] of Object.entries(map)) useChat.getState().setPresence(id, entry)
        })
        .catch(() => undefined)
    }
    refresh()
    const timer = window.setInterval(() => {
      if (disposed) return
      setNowTick(Date.now())
      refresh()
    }, 20_000)
    const client = supabase
    let channel: ReturnType<NonNullable<typeof client>['channel']> | null = null
    if (client) {
      channel = client
        .channel(`group-info:${group.id}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_presence' }, refresh)
        .subscribe()
    }
    return () => {
      disposed = true
      window.clearInterval(timer)
      if (client && channel) void client.removeChannel(channel).catch(() => undefined)
    }
  }, [group.id, memberIds])

  const isOnline = useCallback(
    (userId: string): boolean => {
      if (userId === selfId) return true
      const entry = presence[userId]
      return Boolean(entry?.online) && nowTick - (entry?.lastSeenAt ?? 0) < CHAT_PRESENCE_TTL_MS
    },
    [nowTick, presence, selfId],
  )

  const onlineCount = useMemo(
    () => group.members.filter((member) => isOnline(member.userId)).length,
    [group.members, isOnline],
  )

  const photos = useMemo(() => messages.filter((message) => typeof message.image === 'string'), [messages])

  const links = useMemo(() => {
    const out: { key: string; url: string }[] = []
    for (const message of messages) {
      const raw = message.text ?? ''
      for (const match of raw.match(URL_PATTERN) ?? []) {
        const url = safeHttpUrl(cleanUrl(match))
        if (url && !out.some((item) => item.url === url)) out.push({ key: `${message.id}-${out.length}`, url })
      }
    }
    return out
  }, [messages])

  const voices = useMemo(() => messages.filter((message) => Boolean(message.voice)), [messages])

  const tabCounts: Record<GroupTab, number> = {
    members: group.members.length,
    photos: photos.length,
    links: links.length,
    voice: voices.length,
  }

  const memberName = useCallback(
    (userId: string | undefined): string => {
      if (userId === selfId) return t('chat.groups.you')
      return group.members.find((member) => member.userId === userId)?.name ?? 'Listener'
    },
    [group.members, selfId, t],
  )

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
      if (event.key !== 'Escape') return
      if (menuOpen) {
        setMenuOpen(false)
        menuBtnRef.current?.focus()
        return
      }
      if (!kickTarget && !lifecycleConfirm && !preview && !detailsBusy && !playbackBusy) requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [detailsBusy, kickTarget, lifecycleConfirm, menuOpen, playbackBusy, preview, requestClose])

  // Close the owner menu on an outside press.
  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && menuRef.current?.contains(target)) return
      setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [menuOpen])

  useEffect(() => {
    const audio = voiceAudioRef.current
    return () => {
      audio?.pause()
    }
  }, [])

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

  const togglePanelVoice = async (message: ChatMessage) => {
    const audio = voiceAudioRef.current
    if (!audio || !message.voice) return
    if (voicePlaying === message.id) {
      audio.pause()
      setVoicePlaying(null)
      return
    }
    audio.src = message.voice.dataUrl
    audio.currentTime = 0
    setVoiceTime(0)
    try {
      await audio.play()
      if (aliveRef.current) setVoicePlaying(message.id)
    } catch {
      if (aliveRef.current) setVoicePlaying(null)
    }
  }

  const seekPanelVoice = (message: ChatMessage, ratio: number) => {
    const audio = voiceAudioRef.current
    if (voicePlaying !== message.id || !audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return
    audio.currentTime = Math.min(audio.duration, Math.max(0, ratio * audio.duration))
    setVoiceTime(audio.currentTime)
  }

  const friendsNotInGroup = friends.filter((entry) => !group.members.some((m) => m.userId === entry.userId))

  const tabLabel: Record<GroupTab, TKey> = {
    members: 'chat.groups.tab.members',
    photos: 'chat.groups.tab.photos',
    links: 'chat.groups.tab.links',
    voice: 'chat.groups.tab.voice',
  }

  const emptyTab: Record<Exclude<GroupTab, 'members'>, { icon: ReactNode; text: TKey }> = {
    photos: { icon: <ImageIcon size={18} />, text: 'chat.groups.photosEmpty' },
    links: { icon: <LinkIcon size={18} />, text: 'chat.groups.linksEmpty' },
    voice: { icon: <MicIcon size={18} />, text: 'chat.groups.voiceEmpty' },
  }

  const memberStatus = (userId: string): string => {
    if (isOnline(userId)) return t('chat.friends.online')
    const lastSeenAt = presence[userId]?.lastSeenAt
    if (!lastSeenAt) return t('chat.friends.offline')
    if (nowTick - lastSeenAt < 86_400_000) return t('chat.lastSeenAt', { time: clockText(lastSeenAt) })
    return t('chat.lastSeenRecently')
  }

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
            <div className="flex min-w-0 items-center gap-1.5">
              {settingsOpen && (
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  aria-label={t('chat.groups.backToInfo')}
                  title={t('chat.groups.backToInfo')}
                  className="-ml-1.5 grid h-11 w-11 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:h-9 sm:w-9"
                >
                  <BackIcon size={16} />
                </button>
              )}
              <h2 id={titleId} className="min-w-0 truncate text-sm font-semibold tracking-tight text-fg">
                {t(settingsOpen ? 'chat.groups.editTitle' : 'chat.groups.info')}
              </h2>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {isOwner && (
                <div ref={menuRef} className="relative">
                  <button
                    ref={menuBtnRef}
                    type="button"
                    onClick={() => setMenuOpen((open) => !open)}
                    aria-label={t('chat.groups.menu')}
                    title={t('chat.groups.menu')}
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    className={`grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:h-9 sm:w-9 ${
                      menuOpen ? 'bg-accent/15 text-accent' : 'text-dim hover:bg-fg/[0.07] hover:text-fg'
                    }`}
                  >
                    <MoreVerticalIcon size={17} />
                  </button>
                  {menuOpen && (
                    <div
                      role="menu"
                      aria-label={t('chat.groups.menu')}
                      className="absolute right-0 top-full z-50 mt-1.5 w-[min(16rem,calc(100vw-2rem))] min-w-0 rounded-2xl border border-line bg-raised/95 p-1.5 shadow-[0_18px_50px_rgba(0,0,0,0.55)] backdrop-blur-xl"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false)
                          setSettingsOpen(true)
                        }}
                        className="flex min-h-10 w-full min-w-0 items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-fg transition-colors hover:bg-fg/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/80"
                      >
                        <PencilIcon size={14} className="shrink-0 text-accent" />
                        <span className="min-w-0 truncate">{t('chat.groups.edit')}</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false)
                          setSettingsOpen(false)
                        }}
                        className="flex min-h-10 w-full min-w-0 items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-fg transition-colors hover:bg-fg/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/80"
                      >
                        <UserIcon size={14} className="shrink-0 text-accent" />
                        <span className="min-w-0 truncate">{t('chat.groups.info')}</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false)
                          onOpenWallpaper()
                        }}
                        className="flex min-h-10 w-full min-w-0 items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-fg transition-colors hover:bg-fg/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/80"
                      >
                        <PaletteIcon size={14} className="shrink-0 text-accent" />
                        <span className="min-w-0 truncate">{t('chat.groups.wallpaper')}</span>
                      </button>
                      <div className="my-1 h-px bg-line" role="separator" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false)
                          setLifecycleError(null)
                          setLifecycleConfirm('delete')
                        }}
                        className="flex min-h-10 w-full min-w-0 items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-red-300 transition-colors hover:bg-red-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-red-400/70"
                      >
                        <TrashIcon size={14} className="shrink-0" />
                        <span className="min-w-0 truncate">{t('chat.groups.delete')}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
              <button
                type="button"
                onClick={() => requestClose()}
                aria-label={t('chat.cancel')}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:h-9 sm:w-9"
              >
                <CloseIcon size={17} />
              </button>
            </div>
          </div>

          <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-4 [padding-bottom:calc(env(safe-area-inset-bottom)+1rem)]">
            {settingsOpen ? (
              <>
                {/* Edit group details */}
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

                {/* Chat appearance */}
                <section className="mt-4 min-w-0">
                  <button
                    type="button"
                    onClick={onOpenWallpaper}
                    className="flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-2xl border border-line/60 bg-fg/[0.025] px-3 py-2.5 text-left text-xs font-medium text-fg transition-colors hover:bg-fg/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                  >
                    <PaletteIcon size={15} className="shrink-0 text-accent" />
                    <span className="min-w-0 flex-1 truncate">{t('chat.groups.wallpaper')}</span>
                  </button>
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
              </>
            ) : (
              <>
                {/* Profile hero */}
                <section className="flex min-w-0 flex-col items-center gap-2 text-center">
                  <ProfileAvatar
                    name={group.name}
                    avatarUrl={group.avatar}
                    className="h-20 w-20 shrink-0 rounded-3xl text-2xl ring-1 ring-line"
                    iconSize={28}
                  />
                  <div className="min-w-0 max-w-full">
                    <h3 className="break-words text-base font-semibold leading-tight text-fg">{group.name}</h3>
                    <p className="mt-1 text-[11px] text-dim">
                      <span className="tnum">{t('chat.groups.membersCount', { n: String(group.members.length) })}</span>
                      <span aria-hidden="true"> · </span>
                      <span className="tnum text-emerald-400">{t('chat.groups.onlineCount', { n: String(onlineCount) })}</span>
                    </p>
                  </div>
                  {group.description?.trim() && (
                    <p className="max-w-full whitespace-pre-wrap break-words text-xs leading-relaxed text-dim">
                      {group.description}
                    </p>
                  )}
                </section>

                {/* Tab bar */}
                <div
                  role="tablist"
                  aria-label={t('chat.groups.info')}
                  className="mt-4 grid min-w-0 grid-cols-4 gap-1 rounded-2xl border border-line/60 bg-fg/[0.025] p-1"
                >
                  {TABS.map((item) => {
                    const active = tab === item
                    return (
                      <button
                        key={item}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setTab(item)}
                        className={`flex min-h-11 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[10px] font-medium transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:min-h-10 ${
                          active ? 'bg-accent/12 text-accent' : 'text-dim hover:bg-fg/[0.04] hover:text-fg'
                        }`}
                      >
                        <span className="flex min-w-0 max-w-full items-center gap-1">
                          {item === 'photos' && <ImageIcon size={12} className="shrink-0" />}
                          {item === 'links' && <LinkIcon size={12} className="shrink-0" />}
                          {item === 'voice' && <MicIcon size={12} className="shrink-0" />}
                          <span className="min-w-0 truncate">{t(tabLabel[item])}</span>
                        </span>
                        <span className="tnum text-[9px] leading-none opacity-75">{tabCounts[item]}</span>
                      </button>
                    )
                  })}
                </div>

                <div role="tabpanel" className="mt-3 min-w-0">
                  {tab === 'members' && (
                    <>
                      {memberError && (
                        <p role="alert" className="mb-2 break-words rounded-xl border border-red-400/35 bg-red-500/[0.08] px-3 py-2 text-[11px] leading-relaxed text-red-400">
                          {t(memberError)}
                        </p>
                      )}
                      <ul className="flex min-w-0 flex-col gap-1.5">
                      {canAdmin && (
                        <li className="min-w-0 rounded-2xl border border-line/60 bg-fg/[0.025] p-3">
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
                                const friend = friendName(entry)
                                return (
                                  <li key={entry.id} className="flex min-w-0 items-center gap-2 rounded-xl px-1 py-1">
                                    <ProfileAvatar name={friend} avatarUrl={entry.profile?.avatarUrl ?? null} className="h-8 w-8 shrink-0 rounded-full text-[11px] ring-1 ring-line" iconSize={13} />
                                    <span className="min-w-0 flex-1">
                                      <span className="block truncate text-xs font-medium text-fg">{friend}</span>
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
                        </li>
                      )}
                        {group.members.map((member) => {
                          const isSelf = member.userId === selfId
                          const roleKey: TKey = member.role === 'owner' ? 'chat.groups.owner' : member.role === 'admin' ? 'chat.groups.admin' : 'chat.groups.member'
                          const canManage = canAdmin && member.role !== 'owner' && !isSelf
                          const busy = memberBusy !== null && memberBusy.endsWith(member.userId)
                          const online = isOnline(member.userId)
                          return (
                            <li key={member.userId} className="min-w-0 rounded-2xl border border-line/60 bg-fg/[0.025] p-2.5">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <span className="relative shrink-0">
                                  <ProfileAvatar
                                    name={member.name}
                                    avatarUrl={member.avatarUrl}
                                    className="h-10 w-10 rounded-full text-xs ring-1 ring-line"
                                    iconSize={15}
                                  />
                                  <span
                                    aria-hidden="true"
                                    className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-raised ${online ? 'bg-emerald-400' : 'bg-[#6b7280]'}`}
                                  />
                                </span>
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
                                  <span className={`mt-0.5 block truncate text-[10px] ${online ? 'text-emerald-400' : 'text-dim'}`}>
                                    {memberStatus(member.userId)}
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

                    </>
                  )}

                  {tab !== 'members' && tabCounts[tab] === 0 && (
                    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-line/60 bg-fg/[0.025] px-4 py-10 text-center">
                      <span className="grid h-11 w-11 place-items-center rounded-full bg-fg/[0.04] text-dim/70">
                        {emptyTab[tab].icon}
                      </span>
                      <p className="max-w-[16rem] break-words text-xs leading-relaxed text-dim">{t(emptyTab[tab].text)}</p>
                    </div>
                  )}

                  {tab === 'photos' && photos.length > 0 && (
                    <div className="grid min-w-0 grid-cols-3 gap-1.5">
                      {photos.map((message) => (
                        <button
                          key={message.id}
                          type="button"
                          onClick={() => message.image && setPreview(message.image)}
                          aria-label={t('chat.imageMessage')}
                          className="min-w-0 overflow-hidden rounded-xl bg-fg/[0.04] transition-transform duration-100 active:scale-[0.97] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                        >
                          <img
                            src={message.image}
                            alt={t('chat.imageMessage')}
                            loading="lazy"
                            decoding="async"
                            className="aspect-square w-full object-cover"
                          />
                        </button>
                      ))}
                    </div>
                  )}

                  {tab === 'links' && links.length > 0 && (
                    <ul className="min-w-0 divide-y divide-line rounded-2xl border border-line/60 bg-fg/[0.025]">
                      {links.map((item) => (
                        <li key={item.key} className="min-w-0">
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={item.url}
                            className="group flex min-w-0 items-center gap-2.5 px-3 py-2.5 transition-colors hover:bg-fg/[0.04] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                          >
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-fg/[0.05] text-dim transition-colors group-hover:text-accent">
                              <LinkIcon size={15} />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-fg">{domainOf(item.url)}</span>
                              <span className="mt-0.5 block truncate text-[10px] text-dim">{item.url}</span>
                            </span>
                            <ArrowUpRightIcon size={14} className="shrink-0 text-dim/60 transition-colors group-hover:text-accent" />
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}

                  {tab === 'voice' && voices.length > 0 && (
                    <ul className="flex min-w-0 flex-col gap-1.5">
                      {voices.map((message) => {
                        const playing = voicePlaying === message.id
                        const elapsed = playing ? voiceTime : 0
                        const duration = message.voice?.duration ?? 0
                        const total = duration
                        const pct = total > 0 ? Math.min(100, Math.max(0, (elapsed / total) * 100)) : 0
                        return (
                          <li key={message.id} className="flex min-w-0 items-center gap-2.5 rounded-2xl border border-line/60 bg-fg/[0.025] p-2.5">
                            <button
                              type="button"
                              onClick={() => void togglePanelVoice(message)}
                              aria-label={playing ? t('chat.pauseVoice') : t('chat.playVoice')}
                              title={playing ? t('chat.pauseVoice') : t('chat.playVoice')}
                              className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition-transform duration-150 hover:scale-105 active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                            >
                              {playing ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
                            </button>
                            <div className="min-w-0 flex-1">
                              <div className="flex min-w-0 items-center justify-between gap-2">
                                <span className="min-w-0 truncate text-xs font-medium text-fg">{memberName(message.senderId)}</span>
                                <span className="tnum shrink-0 text-[10px] text-dim">
                                  {dayText(message.createdAt)} · {clockText(message.createdAt)}
                                </span>
                              </div>
                              <VoiceWaveform
                                pct={pct}
                                peaks={message.voice?.peaks}
                                seed={message.id}
                                onScrub={(ratio) => seekPanelVoice(message, ratio)}
                                label={t('chat.voiceMessage')}
                                className="mt-1 h-5"
                              />
                            </div>
                            <span className="tnum shrink-0 text-[10px] text-dim">
                              {playing ? `${formatTime(elapsed)} / ` : ''}
                              {formatTime(duration)}
                            </span>
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>
              </>
            )}
          </div>
        </aside>
      </div>

      <audio
        ref={voiceAudioRef}
        preload="none"
        onTimeUpdate={(event) => setVoiceTime(event.currentTarget.currentTime)}
        onEnded={() => {
          setVoicePlaying(null)
          setVoiceTime(0)
        }}
      />

      {preview && <ImageLightbox src={preview} alt={t('chat.imageMessage')} onClose={() => setPreview(null)} />}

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
