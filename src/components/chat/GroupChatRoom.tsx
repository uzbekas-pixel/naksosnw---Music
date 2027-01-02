import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type TouchEvent as ReactTouchEvent,
} from 'react'
import { createPortal } from 'react-dom'
import type { RealtimeChannel } from '@supabase/supabase-js'
import {
  BackIcon,
  CheckIcon,
  EmojiIcon,
  ImageIcon,
  SendIcon,
} from '@/components/icons-extra'
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  MicIcon,
  NextIcon,
  NoteIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  SearchIcon,
  TrashIcon,
  UsersIcon,
} from '@/components/icons'
import { AppleEmoji } from '@/components/chat/AppleEmoji'
import { ChatWallpaperModal } from '@/components/chat/ChatWallpaperModal'
import { ConfirmDialog } from '@/components/chat/ConfirmDialog'
import { EmojiPicker } from '@/components/chat/EmojiPicker'
import { QUICK_REACTIONS } from '@/components/chat/emojiData'
import { GroupCallModal } from '@/components/chat/GroupCallModal'
import { GroupHeaderMenu } from '@/components/chat/GroupHeaderMenu'
import { GroupInfoPanel } from '@/components/chat/GroupInfoPanel'
import { GroupQueueDialog } from '@/components/chat/GroupQueueDialog'
import { ImageLightbox } from '@/components/chat/ImageLightbox'
import { MessageText, PreviewText } from '@/components/chat/MessageText'
import { VoiceWaveform } from '@/components/chat/VoiceWaveform'
import { Artwork } from '@/components/player/Artwork'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { Toast, ToastViewport, type ToastTone } from '@/components/ui/Toast'
import { useGroupCall } from '@/hooks/useGroupCall'
import { useGroupSession } from '@/hooks/useGroupSession'
import { blobToDataUrl, resizeCoverImage } from '@/services/audioMeta'
import { useT, type TKey } from '@/lib/i18n'
import { supabase } from '@/lib/supabase'
import {
  chatWallpaperClass,
  chatWallpaperStyle,
  readChatWallpaper,
  writeChatWallpaper,
  type ChatWallpaper,
} from '@/services/chatWallpaper'
import {
  deleteGroup,
  deleteGroupMessages,
  editGroupMessage,
  fetchGroupById,
  fetchGroupMessages,
  leaveGroup,
  restoreGroupMessages,
  rowToGroupMessage,
  sendGroupMessage,
  updateGroupMessageRemote,
  type ChatGroup,
  type GroupMessageRow,
} from '@/services/groups'
import { useAuth } from '@/store/auth'
import type { ChatMessage, ChatReaction } from '@/store/chat'
import { usePlayer } from '@/store/player'
import { analyzeVoicePeaks, WAVE_BAR_COUNT } from '@/services/voiceWaveform'
import { formatTime } from '@/lib/format'

interface GroupChatRoomProps {
  group: ChatGroup
  selfId: string
  onClose: () => void
  onGroupChange: (group: ChatGroup) => void
  onRemoved: (groupId: string, reason: 'left' | 'deleted') => void
}

interface RoomToast {
  tone: ToastTone
  key: TKey
  params?: Record<string, string>
  undo?: ChatMessage
}

const MAX_GROUP_IMAGE_BYTES = 20 * 1024 * 1024
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
const GROUP_TYPING_TTL_MS = 4500
const GROUP_TYPING_SEND_MS = 1000
const GROUP_TYPING_IDLE_MS = 2600
const GROUP_VOICE_SPEEDS: readonly number[] = [1, 1.5, 2]

function voiceSpeedLabel(rate: number): string {
  return `${rate}x`
}

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `gm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function sortMessages(list: ChatMessage[]): ChatMessage[] {
  return [...list].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

function upsertMessage(list: ChatMessage[], message: ChatMessage): ChatMessage[] {
  const index = list.findIndex((item) => item.id === message.id)
  const next = index === -1 ? [...list, message] : list.map((item) => (item.id === message.id ? message : item))
  return sortMessages(next).slice(-200)
}

function messageClock(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

/** Group chat room: messaging, group listening bar, voice call bar and info/admin panel. */
export function GroupChatRoom({ group, selfId, onClose, onGroupChange, onRemoved }: GroupChatRoomProps) {
  const t = useT()
  const selfName = useAuth((state) => state.name ?? state.username ?? 'Listener')
  const aliveRef = useRef(true)
  const listRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const previewAudioRef = useRef<HTMLAudioElement>(null)
  const voiceAudioRef = useRef<HTMLAudioElement>(null)
  const voiceRateRef = useRef(1)

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<TKey | null>(null)
  const [text, setText] = useState('')
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [pendingImage, setPendingImage] = useState<string | null>(null)
  const [pendingVoice, setPendingVoice] = useState<ChatMessage['voice'] | null>(null)
  const [recording, setRecording] = useState(false)
  const [recElapsed, setRecElapsed] = useState(0)
  const [previewPlaying, setPreviewPlaying] = useState(false)
  const [previewTime, setPreviewTime] = useState(0)
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null)
  const [voiceTime, setVoiceTime] = useState(0)
  const [voiceRate, setVoiceRate] = useState(1)
  const [error, setError] = useState<TKey | null>(null)
  const [toast, setToast] = useState<RoomToast | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [infoOpen, setInfoOpen] = useState(false)
  const [wallpaperOpen, setWallpaperOpen] = useState(false)
  const [queueOpen, setQueueOpen] = useState(false)
  const [groupConfirm, setGroupConfirm] = useState<'leave' | 'delete' | 'clear' | null>(null)
  const [callOpen, setCallOpen] = useState(false)
  const [groupBusy, setGroupBusy] = useState(false)
  const [groupError, setGroupError] = useState<TKey | null>(null)
  const [ctxMenu, setCtxMenu] = useState<{ id: string; x: number; y: number } | null>(null)
  const [ctxExpanded, setCtxExpanded] = useState(false)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [selectBusy, setSelectBusy] = useState(false)
  const [wallpaper, setWallpaper] = useState<ChatWallpaper>(() => readChatWallpaper(`group:${group.id}`))
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<ChatMessage | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<TKey | null>(null)
  const [duckMusic] = useState(true)
  const [typers, setTypers] = useState<Record<string, number>>({})

  const typingChannelRef = useRef<RealtimeChannel | null>(null)
  const typingSentRef = useRef(false)
  const typingLastSentRef = useRef(0)
  const typingIdleRef = useRef<number | null>(null)
  const longPressRef = useRef<number | null>(null)
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null)
  const ctxMenuRef = useRef<HTMLDivElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const recStartRef = useRef(0)
  const recTimerRef = useRef<number | null>(null)
  const recIntervalRef = useRef<number | null>(null)

  const me = group.members.find((member) => member.userId === selfId)
  const isOwner = me?.role === 'owner' || group.ownerId === selfId
  const isAdmin = isOwner || me?.role === 'admin'
  const adminIds = useMemo(
    () => group.members.filter((member) => member.role === 'owner' || member.role === 'admin').map((member) => member.userId),
    [group.members],
  )
  const canControl = group.playbackMode === 'everyone' || isAdmin

  const showToast = useCallback((next: RoomToast) => {
    setToast(next)
  }, [setToast])

  const handleCallNotice = useCallback(
    (key: TKey) => {
      setToast({ tone: 'info', key })
    },
    [setToast],
  )

  const session = useGroupSession(group.id, selfId, selfName, canControl, adminIds, group.playbackMode)
  const call = useGroupCall(group.id, selfId, selfName, true, adminIds, handleCallNotice)

  const playerStatus = usePlayer((state) => state.status)
  const nowTrack = usePlayer((state) => state.current)
  const localQueueLength = usePlayer((state) => state.queue.length)
  const remote = session.remote
  const remoteFresh = Boolean(remote && session.remoteActive)
  const stageTrack = remoteFresh && remote?.track ? remote.track : nowTrack
  const stagePlaying = remoteFresh && remote?.track ? remote.playing : playerStatus === 'playing'
  const stageQueueLength = remoteFresh && remote?.queue && remote.queue.length > 0 ? remote.queue.length : localQueueLength

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  // Load messages + live updates for messages, members and group metadata.
  useEffect(() => {
    const client = supabase
    let disposed = false

    fetchGroupMessages(group.id, selfId)
      .then((list) => {
        if (disposed || !aliveRef.current) return
        setMessages(sortMessages(list))
      })
      .catch(() => {
        if (!disposed && aliveRef.current) setLoadError('chat.groups.loadFailed')
      })
      .finally(() => {
        if (!disposed && aliveRef.current) setLoading(false)
      })

    if (!client) return () => { disposed = true }

    const refreshMeta = () => {
      void fetchGroupById(group.id)
        .then((fresh) => {
          if (disposed) return
          if (fresh) onGroupChange(fresh)
          else onRemoved(group.id, 'deleted')
        })
        .catch(() => undefined)
    }

    const channel = client
      .channel(`group-room:${group.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chat_group_messages', filter: `group_id=eq.${group.id}` },
        (payload) => {
          if (disposed) return
          const p = payload as { eventType?: string; new?: Record<string, unknown>; old?: Record<string, unknown> }
          if (p.eventType === 'DELETE') {
            const id = p.old?.id
            if (typeof id === 'string') setMessages((prev) => prev.filter((item) => item.id !== id))
            return
          }
          if (!p.new) return
          const incoming = rowToGroupMessage(p.new as unknown as GroupMessageRow, selfId)
          setMessages((prev) => upsertMessage(prev, incoming))
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chat_group_members', filter: `group_id=eq.${group.id}` },
        (payload) => {
          if (disposed) return
          const p = payload as { eventType?: string; new?: Record<string, unknown>; old?: Record<string, unknown> }
          if (p.eventType === 'DELETE' && p.old?.user_id === selfId) {
            onRemoved(group.id, 'left')
            return
          }
          refreshMeta()
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chat_groups', filter: `id=eq.${group.id}` },
        (payload) => {
          if (disposed) return
          const p = payload as { eventType?: string }
          if (p.eventType === 'DELETE') {
            onRemoved(group.id, 'deleted')
            return
          }
          refreshMeta()
        },
      )
      .subscribe()

    return () => {
      disposed = true
      void client.removeChannel(channel).catch(() => undefined)
    }
  }, [group.id, selfId, onGroupChange, onRemoved])

  // Group typing signal over Supabase realtime broadcast (best-effort, TTL-expired).
  useEffect(() => {
    const client = supabase
    if (!client || !selfId || !group.id) return
    let disposed = false
    const channel = client.channel(`group-typing:${group.id}`, {
      config: { broadcast: { self: false } },
    })
    typingChannelRef.current = channel
    channel
      .on('broadcast', { event: 'typing' }, (message: { payload?: unknown }) => {
        if (disposed) return
        const payload = message?.payload as { userId?: unknown; typing?: unknown } | undefined
        if (!payload || typeof payload.userId !== 'string' || typeof payload.typing !== 'boolean') return
        const userId = payload.userId
        if (userId === selfId) return
        setTypers((prev) => {
          if (payload.typing) return { ...prev, [userId]: Date.now() }
          if (!(userId in prev)) return prev
          const next = { ...prev }
          delete next[userId]
          return next
        })
      })
      .subscribe(() => undefined)
    const prune = window.setInterval(() => {
      const now = Date.now()
      setTypers((prev) => {
        const entries = Object.entries(prev).filter(([, at]) => now - at < GROUP_TYPING_TTL_MS)
        return entries.length === Object.keys(prev).length ? prev : Object.fromEntries(entries)
      })
    }, 1500)
    return () => {
      disposed = true
      window.clearInterval(prune)
      if (typingIdleRef.current !== null) {
        window.clearTimeout(typingIdleRef.current)
        typingIdleRef.current = null
      }
      if (typingSentRef.current) {
        typingSentRef.current = false
        try {
          void channel
            .send({ type: 'broadcast', event: 'typing', payload: { userId: selfId, typing: false, sentAt: Date.now() } })
            .catch(() => undefined)
        } catch {
          // Best-effort stop signal during channel teardown.
        }
      }
      typingChannelRef.current = null
      setTypers({})
      void client.removeChannel(channel).catch(() => undefined)
    }
  }, [group.id, selfId])

  const broadcastTyping = useCallback(
    (typing: boolean) => {
      const channel = typingChannelRef.current
      if (!channel || !selfId) return
      try {
        void channel
          .send({ type: 'broadcast', event: 'typing', payload: { userId: selfId, typing, sentAt: Date.now() } })
          .catch(() => undefined)
      } catch {
        // Best-effort signal.
      }
    },
    [selfId],
  )

  const stopGroupTyping = useCallback(() => {
    if (typingIdleRef.current !== null) {
      window.clearTimeout(typingIdleRef.current)
      typingIdleRef.current = null
    }
    if (typingSentRef.current) {
      typingSentRef.current = false
      typingLastSentRef.current = 0
      broadcastTyping(false)
    }
  }, [broadcastTyping])

  const notifyGroupTyping = useCallback(() => {
    if (!selfId) return
    const now = Date.now()
    if (!typingSentRef.current || now - typingLastSentRef.current >= GROUP_TYPING_SEND_MS) {
      typingLastSentRef.current = now
      typingSentRef.current = true
      broadcastTyping(true)
    }
    if (typingIdleRef.current !== null) window.clearTimeout(typingIdleRef.current)
    typingIdleRef.current = window.setTimeout(() => {
      typingIdleRef.current = null
      typingSentRef.current = false
      broadcastTyping(false)
    }, GROUP_TYPING_IDLE_MS)
  }, [broadcastTyping, selfId])

  // Keep the newest message in view on load/send.
  useEffect(() => {
    if (loading) return
    const el = listRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [loading])

  // Stop voice preview / recording resources and audio on unmount or group switch.
  const stopPreview = useCallback(() => {
    const audio = previewAudioRef.current
    if (audio) audio.pause()
    setPreviewPlaying(false)
    setPreviewTime(0)
  }, [])

  const cleanupRecorder = useCallback(() => {
    if (recTimerRef.current !== null) {
      window.clearTimeout(recTimerRef.current)
      recTimerRef.current = null
    }
    if (recIntervalRef.current !== null) {
      window.clearInterval(recIntervalRef.current)
      recIntervalRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      cleanupRecorder()
      const local = streamRef.current
      streamRef.current = null
      if (local) {
        for (const track of local.getTracks()) track.stop()
      }
      const rec = recorderRef.current
      recorderRef.current = null
      if (rec && rec.state !== 'inactive') {
        try {
          rec.stop()
        } catch {
          // ignore
        }
      }
    }
  }, [cleanupRecorder])

  // Close the message context menu on outside press, Escape, scroll or resize.
  useEffect(() => {
    if (!ctxMenu) return
    const close = () => setCtxMenu(null)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    const onPointerDown = (event: PointerEvent) => {
      if (ctxMenuRef.current?.contains(event.target as Node)) return
      close()
    }
    document.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
    }
  }, [ctxMenu])

  // Keep the context menu inside the viewport, including when the emoji picker expands.
  useLayoutEffect(() => {
    if (!ctxMenu || !ctxMenuRef.current) return
    const el = ctxMenuRef.current
    const rect = el.getBoundingClientRect()
    const margin = 8
    const left = Math.max(margin, Math.min(ctxMenu.x, window.innerWidth - rect.width - margin))
    const top = Math.max(margin, Math.min(ctxMenu.y, window.innerHeight - rect.height - margin))
    el.style.left = `${left}px`
    el.style.top = `${top}px`
  }, [ctxMenu, ctxExpanded])

  // Clear a pending long-press timer on unmount.
  useEffect(() => {
    return () => {
      if (longPressRef.current !== null) window.clearTimeout(longPressRef.current)
    }
  }, [])

  // Pause voice-note playback when the main music player starts, like Direct chat.
  useEffect(() => {
    if (playerStatus !== 'playing') return
    const timer = window.setTimeout(() => {
      stopPreview()
      voiceAudioRef.current?.pause()
      setPlayingVoiceId(null)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [playerStatus, stopPreview])

  // Optional audio ducking while someone speaks in the group call.
  useEffect(() => {
    if (!duckMusic || !call.joined || !call.activeSpeakerId) return
    const player = usePlayer.getState()
    const base = player.volume
    if (base <= 0.35) return
    player.setVolume(0.35)
    return () => {
      usePlayer.getState().setVolume(base)
    }
  }, [duckMusic, call.joined, call.activeSpeakerId])

  // --- Sending / editing / deleting ----------------------------------------
  const patchMessage = (id: string, patch: Partial<ChatMessage>) => {
    setMessages((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }

  const deliverMessage = async (message: ChatMessage) => {
    setMessages((prev) => upsertMessage(prev, message))
    try {
      const saved = await sendGroupMessage(group.id, selfId, message)
      if (!aliveRef.current) return
      setMessages((prev) => upsertMessage(prev, saved))
      // Scroll to the new message after a successful send.
      window.requestAnimationFrame(() => {
        const el = listRef.current
        if (el) el.scrollTop = el.scrollHeight
      })
    } catch {
      if (!aliveRef.current) return
      patchMessage(message.id, { status: 'failed' })
      setError('chat.sendFailed')
    }
  }

  const shareCurrentTrack = () => {
    if (!nowTrack) return
    const message: ChatMessage = {
      id: newId(),
      from: 'me',
      senderId: selfId,
      createdAt: Date.now(),
      status: 'pending',
      kind: 'track',
      track: { ...nowTrack },
    }
    void deliverMessage(message)
  }

  const jumpToFirstMessage = () => {
    const el = listRef.current
    if (el) el.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const resetComposer = () => {
    stopGroupTyping()
    setText('')
    setReplyTo(null)
    setEditingId(null)
    setEmojiOpen(false)
    setPendingImage(null)
    setPendingVoice(null)
    setError(null)
    stopPreview()
  }

  const saveEdit = async () => {
    if (!editingId) return
    const trimmed = text.trim()
    if (!trimmed) return
    const target = messages.find((item) => item.id === editingId)
    if (!target) {
      resetComposer()
      return
    }
    const previousText = target.text
    const previousEditedAt = target.editedAt
    const editedAt = Date.now()
    setError(null)
    try {
      await editGroupMessage(group.id, selfId, editingId, trimmed)
      if (!aliveRef.current) return
      patchMessage(editingId, { text: trimmed, editedAt })
      resetComposer()
    } catch {
      if (aliveRef.current) {
        patchMessage(editingId, { text: previousText, editedAt: previousEditedAt })
        setError('chat.sendFailed')
      }
    }
  }

  const send = () => {
    if (recording) return
    if (editingId) {
      void saveEdit()
      return
    }
    const trimmed = text.trim()
    if (!trimmed && !pendingImage && !pendingVoice) return
    const base = {
      id: newId(),
      from: 'me' as const,
      senderId: selfId,
      createdAt: Date.now(),
      status: 'pending' as const,
      ...(replyTo ? { replyTo } : {}),
    }
    let message: ChatMessage
    if (pendingImage) {
      message = { ...base, kind: 'image', image: pendingImage, ...(trimmed ? { text: trimmed } : {}) }
    } else if (pendingVoice) {
      message = { ...base, kind: 'voice', voice: pendingVoice, ...(trimmed ? { text: trimmed } : {}) }
    } else {
      message = { ...base, kind: 'text', text: trimmed }
    }
    resetComposer()
    void deliverMessage(message)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    send()
  }

  const onComposerKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      send()
    } else if (event.key === 'Escape') {
      if (editingId || replyTo) resetComposer()
      else if (emojiOpen) setEmojiOpen(false)
    }
  }

  const togglePin = async (message: ChatMessage) => {
    if (!isAdmin) return
    const next = !message.pinned
    const previous = message.pinned
    patchMessage(message.id, { pinned: next })
    try {
      await updateGroupMessageRemote(group.id, selfId, message.id, { pinned: next })
    } catch {
      if (!aliveRef.current) return
      patchMessage(message.id, { pinned: previous })
      setError('chat.groups.pinFailed')
      showToast({ tone: 'error', key: 'chat.groups.pinFailed' })
    }
  }

  const toggleReaction = async (message: ChatMessage, emoji: string) => {
    const previous = message.reactions ?? []
    const own = previous.find((item) => item.userId === selfId || (item.from === 'me' && !item.userId))
    const same = own?.emoji === emoji
    const withoutOwn = previous.filter((item) => item !== own)
    const next: ChatReaction[] = same ? withoutOwn : [...withoutOwn, { emoji, from: 'me', userId: selfId }]
    patchMessage(message.id, { reactions: next })
    setCtxMenu(null)
    try {
      await updateGroupMessageRemote(group.id, selfId, message.id, { reactions: next })
    } catch {
      if (!aliveRef.current) return
      patchMessage(message.id, { reactions: previous })
      setError('chat.groups.actionFailed')
    }
  }

  const confirmDeleteMessage = async () => {
    if (!confirmDelete || deleteBusy) return
    const target = confirmDelete
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      await deleteGroupMessages(group.id, [target.id])
      if (!aliveRef.current) return
      setMessages((prev) => prev.filter((item) => item.id !== target.id))
      setConfirmDelete(null)
      // Undo is only safe for the author's own message (sender_id must match auth.uid()).
      const canUndo = target.senderId === selfId
      showToast({
        tone: 'success',
        key: 'chat.groups.msgDeleted',
        ...(canUndo ? { undo: target } : {}),
      })
    } catch {
      if (aliveRef.current) setDeleteError('chat.deleteFailed')
    } finally {
      if (aliveRef.current) setDeleteBusy(false)
    }
  }

  const undoDelete = async (message: ChatMessage) => {
    setToast(null)
    try {
      await restoreGroupMessages(group.id, selfId, [message])
      if (!aliveRef.current) return
      setMessages((prev) => upsertMessage(prev, message))
    } catch {
      if (aliveRef.current) showToast({ tone: 'error', key: 'chat.groups.undoFailed' })
    }
  }

  // --- Images / voice -------------------------------------------------------
  const onPickImage = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError(null)
    if (!ALLOWED_IMAGE_TYPES.has(file.type) || file.size > MAX_GROUP_IMAGE_BYTES) {
      setError('chat.wallpaperUnsupported')
      return
    }
    try {
      const resized = await resizeCoverImage(file, 1200)
      const dataUrl = resized ? await blobToDataUrl(resized) : null
      if (!aliveRef.current) return
      if (!dataUrl) {
        setError('chat.wallpaperImageError')
        return
      }
      setPendingImage(dataUrl)
      setPendingVoice(null)
      setEmojiOpen(false)
    } catch {
      if (aliveRef.current) setError('chat.wallpaperImageError')
    }
  }

  const startRecording = async () => {
    if (recording) return
    setError(null)
    stopPreview()
    setPendingVoice(null)
    try {
      if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setError('chat.recordFailed')
        return
      }
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
        })
      } catch (err) {
        const name = (err as { name?: string } | null)?.name
        if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'NotFoundError') throw err
        stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      }
      if (!aliveRef.current) {
        for (const track of stream.getTracks()) track.stop()
        return
      }
      streamRef.current = stream
      const mimes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']
      const mime = typeof MediaRecorder.isTypeSupported === 'function'
        ? (mimes.find((type) => MediaRecorder.isTypeSupported(type)) ?? '')
        : ''
      let rec: MediaRecorder
      try {
        rec = new MediaRecorder(stream, { audioBitsPerSecond: 128000, ...(mime ? { mimeType: mime } : {}) })
      } catch {
        try {
          rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
        } catch {
          rec = new MediaRecorder(stream)
        }
      }
      recorderRef.current = rec
      chunksRef.current = []
      recStartRef.current = Date.now()
      rec.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data)
      }
      rec.onerror = () => {
        chunksRef.current = []
        recorderRef.current = null
        cleanupRecorder()
        const local = streamRef.current
        streamRef.current = null
        if (local) for (const track of local.getTracks()) track.stop()
        setRecording(false)
        setError('chat.recordFailed')
      }
      rec.onstop = () => {
        const duration = Math.max(0.1, (Date.now() - recStartRef.current) / 1000)
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || mime || 'audio/webm' })
        chunksRef.current = []
        recorderRef.current = null
        cleanupRecorder()
        const local = streamRef.current
        streamRef.current = null
        if (local) for (const track of local.getTracks()) track.stop()
        setRecording(false)
        if (!blob.size) {
          setError('chat.recordFailed')
          return
        }
        void blobToDataUrl(blob)
          .then(async (dataUrl) => {
            if (!aliveRef.current) return
            const peaks = await analyzeVoicePeaks(blob, WAVE_BAR_COUNT)
            stopPreview()
            setPreviewTime(0)
            setPendingImage(null)
            setPendingVoice({ dataUrl, duration, ...(peaks ? { peaks } : {}) })
          })
          .catch(() => {
            if (aliveRef.current) setError('chat.recordFailed')
          })
      }
      rec.start()
      setRecording(true)
      setRecElapsed(0)
      if (recIntervalRef.current !== null) window.clearInterval(recIntervalRef.current)
      recIntervalRef.current = window.setInterval(() => {
        setRecElapsed((Date.now() - recStartRef.current) / 1000)
      }, 200)
      recTimerRef.current = window.setTimeout(() => {
        const active = recorderRef.current
        if (active && active.state !== 'inactive') active.stop()
      }, 60000)
    } catch (err) {
      cleanupRecorder()
      const local = streamRef.current
      streamRef.current = null
      if (local) for (const track of local.getTracks()) track.stop()
      setRecording(false)
      const name = (err as { name?: string } | null)?.name
      setError(name === 'NotAllowedError' || name === 'SecurityError' ? 'chat.micDenied' : 'chat.recordFailed')
    }
  }

  const toggleRecording = () => {
    if (recording) {
      const rec = recorderRef.current
      if (rec && rec.state !== 'inactive') rec.stop()
      return
    }
    void startRecording()
  }

  const togglePreview = async () => {
    const audio = previewAudioRef.current
    if (!audio || !pendingVoice) return
    if (previewPlaying) {
      audio.pause()
      setPreviewPlaying(false)
      return
    }
    if (audio.src !== pendingVoice.dataUrl) audio.src = pendingVoice.dataUrl
    try {
      await audio.play()
      setPreviewPlaying(true)
    } catch {
      if (aliveRef.current) setError('chat.recordFailed')
    }
  }

  const discardPreview = () => {
    stopPreview()
    setPendingVoice(null)
  }

  const toggleVoice = async (message: ChatMessage) => {
    const audio = voiceAudioRef.current
    if (!audio || !message.voice) return
    if (playingVoiceId === message.id) {
      audio.pause()
      setPlayingVoiceId(null)
      return
    }
    stopPreview()
    audio.src = message.voice.dataUrl
    audio.currentTime = 0
    audio.playbackRate = voiceRateRef.current
    setVoiceTime(0)
    try {
      await audio.play()
      setPlayingVoiceId(message.id)
    } catch {
      if (aliveRef.current) setError('chat.recordFailed')
    }
  }

  const cycleVoiceRate = () => {
    const currentIndex = GROUP_VOICE_SPEEDS.findIndex((speed) => speed === voiceRateRef.current)
    const next = GROUP_VOICE_SPEEDS[(currentIndex + 1) % GROUP_VOICE_SPEEDS.length]
    voiceRateRef.current = next
    setVoiceRate(next)
    if (voiceAudioRef.current) voiceAudioRef.current.playbackRate = next
  }

  // --- Message context menu, long-press and selection ----------------------
  const openMessageMenu = useCallback((id: string, x: number, y: number) => {
    const menuWidth = 240
    const menuHeight = 350
    const vw = typeof window !== 'undefined' ? window.innerWidth : x
    const vh = typeof window !== 'undefined' ? window.innerHeight : y
    setCtxExpanded(false)
    setCtxMenu({
      id,
      x: Math.max(8, Math.min(x, vw - menuWidth - 8)),
      y: Math.max(8, Math.min(y, vh - menuHeight - 8)),
    })
  }, [])

  const cancelLongPress = useCallback(() => {
    if (longPressRef.current !== null) {
      window.clearTimeout(longPressRef.current)
      longPressRef.current = null
    }
    longPressStartRef.current = null
  }, [])

  const onBubbleTouchStart = (event: ReactTouchEvent, id: string) => {
    if (selectMode) return
    const touch = event.touches[0]
    if (!touch) return
    cancelLongPress()
    longPressStartRef.current = { x: touch.clientX, y: touch.clientY }
    const point = { x: touch.clientX, y: touch.clientY }
    longPressRef.current = window.setTimeout(() => {
      longPressRef.current = null
      longPressStartRef.current = null
      openMessageMenu(id, point.x, point.y)
    }, 500)
  }

  const onBubbleTouchMove = (event: ReactTouchEvent) => {
    const start = longPressStartRef.current
    const touch = event.touches[0]
    if (!start || !touch) return
    if (Math.abs(touch.clientX - start.x) > 10 || Math.abs(touch.clientY - start.y) > 10) cancelLongPress()
  }

  const copyMessage = async (message: ChatMessage) => {
    setCtxMenu(null)
    const value = message.text ?? ''
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      showToast({ tone: 'success', key: 'chat.copied' })
    } catch {
      showToast({ tone: 'error', key: 'chat.groups.actionFailed' })
    }
  }

  const enterSelectMode = (id: string) => {
    setCtxMenu(null)
    setSelectMode(true)
    setSelectedIds(new Set([id]))
  }

  const toggleSelected = (id: string) => {
    const next = new Set(selectedIds)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelectedIds(next)
    if (next.size === 0) setSelectMode(false)
  }

  const cancelSelectMode = () => {
    setSelectMode(false)
    setSelectedIds(new Set())
  }

  const deleteSelectedMessages = async () => {
    if (selectBusy || selectedIds.size === 0) return
    const ids = [...selectedIds]
    setSelectBusy(true)
    try {
      await deleteGroupMessages(group.id, ids)
      if (!aliveRef.current) return
      setMessages((prev) => prev.filter((item) => !ids.includes(item.id)))
      cancelSelectMode()
      showToast({ tone: 'success', key: 'chat.groups.msgDeleted' })
    } catch {
      if (aliveRef.current) showToast({ tone: 'error', key: 'chat.groups.actionFailed' })
    } finally {
      if (aliveRef.current) setSelectBusy(false)
    }
  }

  const confirmGroupLifecycle = async () => {
    if (!groupConfirm || groupBusy) return
    setGroupBusy(true)
    setGroupError(null)
    try {
      if (groupConfirm === 'clear') {
        const targets = isAdmin
          ? messages
          : messages.filter((item) => item.from === 'me' || item.senderId === selfId)
        const ids = targets.map((item) => item.id)
        if (ids.length > 0) await deleteGroupMessages(group.id, ids)
        if (!aliveRef.current) return
        const removed = new Set(ids)
        setMessages((prev) => prev.filter((item) => !removed.has(item.id)))
        setGroupConfirm(null)
        showToast({ tone: 'success', key: 'chat.groups.historyCleared' })
        return
      }
      if (groupConfirm === 'delete') await deleteGroup(group.id)
      else await leaveGroup(group.id, selfId)
      if (!aliveRef.current) return
      setGroupConfirm(null)
      onRemoved(group.id, groupConfirm === 'delete' ? 'deleted' : 'left')
    } catch {
      if (aliveRef.current) {
        setGroupError(groupConfirm === 'delete' ? 'chat.groups.deleteFailed' : 'chat.groups.leaveFailed')
      }
    } finally {
      if (aliveRef.current) setGroupBusy(false)
    }
  }

  // --- Derived lists --------------------------------------------------------
  const trimmedSearch = searchQuery.trim()
  const visibleMessages = useMemo(() => {
    if (!trimmedSearch) return messages
    const q = trimmedSearch.toLowerCase()
    return messages.filter((message) => {
      if ((message.text ?? '').toLowerCase().includes(q)) return true
      if (message.kind === 'image' && t('chat.imageMessage').toLowerCase().includes(q)) return true
      if (message.kind === 'voice' && t('chat.voiceMessage').toLowerCase().includes(q)) return true
      return false
    })
  }, [messages, t, trimmedSearch])

  const pinnedMessage = useMemo(() => {
    const pinned = messages.filter((message) => message.pinned)
    return pinned.length > 0 ? pinned[pinned.length - 1] : null
  }, [messages])

  const replyTarget = replyTo ? messages.find((item) => item.id === replyTo) : undefined
  const editingTarget = editingId ? messages.find((item) => item.id === editingId) : undefined

  const typingLabel = useMemo(() => {
    const names = Object.keys(typers)
      .filter((id) => id !== selfId)
      .map((id) => group.members.find((member) => member.userId === id)?.name?.trim())
      .filter((name): name is string => Boolean(name))
    if (names.length === 0) return null
    if (names.length === 1) return t('chat.groups.typing', { name: names[0] })
    return t('chat.groups.typingMany', { n: String(names.length) })
  }, [group.members, selfId, t, typers])

  const senderName = (message: ChatMessage): string => {
    if (message.senderId === selfId || message.from === 'me') return t('chat.groups.you')
    return group.members.find((member) => member.userId === message.senderId)?.name ?? 'Listener'
  }

  const onPickWallpaper = (next: ChatWallpaper): boolean => {
    setWallpaper(next)
    return writeChatWallpaper(`group:${group.id}`, next)
  }

  const roomStyle = wallpaper.id === 'custom' ? chatWallpaperStyle(wallpaper) : undefined
  const canSend = text.trim().length > 0 || Boolean(pendingImage) || Boolean(pendingVoice)
  const hasComposerContent = text.length > 0 || Boolean(pendingImage) || Boolean(pendingVoice) || Boolean(editingId)
  const ctxMessage = ctxMenu ? messages.find((item) => item.id === ctxMenu.id) ?? null : null
  const ctxMine = Boolean(ctxMessage && (ctxMessage.from === 'me' || ctxMessage.senderId === selfId))
  const ctxCanEdit = Boolean(ctxMessage && ctxMine && ctxMessage.kind === 'text' && ctxMessage.status !== 'failed')
  const ctxCanPin = Boolean(ctxMessage && isAdmin)
  const ctxCanDelete = Boolean(ctxMessage && (ctxMine || isAdmin))

  return (
    <div
      className={`chat-wallpaper flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:rounded-2xl ${chatWallpaperClass(wallpaper)}`}
      style={roomStyle as CSSProperties | undefined}
    >
      {/* Header */}
      <div className="relative z-20 mx-2 mt-2 flex min-w-0 shrink-0 items-center gap-1.5 rounded-[22px] border border-line/70 bg-raised px-2 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_10px_28px_-20px_rgba(0,0,0,0.55)] sm:mx-3 sm:gap-2.5 sm:px-3.5 sm:py-2.5">
        <button
          type="button"
          onClick={onClose}
          aria-label={t('chat.groups.back')}
          title={t('chat.groups.back')}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:h-9 md:w-9"
        >
          <BackIcon size={18} />
        </button>
        {searchOpen ? (
          <div className="relative min-w-0 flex-1">
            <SearchIcon
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim"
            />
            <input
              autoFocus
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setSearchOpen(false)
                  setSearchQuery('')
                }
              }}
              placeholder={t('chat.groups.searchPlaceholder')}
              aria-label={t('chat.groups.searchPlaceholder')}
              maxLength={80}
              className="h-9 w-full min-w-0 rounded-full border border-line bg-base/50 pl-9 pr-3 text-base text-fg placeholder:text-dim focus:border-accent/60 focus:outline-none sm:text-xs"
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setInfoOpen(true)}
            aria-label={t('chat.groups.info')}
            title={t('chat.groups.info')}
            className="-m-1 flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1 text-left transition-colors hover:bg-fg/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            <ProfileAvatar
              name={group.name}
              avatarUrl={group.avatar}
              className="h-9 w-9 shrink-0 rounded-2xl text-sm ring-1 ring-line"
              iconSize={15}
            />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-fg">{group.name}</span>
              <span className="mt-0.5 block h-4 truncate text-[11px] leading-4 text-dim">
                {typingLabel ? (
                  <span className="text-[10px] font-medium text-accent">{typingLabel}</span>
                ) : (
                  t('chat.groups.members', { n: group.members.length })
                )}
              </span>
            </span>
          </button>
        )}
        {searchOpen ? (
          <button
            type="button"
            onClick={() => {
              if (searchQuery.trim()) setSearchQuery('')
              else {
                setSearchOpen(false)
                setSearchQuery('')
              }
            }}
            aria-label={t('chat.closeSearch')}
            title={t('chat.closeSearch')}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:h-9 md:w-9"
          >
            <CloseIcon size={14} />
          </button>
        ) : selectMode ? (
          <button
            type="button"
            disabled={selectBusy || selectedIds.size === 0}
            onClick={() => void deleteSelectedMessages()}
            aria-label={t('chat.deleteSelected')}
            title={t('chat.deleteSelected')}
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-red-400/30 bg-red-500/10 px-2.5 text-[11px] font-semibold text-red-300 transition-colors hover:bg-red-500/20 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:h-9"
          >
            <TrashIcon size={14} />
            <span className="tnum">{selectedIds.size}</span>
            <span className="whitespace-nowrap">{t('chat.delete')}</span>
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                setSearchOpen((open) => !open)
                if (searchOpen) setSearchQuery('')
              }}
              aria-label={t('chat.searchInChat')}
              aria-pressed={searchOpen}
              title={t('chat.searchInChat')}
              className={`grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:h-9 md:w-9 ${
                searchOpen ? 'bg-accent/15 text-accent' : 'text-dim hover:bg-fg/[0.07] hover:text-fg'
              }`}
            >
              <SearchIcon size={16} />
            </button>
            {(call.joined || call.status === 'connecting' || call.participants.length > 0 || Boolean(call.error)) ? (
              <button
                type="button"
                onClick={() => setCallOpen(true)}
                aria-label={t('chat.groups.callIndicator')}
                title={t('chat.groups.callIndicator')}
                className="inline-flex h-11 shrink-0 items-center gap-1 rounded-full border border-line/70 bg-fg/[0.04] px-1 transition-colors hover:bg-fg/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:h-9"
              >
                {call.participants.length > 0 ? (
                  <>
                    <span className="flex items-center -space-x-2">
                      {call.participants.slice(0, 2).map((participant) => {
                        const member = group.members.find((item) => item.userId === participant.userId)
                        const speaking = call.activeSpeakerId === participant.userId
                        return (
                          <span
                            key={participant.userId}
                            className={`relative rounded-full ring-2 ${speaking ? 'ring-accent' : 'ring-raised'}`}
                          >
                            <ProfileAvatar
                              name={participant.name}
                              avatarUrl={member?.avatarUrl ?? null}
                              className="h-7 w-7 rounded-full text-[10px]"
                              iconSize={12}
                            />
                            {participant.muted && (
                              <span
                                aria-hidden="true"
                                className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border border-raised bg-red-400"
                              />
                            )}
                          </span>
                        )
                      })}
                    </span>
                    {call.participants.length > 2 && (
                      <span className="tnum px-0.5 text-[10px] font-semibold text-dim">
                        +{call.participants.length - 2}
                      </span>
                    )}
                  </>
                ) : (
                  <span
                    aria-hidden="true"
                    className={`grid h-7 w-7 place-items-center rounded-full ${
                      call.joined ? 'bg-emerald-500/15 text-emerald-400' : 'bg-accent/15 text-accent'
                    }`}
                  >
                    <MicIcon size={13} />
                  </span>
                )}
              </button>
            ) : (
              <GroupHeaderMenu
                callJoined={call.joined}
                callConnecting={false}
                isOwner={isOwner}
                shareTrackDisabled={!nowTrack}
                scrollFirstDisabled={messages.length === 0}
                clearDisabled={messages.length === 0}
                onOpenCall={() => {
                  setCallOpen(true)
                  if (!call.joined && call.status !== 'connecting') void call.join(me?.muted)
                }}
                onShareTrack={shareCurrentTrack}
                onScrollToFirst={jumpToFirstMessage}
                onClearHistory={() => {
                  setGroupError(null)
                  setGroupConfirm('clear')
                }}
                onRequestLifecycle={() => {
                  setGroupError(null)
                  setGroupConfirm(isOwner ? 'delete' : 'leave')
                }}
              />
            )}
          </>
        )}
      </div>

      {/* Group listening + voice call bars (in flow, never overlap composer or PlayerBar) */}
      <div className="mx-2 mt-2 flex min-w-0 shrink-0 flex-col gap-1.5 sm:mx-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-2xl border border-line/70 bg-raised/95 px-2.5 py-2 shadow-[0_10px_26px_-22px_rgba(0,0,0,0.7)]">
          <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent/10 text-accent">
            <NoteIcon size={14} />
          </span>
          <button
            type="button"
            onClick={() => setQueueOpen(true)}
            aria-label={t('chat.groups.openQueue')}
            title={t('chat.groups.openQueue')}
            className="-m-1 min-w-0 flex-1 basis-32 rounded-xl p-1 text-left transition-colors hover:bg-fg/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            {stageTrack ? (
              <>
                <span className="block truncate text-[10px] font-medium uppercase tracking-[0.1em] text-accent">
                  {remoteFresh && remote?.track
                    ? t('chat.groups.addedBy', { name: remote.byName })
                    : t('chat.groups.listenNow')}
                </span>
                <span className="block truncate text-xs font-semibold text-fg">
                  {stageTrack.title}
                  <span className="font-normal text-dim"> · {stageTrack.artist}</span>
                </span>
                {stageQueueLength > 1 && (
                  <span className="block truncate text-[10px] text-dim">
                    {t('chat.groups.queueCount', { n: stageQueueLength })} · {t('chat.groups.openQueue')}
                  </span>
                )}
              </>
            ) : (
              <>
                <span className="block truncate text-[10px] font-medium uppercase tracking-[0.1em] text-dim">
                  {t('chat.groups.listenTitle')}
                </span>
                <span className="block truncate text-[11px] text-dim">{t('chat.groups.listenEmpty')}</span>
              </>
            )}
          </button>
          {stageTrack && (
            <span aria-hidden="true" className="hidden h-9 w-9 shrink-0 overflow-hidden rounded-lg sm:block">
              <Artwork track={stageTrack} className="h-full w-full" />
            </span>
          )}
          <span className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              disabled={!canControl}
              onClick={() => session.skip('prev')}
              aria-label={t('chat.groups.trackPrev')}
              title={!canControl ? t('chat.groups.listenViewOnly') : t('chat.groups.trackPrev')}
              className="grid h-11 w-11 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:h-9 md:w-9"
            >
              <PrevIcon size={14} />
            </button>
            <button
              type="button"
              disabled={!canControl}
              onClick={() => session.togglePlay()}
              aria-label={stagePlaying ? t('chat.groups.trackPause') : t('chat.groups.trackPlay')}
              title={!canControl ? t('chat.groups.listenViewOnly') : stagePlaying ? t('chat.groups.trackPause') : t('chat.groups.trackPlay')}
              className="grid h-11 w-11 place-items-center rounded-full bg-accent text-on-accent transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:h-9 md:w-9"
            >
              {stagePlaying ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
            </button>
            <button
              type="button"
              disabled={!canControl}
              onClick={() => session.skip('next')}
              aria-label={t('chat.groups.trackNext')}
              title={!canControl ? t('chat.groups.listenViewOnly') : t('chat.groups.trackNext')}
              className="grid h-11 w-11 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg disabled:cursor-not-allowed disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:h-9 md:w-9"
            >
              <NextIcon size={14} />
            </button>
          </span>
          {!session.connected && (
            <span className="w-full min-w-0 truncate text-[10px] text-dim">{t('chat.groups.listenDisconnected')}</span>
          )}
          {!canControl && (
            <span className="w-full min-w-0 truncate text-[10px] text-dim">{t('chat.groups.listenViewOnly')}</span>
          )}
        </div>

      </div>

      {/* Remote call audio elements */}
      <div className="hidden" aria-hidden="true">
        {Object.entries(call.remoteStreams).map(([userId, stream]) => (
          <audio
            key={userId}
            autoPlay
            playsInline
            ref={(el) => {
              if (!el) return
              if (el.srcObject !== stream) el.srcObject = stream
              void el.play().catch(() => undefined)
            }}
          />
        ))}
      </div>

      {/* Pinned banner */}
      {pinnedMessage && (
        <div className="mx-2 mt-1.5 flex min-w-0 shrink-0 items-center gap-1.5 rounded-xl border border-accent/25 bg-raised/90 px-2.5 py-1.5 sm:mx-3">
          <span aria-hidden="true" className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent/12 text-accent">
            <CheckIcon size={12} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[10px] font-semibold uppercase tracking-[0.1em] text-accent">{t('chat.groups.pinned')}</span>
            <span className="block truncate text-[11px] text-dim">
              <PreviewText text={pinnedMessage.text || t(pinnedMessage.kind === 'image' ? 'chat.imageMessage' : pinnedMessage.kind === 'voice' ? 'chat.voiceMessage' : 'chat.deleted')} />
            </span>
          </span>
          {isAdmin && (
            <button
              type="button"
              onClick={() => void togglePin(pinnedMessage)}
              aria-label={t('chat.groups.unpinMessage')}
              title={t('chat.groups.unpinMessage')}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:h-8 md:w-8"
            >
              <CloseIcon size={13} />
            </button>
          )}
        </div>
      )}

      {/* Messages */}
      <div
        ref={listRef}
        className="chat-scroll min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-2.5 py-3 sm:px-4"
      >
        {loading ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <p className="text-xs text-dim">{t('common.loading')}</p>
          </div>
        ) : loadError ? (
          <div className="mx-auto flex max-w-xs flex-col items-center gap-2 rounded-2xl border border-line/60 bg-raised/85 px-4 py-5 text-center">
            <p className="break-words text-xs text-red-400">{t(loadError)}</p>
            <button
              type="button"
              onClick={() => {
                setLoading(true)
                setLoadError(null)
                fetchGroupMessages(group.id, selfId)
                  .then((list) => {
                    if (aliveRef.current) setMessages(sortMessages(list))
                  })
                  .catch(() => {
                    if (aliveRef.current) setLoadError('chat.groups.loadFailed')
                  })
                  .finally(() => {
                    if (aliveRef.current) setLoading(false)
                  })
              }}
              className="min-h-11 rounded-full border border-line/70 px-3 text-[11px] font-medium text-fg hover:bg-fg/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              {t('chat.groups.retry')}
            </button>
          </div>
        ) : visibleMessages.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-5 py-10 text-center">
            <span aria-hidden="true" className="grid h-11 w-11 place-items-center rounded-2xl border border-line/70 bg-raised/70 text-dim"            >
              {trimmedSearch ? <SearchIcon size={18} /> : <UsersIcon size={18} />}
            </span>
            <p className="max-w-[16rem] break-words text-balance text-xs leading-relaxed text-dim">
              {trimmedSearch ? t('chat.groups.searchEmpty') : t('chat.pickPartner')}
            </p>
          </div>
        ) : (
          <ul className="flex min-w-0 flex-col gap-2.5">
            {visibleMessages.map((message) => {
              const mine = message.from === 'me' || message.senderId === selfId
              const sender = group.members.find((member) => member.userId === message.senderId)
              const name = senderName(message)
              const target = message.replyTo ? messages.find((item) => item.id === message.replyTo) : undefined
              const reactions = message.reactions ?? []
              const grouped = new Map<string, { count: number; mine: boolean }>()
              for (const reaction of reactions) {
                const entry = grouped.get(reaction.emoji) ?? { count: 0, mine: false }
                entry.count += 1
                if (reaction.userId === selfId || (reaction.from === 'me' && !reaction.userId)) entry.mine = true
                grouped.set(reaction.emoji, entry)
              }
              return (
                <li key={message.id} className={`group flex min-w-0 items-end gap-1.5 sm:gap-2 ${mine ? 'justify-end' : 'justify-start'}`}>
                  {selectMode && !mine && (
                    <span
                      aria-hidden="true"
                      className={`mb-1 grid h-5 w-5 shrink-0 place-items-center rounded-full border transition-colors motion-reduce:transition-none ${
                        selectedIds.has(message.id) ? 'border-accent bg-accent text-on-accent' : 'border-line-strong text-transparent'
                      }`}
                    >
                      <CheckIcon size={11} />
                    </span>
                  )}
                  {!mine && (
                    <ProfileAvatar
                      name={name}
                      avatarUrl={sender?.avatarUrl ?? null}
                      className="mb-1 block h-7 w-7 shrink-0 self-end rounded-full text-[10px] ring-1 ring-line sm:h-8 sm:w-8 sm:text-[11px]"
                      iconSize={12}
                    />
                  )}
                  <div className={`flex min-w-0 max-w-[50%] flex-col md:max-w-[40%] ${mine ? 'items-end' : 'items-start'}`}>
                    <div
                      onContextMenu={(event) => {
                        event.preventDefault()
                        cancelLongPress()
                        openMessageMenu(message.id, event.clientX, event.clientY)
                      }}
                      onTouchStart={(event) => onBubbleTouchStart(event, message.id)}
                      onTouchMove={onBubbleTouchMove}
                      onTouchEnd={cancelLongPress}
                      onTouchCancel={cancelLongPress}
                      onClick={() => {
                        if (selectMode) toggleSelected(message.id)
                      }}
                      className={`relative w-fit min-w-0 max-w-full text-sm leading-snug shadow-[0_8px_22px_-20px_rgba(0,0,0,0.7)] ${
                        message.voice
                          ? `rounded-2xl border px-2.5 py-2.5 ${
                              mine
                                ? 'rounded-br-md border-accent/30 bg-accent/[0.14] text-fg'
                                : 'rounded-bl-md border-line/80 bg-raised/95 text-fg'
                            }`
                          : `rounded-2xl px-3 py-2 ${
                              mine
                                ? 'rounded-br-md bg-accent text-on-accent'
                                : 'rounded-bl-md border border-line/70 bg-raised/95 text-fg'
                            }`
                      } ${message.status === 'failed' ? 'opacity-70 ring-1 ring-red-400/50' : ''} ${
                        selectMode ? 'cursor-pointer' : ''
                      }`}
                    >
                      {!mine && (
                        <span className="mb-0.5 block max-w-full truncate text-[11px] font-semibold leading-tight text-accent">
                          {name}
                        </span>
                      )}
                      {target && (
                        <span
                          className={`mb-1.5 block min-w-0 rounded-xl border-l-2 px-2 py-1 text-[11px] ${
                            mine ? 'border-on-accent/60 bg-on-accent/10 text-on-accent/85' : 'border-accent/60 bg-accent/[0.07] text-dim'
                          }`}
                        >
                          <span className="block truncate text-[10px] font-semibold">{senderName(target)}</span>
                          <span className="line-clamp-2 break-words">
                            <PreviewText text={target.text || t(target.kind === 'image' ? 'chat.imageMessage' : target.kind === 'voice' ? 'chat.voiceMessage' : 'chat.deleted')} />
                          </span>
                        </span>
                      )}
                      {message.image && (
                        <button
                          type="button"
                          onClick={() => setLightbox(message.image ?? null)}
                          aria-label={t('chat.imageMessage')}
                          className="mb-1.5 block min-w-0 overflow-hidden rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                        >
                          <img
                            src={message.image}
                            alt={t('chat.imageMessage')}
                            loading="lazy"
                            decoding="async"
                            className="max-h-72 w-auto max-w-full rounded-xl object-cover"
                          />
                        </button>
                      )}
                      {message.voice && (() => {
                        const activeVoice = playingVoiceId === message.id
                        const elapsedVoice = activeVoice ? voiceTime : 0
                        const totalVoice = message.voice.duration
                        const voicePct = totalVoice > 0 ? Math.min(100, Math.max(0, (elapsedVoice / totalVoice) * 100)) : 0
                        return (
                          <div className="mb-1 min-w-0">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() => void toggleVoice(message)}
                                aria-label={activeVoice ? t('chat.pauseVoice') : t('chat.playVoice')}
                                title={activeVoice ? t('chat.pauseVoice') : t('chat.playVoice')}
                                className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition-transform duration-150 hover:scale-105 active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                              >
                                {activeVoice ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
                              </button>
                              <span className="min-w-0 flex-1">
                                <span className="block w-36 max-w-full min-w-0 sm:w-40">
                                  <VoiceWaveform
                                    pct={voicePct}
                                    peaks={message.voice.peaks}
                                    seed={message.id}
                                    onScrub={(ratio) => {
                                      const audio = voiceAudioRef.current
                                      if (activeVoice && audio && Number.isFinite(audio.duration) && audio.duration > 0) {
                                        audio.currentTime = Math.min(audio.duration, Math.max(0, ratio * audio.duration))
                                        setVoiceTime(audio.currentTime)
                                      }
                                    }}
                                    label={t('chat.voiceMessage')}
                                    className="h-7"
                                  />
                                </span>
                                <span className="mt-1 flex min-w-0 items-center justify-between gap-2 text-[10px] text-dim">
                                  <span className="min-w-0 truncate">{t('chat.voiceMessage')}</span>
                                  <span className="flex shrink-0 items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={cycleVoiceRate}
                                      aria-label={`${t('chat.voiceSpeed')}: ${voiceSpeedLabel(voiceRate)}`}
                                      title={t('chat.voiceSpeed')}
                                      className="tnum inline-flex h-5 items-center rounded-full border border-accent/45 bg-accent/15 px-1.5 text-[10px] font-medium text-accent transition-colors hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                                    >
                                      {voiceSpeedLabel(voiceRate)}
                                    </button>
                                    <span className="tnum">
                                      {elapsedVoice > 0.05
                                        ? `${formatTime(elapsedVoice)} / ${formatTime(totalVoice)}`
                                        : formatTime(message.voice.duration)}
                                    </span>
                                  </span>
                                </span>
                              </span>
                            </div>
                          </div>
                        )
                      })()}
                      {message.track && (
                        <button
                          type="button"
                          disabled={selectMode}
                          onClick={() => {
                            const track = message.track
                            if (track) usePlayer.getState().playQueue([track], 0, { type: 'library' })
                          }}
                          className={`mb-1.5 flex min-w-0 max-w-full items-center gap-2 rounded-xl border p-2 text-left transition-colors disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
                            mine
                              ? 'border-on-accent/25 bg-on-accent/10 hover:bg-on-accent/15'
                              : 'border-line/70 bg-fg/[0.03] hover:bg-fg/[0.06]'
                          }`}
                        >
                          <span className="h-9 w-9 shrink-0 overflow-hidden rounded-lg">
                            <Artwork track={message.track} className="h-full w-full" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold">{message.track.title}</span>
                            <span className={`block truncate text-[10px] ${mine ? 'text-on-accent/75' : 'text-dim'}`}>
                              {message.track.artist}
                            </span>
                          </span>
                          <PlayIcon size={14} className="shrink-0" />
                        </button>
                      )}
                      {message.text && (
                        <MessageText text={message.text} {...(trimmedSearch ? { highlight: trimmedSearch } : {})} />
                      )}
                    </div>

                    <span className="tnum mt-0.5 flex items-center gap-1 px-1 text-[10px] text-dim/80">
                      {message.editedAt && <span>{t('chat.edited')}</span>}
                      {message.pinned && <span>{t('chat.groups.pinned')}</span>}
                      <span className="shrink-0">{messageClock(message.createdAt)}</span>
                      {mine && message.status === 'failed' && <span className="font-semibold text-red-300">{t('chat.sendFailed')}</span>}
                    </span>

                    {grouped.size > 0 && (
                      <div className="mt-1 flex min-w-0 flex-wrap gap-1">
                        {[...grouped.entries()].map(([emoji, info]) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => void toggleReaction(message, emoji)}
                            aria-label={`${emoji} ${info.count}`}
                            aria-pressed={info.mine}
                            className={`inline-flex min-h-8 items-center gap-1 rounded-full border px-2 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
                              info.mine ? 'border-accent/50 bg-accent/12 text-fg' : 'border-line/70 bg-raised/80 text-dim hover:text-fg'
                            }`}
                          >
                            <span className="inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center overflow-hidden [&>img]:h-full [&>img]:w-full [&>span]:text-[13px] [&>span]:leading-none">
                              <AppleEmoji emoji={emoji} />
                            </span>
                            <span className="tnum">{info.count}</span>
                          </button>
                        ))}
                      </div>
                    )}

                  </div>
                  {selectMode && mine && (
                    <span
                      aria-hidden="true"
                      className={`mb-1 grid h-5 w-5 shrink-0 place-items-center rounded-full border transition-colors motion-reduce:transition-none ${
                        selectedIds.has(message.id) ? 'border-accent bg-accent text-on-accent' : 'border-line-strong text-transparent'
                      }`}
                    >
                      <CheckIcon size={11} />
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {/* Hidden audio elements */}
      <audio
        ref={voiceAudioRef}
        preload="none"
        onTimeUpdate={(event) => setVoiceTime(event.currentTarget.currentTime)}
        onEnded={() => {
          setPlayingVoiceId(null)
          setVoiceTime(0)
        }}
      />
      <audio
        ref={previewAudioRef}
        preload="none"
        onTimeUpdate={(event) => setPreviewTime(event.currentTarget.currentTime)}
        onEnded={() => {
          setPreviewPlaying(false)
          setPreviewTime(0)
        }}
      />

      {/* Composer */}
      <div className="shrink-0 px-2 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] pt-1.5 sm:px-3 sm:pb-3">
        <form
          onSubmit={submit}
          className="relative min-w-0 rounded-[22px] border border-line/70 bg-raised px-2 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_14px_34px_-24px_rgba(0,0,0,0.75)]"
        >
          {error && (
            <p role="alert" className="mb-2 break-words rounded-xl border border-red-400/35 bg-red-500/[0.08] px-2.5 py-1.5 text-[11px] leading-relaxed text-red-400">
              {t(error)}
            </p>
          )}

          {editingId && (
            <div className="mb-1 flex min-w-0 items-center gap-1.5 rounded-lg border border-accent/25 bg-accent/[0.06] px-2 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="block text-[10px] font-medium uppercase tracking-[0.12em] text-accent">{t('chat.editing')}</span>
                <span className="mt-0 block truncate text-xs text-dim"><PreviewText text={editingTarget?.text ?? ''} /></span>
              </span>
              <button
                type="button"
                onClick={resetComposer}
                aria-label={t('chat.cancel')}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-dim hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:h-8 md:w-8"
              >
                <CloseIcon size={12} />
              </button>
            </div>
          )}
          {replyTo && !editingId && (
            <div className="mb-1 flex min-w-0 items-center gap-1.5 rounded-lg border border-accent/25 bg-accent/[0.06] px-2 py-1.5">
              <span className="min-w-0 flex-1">
                <span className="block text-[10px] font-medium uppercase tracking-[0.12em] text-accent">{t('chat.replyTo')}</span>
                <span className="mt-0 block truncate text-xs text-dim">
                  <PreviewText text={replyTarget?.text || (replyTarget ? t(replyTarget.kind === 'image' ? 'chat.imageMessage' : replyTarget.kind === 'voice' ? 'chat.voiceMessage' : 'chat.deleted') : '')} />
                </span>
              </span>
              <button
                type="button"
                onClick={() => setReplyTo(null)}
                aria-label={t('chat.cancel')}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-dim hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:h-8 md:w-8"
              >
                <CloseIcon size={12} />
              </button>
            </div>
          )}

          {pendingImage && (
            <div className="mb-2 flex min-w-0 items-start gap-2.5 rounded-2xl border border-line bg-base/40 p-2.5">
              <img src={pendingImage} alt={t('chat.imageMessage')} decoding="async" className="aspect-[4/3] w-24 shrink-0 rounded-xl object-cover" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-fg">{t('chat.imageMessage')}</p>
                <button
                  type="button"
                  onClick={() => setPendingImage(null)}
                  className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-line bg-fg/[0.05] px-3 text-[11px] text-dim transition-colors hover:text-fg sm:min-h-8"
                >
                  <CloseIcon size={12} />
                  {t('chat.removeImage')}
                </button>
              </div>
            </div>
          )}

          {pendingVoice && (
            <div className="mb-2 flex min-w-0 items-center gap-2.5 rounded-2xl border border-line bg-base/40 p-2.5">
              <button
                type="button"
                onClick={() => void togglePreview()}
                aria-label={previewPlaying ? t('chat.pauseVoice') : t('chat.playVoice')}
                title={previewPlaying ? t('chat.pauseVoice') : t('chat.playVoice')}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition-transform hover:scale-105 active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
              >
                {previewPlaying ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
              </button>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-fg">{t('chat.voicePreview')}</p>
                <VoiceWaveform
                  pct={pendingVoice.duration > 0 ? Math.min(100, Math.max(0, (previewTime / pendingVoice.duration) * 100)) : 0}
                  peaks={pendingVoice.peaks}
                  seed="group-voice-preview"
                  onScrub={(ratio) => {
                    const el = previewAudioRef.current
                    if (el && Number.isFinite(el.duration) && el.duration > 0) {
                      el.currentTime = Math.min(el.duration, Math.max(0, ratio * el.duration))
                      setPreviewTime(el.currentTime)
                    }
                  }}
                  label={t('chat.voicePreview')}
                  className="mt-1 h-5"
                />
                <span className="tnum mt-0.5 block text-[10px] text-dim">
                  {formatTime(previewTime)} / {formatTime(pendingVoice.duration)}
                </span>
              </div>
              <button
                type="button"
                onClick={discardPreview}
                aria-label={t('chat.removeImage')}
                title={t('chat.removeImage')}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-dim hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
              >
                <CloseIcon size={14} />
              </button>
            </div>
          )}

          {emojiOpen && (
            <div className="absolute bottom-[calc(100%+0.5rem)] left-0 z-30 w-[min(20rem,calc(100vw-2rem))] min-w-0 max-w-full rounded-2xl border border-line/70 bg-raised p-2.5 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.85)]">
              <EmojiPicker
                onPick={(emoji) => {
                  setText((prev) => prev + emoji)
                  textareaRef.current?.focus()
                }}
              />
            </div>
          )}

          {recording ? (
            <div className="flex min-w-0 items-center gap-2.5 px-1 py-1">
              <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500 motion-reduce:animate-none" />
              <span className="min-w-0 flex-1 truncate text-xs text-fg" role="status" aria-live="polite">
                {t('chat.recording')} <span className="tnum">{formatTime(recElapsed)}</span>
              </span>
              <button
                type="button"
                onClick={toggleRecording}
                aria-label={t('chat.stopRecording')}
                title={t('chat.stopRecording')}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-red-500 text-white transition-transform active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
              >
                <CheckIcon size={16} />
              </button>
            </div>
          ) : (
            <div className="flex min-w-0 items-end gap-1">
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                aria-label={t('chat.attachImage')}
                title={t('chat.attachImage')}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
              >
                <ImageIcon size={17} />
              </button>
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden" onChange={(event) => void onPickImage(event)} />
              <textarea
                ref={textareaRef}
                value={text}
                onChange={(event) => {
                  const value = event.target.value
                  setText(value)
                  if (value.trim().length > 0) notifyGroupTyping()
                  else stopGroupTyping()
                }}
                onBlur={stopGroupTyping}
                onKeyDown={onComposerKeyDown}
                rows={1}
                maxLength={4000}
                placeholder={t('chat.groups.messagePlaceholder')}
                aria-label={t('chat.groups.messagePlaceholder')}
                className="max-h-28 min-h-9 min-w-0 flex-1 resize-none overflow-y-auto bg-transparent px-2 py-1.5 text-base leading-5 text-fg placeholder:text-dim focus:outline-none sm:text-[13px]"
              />
              <button
                type="button"
                onClick={() => setEmojiOpen((open) => !open)}
                aria-label={t('chat.emoji')}
                aria-expanded={emojiOpen}
                title={t('chat.emoji')}
                className={`grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
                  emojiOpen ? 'bg-accent/15 text-accent' : 'text-dim hover:bg-fg/[0.07] hover:text-fg'
                }`}
              >
                <EmojiIcon size={17} />
              </button>
              {hasComposerContent ? (
                <button
                  type="submit"
                  disabled={!canSend && !editingId}
                  aria-label={t('chat.send')}
                  title={t('chat.send')}
                  className="grid h-11 w-11 shrink-0 animate-fade place-items-center rounded-full bg-accent text-on-accent transition-[opacity,transform] duration-150 hover:opacity-90 active:scale-95 disabled:opacity-35 motion-reduce:animate-none motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                >
                  <SendIcon size={17} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={toggleRecording}
                  aria-label={t('chat.recordVoice')}
                  title={t('chat.recordVoice')}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition-[opacity,transform] duration-150 hover:opacity-90 active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                >
                  <MicIcon size={17} />
                </button>
              )}
            </div>
          )}
        </form>
      </div>

      {/* Modals */}
      {infoOpen && (
        <GroupInfoPanel
          selfId={selfId}
          group={group}
          messages={messages}
          callJoined={call.joined}
          onMuteMember={call.muteMember}
          onEndCall={call.endCall}
          onGroupChange={onGroupChange}
          onClose={() => setInfoOpen(false)}
          onOpenWallpaper={() => {
            setInfoOpen(false)
            setWallpaperOpen(true)
          }}
          onExit={(reason) => {
            setInfoOpen(false)
            onRemoved(group.id, reason)
          }}
          onNotice={(key, params) => showToast({ tone: 'success', key, params })}
        />
      )}
      {wallpaperOpen && (
        <ChatWallpaperModal
          value={wallpaper}
          onSelect={onPickWallpaper}
          onClose={() => setWallpaperOpen(false)}
        />
      )}
      {queueOpen && (
        <GroupQueueDialog canControl={canControl} onClose={() => setQueueOpen(false)} />
      )}
      {callOpen && (
        <GroupCallModal
          selfId={selfId}
          members={group.members}
          participants={call.participants}
          activeSpeakerId={call.activeSpeakerId}
          joined={call.joined}
          status={call.status}
          localMuted={call.localMuted}
          error={call.error}
          onToggleMute={call.toggleMute}
          onLeave={call.leave}
          onJoin={() => void call.join(me?.muted)}
          onClearError={call.clearError}
          onMinimize={() => setCallOpen(false)}
        />
      )}
      {groupConfirm && (
        <ConfirmDialog
          title={t(
            groupConfirm === 'clear'
              ? 'chat.clearHistory'
              : groupConfirm === 'delete'
                ? 'chat.groups.deleteConfirmTitle'
                : 'chat.groups.leaveConfirmTitle',
          )}
          body={t(
            groupConfirm === 'clear'
              ? 'chat.groups.clearHistoryConfirmBody'
              : groupConfirm === 'delete'
                ? 'chat.groups.deleteConfirmBody'
                : 'chat.groups.leaveConfirmBody',
            { name: group.name },
          )}
          confirmLabel={t(
            groupConfirm === 'clear'
              ? 'chat.clearConfirm'
              : groupConfirm === 'delete'
                ? 'chat.groups.delete'
                : 'chat.groups.leave',
          )}
          busy={groupBusy}
          error={groupError ? t(groupError) : null}
          onConfirm={() => void confirmGroupLifecycle()}
          onCancel={() => {
            if (!groupBusy) {
              setGroupConfirm(null)
              setGroupError(null)
            }
          }}
        />
      )}
      {ctxMenu && ctxMessage && createPortal(
        <div
          ref={ctxMenuRef}
          role="menu"
          aria-label={t('chat.messageMenu')}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return
            const items = Array.from(
              ctxMenuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [],
            )
            if (items.length === 0) return
            event.preventDefault()
            const current = items.indexOf(document.activeElement as HTMLButtonElement)
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? items.length - 1
                  : event.key === 'ArrowDown'
                    ? (current + 1 + items.length) % items.length
                    : (current - 1 + items.length) % items.length
            items[next]?.focus()
          }}
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
          className="fixed z-[150] w-[min(15rem,calc(100vw-1rem))] max-h-[calc(100dvh-1rem)] overflow-y-auto overscroll-contain rounded-2xl border border-line bg-raised/95 p-1.5 text-sm shadow-[0_18px_50px_rgba(0,0,0,0.55)] backdrop-blur-xl"
        >
          <div className="mb-1 flex items-center justify-between gap-0.5 border-b border-line px-1 pb-1.5">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                role="menuitem"
                aria-label={t('chat.react') + ' ' + emoji}
                onClick={() => void toggleReaction(ctxMessage, emoji)}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-base transition-transform duration-100 hover:scale-110 hover:bg-fg/[0.09] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
              >
                <AppleEmoji emoji={emoji} />
              </button>
            ))}
            <button
              type="button"
              aria-label={t('chat.moreReactions')}
              title={t('chat.moreReactions')}
              aria-expanded={ctxExpanded}
              onClick={() => setCtxExpanded((open) => !open)}
              className={`grid h-7 w-7 shrink-0 place-items-center rounded-full transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                ctxExpanded ? 'bg-accent/15 text-accent' : 'text-dim hover:bg-fg/[0.09] hover:text-fg'
              }`}
            >
              {ctxExpanded ? <ChevronUpIcon size={13} /> : <ChevronDownIcon size={13} />}
            </button>
          </div>

          {ctxExpanded && (
            <div className="mb-1 border-b border-line px-1 pb-2">
              <EmojiPicker onPick={(emoji) => void toggleReaction(ctxMessage, emoji)} />
            </div>
          )}

          {!ctxExpanded && (() => {
            const itemClass =
              'flex w-full min-w-0 items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13px] text-fg transition-colors hover:bg-fg/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70'
            return (
              <div className="flex min-w-0 flex-col">
                <button
                  type="button"
                  role="menuitem"
                  className={itemClass}
                  onClick={() => {
                    setCtxMenu(null)
                    setReplyTo(ctxMessage.id)
                    setEditingId(null)
                    setEmojiOpen(false)
                    textareaRef.current?.focus()
                  }}
                >
                  {t('chat.reply')}
                </button>
                {ctxMessage.text && (
                  <button
                    type="button"
                    role="menuitem"
                    className={itemClass}
                    onClick={() => void copyMessage(ctxMessage)}
                  >
                    {t('chat.copy')}
                  </button>
                )}
                {ctxCanEdit && (
                  <button
                    type="button"
                    role="menuitem"
                    className={itemClass}
                    onClick={() => {
                      setCtxMenu(null)
                      setEditingId(ctxMessage.id)
                      setReplyTo(null)
                      setText(ctxMessage.text ?? '')
                      setEmojiOpen(false)
                      textareaRef.current?.focus()
                    }}
                  >
                    {t('chat.edit')}
                  </button>
                )}
                {ctxCanPin && (
                  <button
                    type="button"
                    role="menuitem"
                    className={itemClass}
                    onClick={() => {
                      setCtxMenu(null)
                      void togglePin(ctxMessage)
                    }}
                  >
                    {ctxMessage.pinned ? t('chat.groups.unpinMessage') : t('chat.groups.pinMessage')}
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className={itemClass}
                  onClick={() => enterSelectMode(ctxMessage.id)}
                >
                  {t('chat.select')}
                </button>
                {ctxCanDelete && (
                  <button
                    type="button"
                    role="menuitem"
                    className={`${itemClass} text-red-300 hover:bg-red-500/10`}
                    onClick={() => {
                      const target = ctxMessage
                      setCtxMenu(null)
                      setDeleteError(null)
                      setConfirmDelete(target)
                    }}
                  >
                    {t('chat.groups.deleteForEveryone')}
                  </button>
                )}
              </div>
            )
          })()}
        </div>,
        document.body,
      )}
      {lightbox && (
        <ImageLightbox src={lightbox} alt={t('chat.imageMessage')} onClose={() => setLightbox(null)} />
      )}
      {confirmDelete && (
        <ConfirmDialog
          title={t('chat.groups.deleteForEveryone')}
          body={t('chat.groups.deleteMessageConfirmBody')}
          confirmLabel={t('chat.groups.deleteForEveryone')}
          busy={deleteBusy}
          error={deleteError ? t(deleteError) : null}
          onConfirm={() => void confirmDeleteMessage()}
          onCancel={() => {
            if (!deleteBusy) {
              setConfirmDelete(null)
              setDeleteError(null)
            }
          }}
        />
      )}

      <ToastViewport thread>
        {toast && (
          <Toast
            key={`${toast.tone}:${toast.key}:${toast.undo?.id ?? ''}`}
            tone={toast.tone}
            duration={toast.undo ? 6000 : 4000}
            onDismiss={() => setToast(null)}
            {...(toast.undo
              ? {
                  actionLabel: t('chat.groups.undo'),
                  onAction: () => void undoDelete(toast.undo as ChatMessage),
                }
              : {})}
          >
            {t(toast.key, toast.params)}
          </Toast>
        )}
      </ToastViewport>
    </div>
  )
}
