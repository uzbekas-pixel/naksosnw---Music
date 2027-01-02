import {
  Fragment,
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
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Link } from 'react-router-dom'
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  MicIcon,
  NoteIcon,
  PauseIcon,
  UsersIcon,
  PlayIcon,
  SearchIcon,
  TrashIcon,
} from '@/components/icons'
import {
  BackIcon,
  ChatIcon,
  CheckIcon,
  EmojiIcon,
  ImageIcon,
  SendIcon,
  SparkleIcon,
  UserIcon,
} from '@/components/icons-extra'
import { AppleEmoji, EmojiText } from '@/components/chat/AppleEmoji'
import { hasEmoji } from '@/components/chat/emojiText'
import { EmojiPicker } from '@/components/chat/EmojiPicker'
import { Toast, ToastViewport } from '@/components/ui/Toast'
import { QUICK_REACTIONS } from '@/components/chat/emojiData'
import { MessageText, PreviewText } from '@/components/chat/MessageText'
import { PartnerInfoModal } from '@/components/chat/PartnerInfoModal'
import { VoiceWaveform } from '@/components/chat/VoiceWaveform'
import { SharedStage } from '@/components/chat/SharedStage'
import { ImageLightbox } from '@/components/chat/ImageLightbox'
import { ChatHeaderMenu } from '@/components/chat/ChatHeaderMenu'
import { ChatWallpaperModal } from '@/components/chat/ChatWallpaperModal'
import { ConfirmDialog } from '@/components/chat/ConfirmDialog'
import { ChatWelcomeSticker } from '@/components/chat/ChatWelcomeSticker'
import { ChatTabs, type ChatTab } from '@/components/chat/ChatTabs'
import { FriendsPanel } from '@/components/chat/FriendsPanel'
import { GroupsPanel } from '@/components/chat/GroupsPanel'
import { GroupChatRoom } from '@/components/chat/GroupChatRoom'
import { fetchMyGroups, type ChatGroup } from '@/services/groups'
import { useChatTyping } from '@/hooks/useChatTyping'
import { useListenTogether } from '@/hooks/useListenTogether'
import { useSharedSession } from '@/hooks/useSharedSession'
import { Artwork } from '@/components/player/Artwork'
import { ActiveBadgeMark } from '@/components/premium/PremiumBadge'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { blobToDataUrl, resizeCoverImage } from '@/services/audioMeta'
import { analyzeVoicePeaks, WAVE_BAR_COUNT } from '@/services/voiceWaveform'
import { searchPublicProfiles } from '@/services/profiles'
import {
  CHAT_PRESENCE_TTL_MS,
  deleteChatMessages,
  deleteConversationMessages,
  editChatMessage,
  fetchChatMessages,
  fetchPresence,
  markConversationRead,
  restoreChatMessages,
  sendChatMessage,
  updateChatMessageRemote,
} from '@/services/chat'
import { profileToChatPartner, type ChatPartner } from '@/lib/chatPartners'
import { formatTime } from '@/lib/format'
import { useT, type TKey, type Translator } from '@/lib/i18n'
import { useAuth } from '@/store/auth'
import { useChat, type ChatMessage, type ChatMessageStatus } from '@/store/chat'
import { usePlayer } from '@/store/player'
import { usePremium } from '@/store/premium'
import { useUi } from '@/store/ui'
import type { Track } from '@/data/types'
import {
  DEFAULT_CHAT_WALLPAPER,
  chatWallpaperClass,
  chatWallpaperStyle,
  readChatWallpaper,
  writeChatWallpaper,
  type ChatWallpaper,
} from '@/services/chatWallpaper'

const EMPTY_MESSAGES: ChatMessage[] = []
const MENU_WIDTH = 240
const LONG_PRESS_MS = 480
const LONG_PRESS_MOVE_PX = 10
const DOUBLE_TAP_MS = 320
const GROUP_WINDOW_MS = 5 * 60 * 1000
const TOAST_MS = 4000
const SPEEDS: readonly number[] = [1, 1.5, 2]
const DAY_MS = 24 * 60 * 60 * 1000
const MAX_CHAT_IMAGE_BYTES = 20 * 1024 * 1024

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `m-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/** Normalize a stream source for matching shared cards with the resolved player track. */
function normalizeTrackSource(src: string | undefined): string {
  if (!src) return ''
  try {
    const base = typeof window !== 'undefined' ? window.location.origin : 'http://localhost'
    const url = new URL(src, base)
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
  } catch {
    return src.split(/[?#]/)[0].replace(/\/+$/, '')
  }
}

/** Match by track ID, normalized audio source, or artist/title with a close duration. */
function samePlaybackTrack(
  a: Track | null | undefined,
  b: Track | null | undefined,
): boolean {
  if (!a || !b) return false
  if (a.id && b.id && a.id === b.id) return true
  const sourceA = normalizeTrackSource(a.src)
  const sourceB = normalizeTrackSource(b.src)
  if (sourceA && sourceB && sourceA === sourceB) return true
  const key = (track: Track) =>
    `${track.artist.trim().toLowerCase()}::${track.title.trim().toLowerCase()}`
  if (key(a) !== key(b)) return false
  const durationA = a.duration ?? 0
  const durationB = b.duration ?? 0
  return !durationA || !durationB || Math.abs(durationA - durationB) <= 2
}

function messageTime(at: number): string {
  try {
    return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
  } catch {
    return ''
  }
}

function dayStart(at: number): number {
  const d = new Date(at)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function dateLabel(day: number, todayStart: number, t: Translator): string {
  if (day === todayStart) return t('chat.today')
  if (day === todayStart - DAY_MS) return t('chat.yesterday')
  const date = new Date(day)
  const now = new Date(todayStart)
  try {
    return date.toLocaleDateString(
      [],
      date.getFullYear() === now.getFullYear()
        ? { day: 'numeric', month: 'short' }
        : { day: 'numeric', month: 'short', year: 'numeric' },
    )
  } catch {
    return date.toLocaleDateString()
  }
}

function speedLabel(rate: number): string {
  return `${rate}x`
}

/** Searchable text of a message: body text plus shared-track title and artist. */
function searchHaystack(msg: ChatMessage): string {
  const parts: string[] = [msg.text ?? '']
  if (msg.track) parts.push(msg.track.title, msg.track.artist)
  return parts.join(' ').toLowerCase()
}

/** Delivery / read mark used for outgoing messages: sending, sent, read or failed. */
function ReadCheck({ read, status }: { read: boolean; status?: ChatMessageStatus }) {
  if (status === 'pending') {
    return (
      <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true" className="shrink-0 animate-spin text-dim/80 motion-reduce:animate-none">
        <circle cx="6" cy="6" r="4.2" stroke="currentColor" strokeWidth="1.4" strokeDasharray="16 8" strokeLinecap="round" />
      </svg>
    )
  }
  if (status === 'failed') {
    return (
      <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" className="shrink-0 text-red-400">
        <circle cx="6" cy="6" r="4.6" stroke="currentColor" strokeWidth="1.3" />
        <path d="M6 3.6v3.1M6 8.5v.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      </svg>
    )
  }
  if (read) {
    return (
      <svg width="15" height="11" viewBox="0 0 18 12" fill="none" aria-hidden="true" className="shrink-0 text-accent">
        <path d="M1.5 6.5 5 10 11.5 2.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        <path d="M7 6.5 10.5 10 17 2.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )
  }
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true" className="shrink-0 text-dim/80">
      <path d="M2 6.5 4.8 9.3 10 3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function PinGlyph({ size = 13, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M12 17v5" />
      <path d="M9 10.8V4h6v6.8l2 3.2H7l2-3.2Z" />
    </svg>
  )
}

function DateDivider({ label }: { label: string }) {
  return (
    <div className="my-3 flex min-w-0 items-center gap-2 first:mt-0" role="separator" aria-label={label}>
      <span aria-hidden="true" className="h-px min-w-0 flex-1 bg-fg/[0.07]" />
      <span className="shrink-0 rounded-full border border-line bg-fg/[0.04] px-2.5 py-0.5 text-[10px] font-medium text-dim">
        {label}
      </span>
      <span aria-hidden="true" className="h-px min-w-0 flex-1 bg-fg/[0.07]" />
    </div>
  )
}

function UnreadDivider({ label }: { label: string }) {
  return (
    <div className="my-3 flex min-w-0 items-center gap-2" role="separator" aria-label={label}>
      <span aria-hidden="true" className="h-px min-w-0 flex-1 bg-accent/30" />
      <span className="shrink-0 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-0.5 text-[10px] font-medium text-accent">
        {label}
      </span>
      <span aria-hidden="true" className="h-px min-w-0 flex-1 bg-accent/30" />
    </div>
  )
}

/** Chat image with a clean placeholder when the browser cannot decode the source. */
function MessageImage({ src, alt }: { src: string; alt: string }) {
  const t = useT()
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <div className="flex aspect-[4/3] w-full items-center justify-center rounded-xl bg-fg/[0.04] px-3 text-center text-xs text-dim">
        {t('chat.imageLoadFailed')}
      </div>
    )
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className="aspect-[4/3] w-full rounded-xl object-cover"
    />
  )
}

/**
 * Premium chat: a partner list and a conversation panel. Direct messaging unlocks only when both
 * the current user and the partner are Premium. Messages can be text, a now-playing track card,
 * an image or a voice note. Shared tracks play through the main player; voice playback pauses the
 * main player and stops as soon as music starts, so the two sources never overlap.
 */
export function ChatView() {
  const t = useT()
  const selfPremium = usePremium((s) => s.active)
  const currentTrack = usePlayer((s) => s.current)
  const playerStatus = usePlayer((s) => s.status)
  const threads = useChat((s) => s.threads)
  const presenceMap = useChat((s) => s.presence)
  const readAtMap = useChat((s) => s.readAt)
  const clearedAtMap = useChat((s) => s.clearedAt)

  const userId = useAuth((s) => s.userId)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [chatTab, setChatTab] = useState<ChatTab>('direct')
  const [selectedGroup, setSelectedGroup] = useState<ChatGroup | null>(null)
  const [groups, setGroups] = useState<ChatGroup[]>([])
  const [groupsReloadKey, setGroupsReloadKey] = useState(0)
  const [friendsCount, setFriendsCount] = useState(0)
  const threadOpen = selectedId !== null || selectedGroup !== null
  const [query, setQuery] = useState('')
  const [infoOpen, setInfoOpen] = useState(false)
  const [partners, setPartners] = useState<ChatPartner[]>([])
  const [selectedPartner, setSelectedPartner] = useState<ChatPartner | null>(null)
  const [peopleLoading, setPeopleLoading] = useState(true)
  const partner = useMemo(() => {
    if (!selectedId) return null
    return partners.find((p) => p.id === selectedId) ?? selectedPartner
  }, [partners, selectedId, selectedPartner])
  const trimmedQuery = query.trim().toLowerCase().replace(/^@+/, '')
  const filteredPartners = useMemo(() => {
    if (!trimmedQuery) return partners
    return partners.filter(
      (p) =>
        p.name.toLowerCase().includes(trimmedQuery) || p.handle.toLowerCase().includes(trimmedQuery),
    )
  }, [partners, trimmedQuery])
  const rawMessages: ChatMessage[] = selectedId ? (threads[selectedId] ?? EMPTY_MESSAGES) : EMPTY_MESSAGES
  const messages = useMemo(() => {
    if (!selectedId) return EMPTY_MESSAGES
    const cutoff = clearedAtMap?.[selectedId] ?? 0
    return cutoff > 0 ? rawMessages.filter((message) => message.createdAt > cutoff) : rawMessages
  }, [selectedId, rawMessages, clearedAtMap])
  const canChat = selfPremium && partner !== null
  const { partner: listenPartner } = useListenTogether(
    userId,
    canChat && selectedId ? selectedId : null,
    Boolean(userId && canChat && selectedId),
  )
  const session = useSharedSession(
    userId,
    canChat && selectedId ? selectedId : null,
    Boolean(userId && canChat && selectedId),
  )
  const { partnerTyping, notifyTyping, stopTyping } = useChatTyping(
    userId,
    canChat && selectedId ? selectedId : null,
    Boolean(userId && canChat && selectedId),
  )

  const [text, setText] = useState('')
  const [pendingImage, setPendingImage] = useState<string | null>(null)
  const [error, setError] = useState<TKey | null>(null)
  const [recording, setRecording] = useState(false)
  const [recElapsed, setRecElapsed] = useState(0)
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [inputScroll, setInputScroll] = useState(0)
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ msgId: string; x: number; y: number; selectedText: string } | null>(null)
  const [menuPos, setMenuPos] = useState<{ left: number; top: number } | null>(null)
  const [menuExpanded, setMenuExpanded] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [searchIndex, setSearchIndex] = useState(0)
  const [nearBottom, setNearBottom] = useState(true)
  const [unreadDividerId, setUnreadDividerId] = useState<string | null>(null)
  const [flashId, setFlashId] = useState<string | null>(null)
  const [toast, setToast] = useState<{ id: number; text: string; undo?: () => void } | null>(null)
  // Clock snapshot for presence labels, refreshed each minute by an interval.
  const [nowTick, setNowTick] = useState(() => Date.now())
  // Visual viewport box used by the full-screen mobile thread so the composer stays above the
  // on-screen keyboard and the thread shrinks smoothly instead of clipping.
  const [viewport, setViewport] = useState(() => ({
    height: typeof window === 'undefined' ? 0 : window.innerHeight,
    top: 0,
    keyboard: false,
  }))

  const [voiceId, setVoiceId] = useState<string | null>(null)
  const [voicePlaying, setVoicePlaying] = useState(false)
  const [voiceTime, setVoiceTime] = useState(0)
  const [voiceDur, setVoiceDur] = useState(0)
  const [voiceRate, setVoiceRate] = useState(1)
  const [voicePositions, setVoicePositions] = useState<Record<string, number>>({})
  const [pendingVoice, setPendingVoice] = useState<{
    dataUrl: string
    duration: number
    peaks?: number[]
  } | null>(null)
  const [previewPlaying, setPreviewPlaying] = useState(false)
  const [previewTime, setPreviewTime] = useState(0)
  const [listenTick, setListenTick] = useState(() => Date.now())
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null)
  const [wallpaper, setWallpaper] = useState<ChatWallpaper>(DEFAULT_CHAT_WALLPAPER)
  const [wallpaperOpen, setWallpaperOpen] = useState(false)
  const [confirmAction, setConfirmAction] = useState<'clear' | 'delete' | null>(null)
  const [confirmDeleteForBoth, setConfirmDeleteForBoth] = useState(false)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [confirmError, setConfirmError] = useState<TKey | null>(null)

  // Refs.
  const toastSeqRef = useRef(0)
  const draftsRef = useRef<Record<string, string>>({})
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const previewAudioRef = useRef<HTMLAudioElement | null>(null)
  const voiceIdRef = useRef<string | null>(null)
  const voiceRateRef = useRef(1)
  const voicePositionsRef = useRef<Record<string, number>>({})
  const pendingSeekRef = useRef<{ id: string; ratio: number } | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const discardRecRef = useRef(false)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const recStartRef = useRef(0)
  const recTimerRef = useRef<number | null>(null)
  const recIntervalRef = useRef<number | null>(null)
  const partnerIdRef = useRef<string | null>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)
  const textInputRef = useRef<HTMLTextAreaElement>(null)
  const emojiPanelRef = useRef<HTMLDivElement>(null)
  const emojiBtnRef = useRef<HTMLButtonElement>(null)
  const threadRef = useRef<HTMLDivElement>(null)
  const messageRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const menuRef = useRef<HTMLDivElement>(null)
  const lastMenuMsgRef = useRef<string | null>(null)
  const pinCursorRef = useRef(0)
  const stickToBottomRef = useRef(true)
  const prevThreadRef = useRef<{ id: string | null; count: number; lastId: string | undefined }>({
    id: null,
    count: 0,
    lastId: undefined,
  })
  const pressRef = useRef<{ id: string; x: number; y: number; timer: number } | null>(null)
  const lastTapRef = useRef<{ id: string; time: number } | null>(null)

  const selectMode = selectedIds.size > 0
  const todayStart = dayStart(nowTick)

  const dismissToast = useCallback(() => setToast(null), [])
  const showToast = useCallback((message: string, undo?: () => void) => {
    toastSeqRef.current += 1
    setToast({ id: toastSeqRef.current, text: message, undo })
  }, [])

  // Tell the server that incoming messages in this thread were read, so the sender's receipt turns
  // into a real double check via the realtime UPDATE event.
  const markReadRemote = useCallback(
    (partnerId: string) => {
      if (!userId) return
      void markConversationRead(userId, partnerId).catch((err) => {
        console.warn('[chat] could not mark messages read', err)
      })
    },
    [userId],
  )

  const closeMenu = useCallback(() => {
    setMenu(null)
    setMenuPos(null)
    setMenuExpanded(false)
  }, [])

  const closeSearch = useCallback(() => {
    setSearchOpen(false)
    setSearchQuery('')
    setSearchIndex(0)
  }, [])

  const cancelPress = useCallback(() => {
    const press = pressRef.current
    if (press) {
      window.clearTimeout(press.timer)
      pressRef.current = null
    }
  }, [])

  // Voice playback: one shared audio element, stopped on unmount, on a partner switch and when
  // the main music player starts, so voice and music never play at the same time.
  const stopVoice = useCallback(() => {
    const audio = audioRef.current
    const currentId = voiceIdRef.current
    if (audio) {
      const canSave =
        currentId !== null &&
        !audio.ended &&
        audio.currentTime > 0.01 &&
        Number.isFinite(audio.duration) &&
        audio.duration > 0 &&
        audio.currentTime < audio.duration - 0.05
      if (canSave) {
        voicePositionsRef.current = { ...voicePositionsRef.current, [currentId]: audio.currentTime }
        setVoicePositions(voicePositionsRef.current)
      }
      audio.ontimeupdate = null
      audio.onloadedmetadata = null
      audio.onplay = null
      audio.onpause = null
      audio.onended = null
      audio.onerror = null
      audio.pause()
      audioRef.current = null
    }
    voiceIdRef.current = null
    setVoiceId(null)
    setVoicePlaying(false)
    setVoiceTime(0)
    setVoiceDur(0)
  }, [])

  const stopPreview = useCallback(() => {
    const el = previewAudioRef.current
    if (el) {
      el.ontimeupdate = null
      el.onloadedmetadata = null
      el.onplay = null
      el.onpause = null
      el.onended = null
      el.onerror = null
      el.pause()
      previewAudioRef.current = null
    }
    setPreviewPlaying(false)
    setPreviewTime(0)
  }, [])

  const toggleVoice = (msg: ChatMessage) => {
    if (!msg.voice) return
    stopPreview()
    const activeAudio = audioRef.current
    if (voiceIdRef.current === msg.id && activeAudio) {
      if (activeAudio.paused) {
        usePlayer.getState().pause()
        void activeAudio.play().catch(() => setError('chat.voicePlayFailed'))
      } else {
        activeAudio.pause()
      }
      return
    }
    stopVoice()
    const el = new Audio(msg.voice.dataUrl)
    el.playbackRate = voiceRateRef.current
    audioRef.current = el
    voiceIdRef.current = msg.id
    setVoiceId(msg.id)
    setVoiceDur(msg.voice.duration)
    const saved = voicePositionsRef.current[msg.id] ?? 0
    setVoiceTime(saved)

    el.ontimeupdate = () => {
      setVoiceTime(el.currentTime)
      if (voiceIdRef.current === msg.id) {
        voicePositionsRef.current = { ...voicePositionsRef.current, [msg.id]: el.currentTime }
      }
    }
    el.onloadedmetadata = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        setVoiceDur(el.duration)
        const pending = pendingSeekRef.current
        if (pending && pending.id === msg.id) {
          el.currentTime = Math.min(el.duration, Math.max(0, pending.ratio * el.duration))
          pendingSeekRef.current = null
        } else if (saved > 0) {
          el.currentTime = Math.min(el.duration, Math.max(0, saved))
        }
        setVoiceTime(el.currentTime)
      }
    }
    el.onplay = () => setVoicePlaying(true)
    el.onpause = () => {
      setVoicePlaying(false)
      if (voiceIdRef.current === msg.id && !el.ended) {
        const pos = el.currentTime
        if (Number.isFinite(el.duration) && el.duration > 0 && pos < el.duration - 0.05) {
          voicePositionsRef.current = { ...voicePositionsRef.current, [msg.id]: pos }
          setVoicePositions(voicePositionsRef.current)
        }
      }
    }
    el.onended = () => {
      setVoicePlaying(false)
      setVoiceTime(0)
      const next = { ...voicePositionsRef.current }
      delete next[msg.id]
      voicePositionsRef.current = next
      setVoicePositions(next)
      if (audioRef.current === el) {
        audioRef.current = null
        voiceIdRef.current = null
        setVoiceId(null)
      }
    }
    el.onerror = () => {
      if (audioRef.current === el) {
        audioRef.current = null
        voiceIdRef.current = null
        setVoiceId(null)
        setVoicePlaying(false)
        setError('chat.voicePlayFailed')
      }
    }
    // Pause the main music player so only the voice note is audible.
    usePlayer.getState().pause()
    void el.play().catch(() => {
      if (audioRef.current === el) {
        audioRef.current = null
        voiceIdRef.current = null
        setVoiceId(null)
        setVoicePlaying(false)
      }
      pendingSeekRef.current = null
      setError('chat.voicePlayFailed')
    })
  }

  // Scrub a voice note: seeks the active audio, or starts playback from the clicked point.
  const seekVoice = (msg: ChatMessage, ratio: number) => {
    if (!msg.voice) return
    const clamped = Math.min(1, Math.max(0, ratio))
    const audio = audioRef.current
    if (voiceIdRef.current === msg.id && audio) {
      const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : msg.voice.duration
      audio.currentTime = Math.min(total, Math.max(0, clamped * total))
      setVoiceTime(audio.currentTime)
      if (audio.paused) {
        usePlayer.getState().pause()
        void audio.play().catch(() => setError('chat.voicePlayFailed'))
      }
      return
    }
    pendingSeekRef.current = { id: msg.id, ratio: clamped }
    toggleVoice(msg)
  }

  const cycleVoiceRate = () => {
    const currentIndex = SPEEDS.findIndex((speed) => speed === voiceRateRef.current)
    const next = SPEEDS[(currentIndex + 1) % SPEEDS.length]
    voiceRateRef.current = next
    setVoiceRate(next)
    if (audioRef.current) audioRef.current.playbackRate = next
    if (previewAudioRef.current) previewAudioRef.current.playbackRate = next
  }

  const togglePreview = () => {
    const pv = pendingVoice
    if (!pv) return
    const active = previewAudioRef.current
    if (active) {
      if (active.paused) {
        usePlayer.getState().pause()
        void active.play().catch(() => setPreviewPlaying(false))
      } else {
        active.pause()
      }
      return
    }
    stopVoice()
    const el = new Audio(pv.dataUrl)
    el.playbackRate = voiceRateRef.current
    previewAudioRef.current = el
    el.ontimeupdate = () => setPreviewTime(el.currentTime)
    el.onloadedmetadata = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) setPreviewTime(Math.min(el.currentTime, el.duration))
    }
    el.onplay = () => {
      setPreviewPlaying(true)
      usePlayer.getState().pause()
    }
    el.onpause = () => setPreviewPlaying(false)
    el.onended = () => {
      setPreviewPlaying(false)
      setPreviewTime(0)
      if (previewAudioRef.current === el) previewAudioRef.current = null
    }
    el.onerror = () => {
      setPreviewPlaying(false)
      if (previewAudioRef.current === el) previewAudioRef.current = null
      setError('chat.voicePlayFailed')
    }
    usePlayer.getState().pause()
    void el.play().catch(() => {
      setPreviewPlaying(false)
      if (previewAudioRef.current === el) previewAudioRef.current = null
      setError('chat.voicePlayFailed')
    })
  }

  const discardPreview = () => {
    stopPreview()
    setPendingVoice(null)
  }

  const sendPendingVoice = () => {
    if (!pendingVoice || !canChat) return
    stopTyping()
    stopPreview()
    push({ kind: 'voice', voice: pendingVoice })
    setPendingVoice(null)
  }

  const cleanupRecorder = useCallback(() => {
    if (recTimerRef.current !== null) {
      window.clearTimeout(recTimerRef.current)
      recTimerRef.current = null
    }
    if (recIntervalRef.current !== null) {
      window.clearInterval(recIntervalRef.current)
      recIntervalRef.current = null
    }
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    setRecElapsed(0)
  }, [])

  // Close the emoji picker on an outside click or Escape.
  useEffect(() => {
    if (!emojiOpen) return
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node
      if (emojiPanelRef.current?.contains(target) || emojiBtnRef.current?.contains(target)) return
      setEmojiOpen(false)
    }
    const onKey = (e: { key: string }) => {
      if (e.key === 'Escape') setEmojiOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [emojiOpen])

  // Close the message action menu on Escape or resize. Focus moves to the first action on open
  // and returns to the message that opened it on close, so keyboard users never lose their place.
  useEffect(() => {
    if (!menu) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu()
    }
    const onResize = () => closeMenu()
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', onResize)
    }
  }, [menu, closeMenu])

  useEffect(() => {
    if (menu) {
      lastMenuMsgRef.current = menu.msgId
      if (!menuPos || !menuRef.current) return
      if (menuRef.current.contains(document.activeElement)) return
      const first = menuRef.current.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')
      first?.focus({ preventScroll: true })
      return
    }
    const id = lastMenuMsgRef.current
    if (!id) return
    lastMenuMsgRef.current = null
    const host = messageRefs.current[id]
    if (host?.isConnected) host.focus({ preventScroll: true })
  }, [menu, menuPos])

  // Refresh the presence clock often enough to drop a stale heartbeat to Offline quickly.
  useEffect(() => {
    const timer = window.setInterval(() => setNowTick(Date.now()), 10000)
    return () => window.clearInterval(timer)
  }, [])

  // Load the Premium-only profile directory from Supabase. Search covers display name and
  // username, ignores a leading `@`, excludes the current account and hides non-Premium profiles.
  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(
      () => {
        void searchPublicProfiles(query, userId)
          .then((profiles) => {
            if (cancelled) return
            const list = profiles.map(profileToChatPartner).filter((p) => p.premium)
            setPartners(list)
            if (list.length === 0) return
            void fetchPresence(list.map((p) => p.id))
              .then((map) => {
                if (cancelled) return
                for (const [id, presence] of Object.entries(map)) {
                  useChat.getState().setPresence(id, presence)
                }
              })
              .catch((err) => console.warn('[chat] could not load presence', err))
          })
          .catch((err) => {
            if (cancelled) return
            console.warn('[chat] could not load people', err)
            setPartners([])
          })
          .finally(() => {
            if (!cancelled) setPeopleLoading(false)
          })
      },
      trimmedQuery ? 180 : 0,
    )
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [query, trimmedQuery, userId])

  useEffect(() => {
    partnerIdRef.current = selectedId
  }, [selectedId])

  // Track the visual viewport while a thread is open (mobile keyboard / browser chrome). The shell
  // follows it, and when the reader was at the bottom the thread stays pinned to the newest message.
  useEffect(() => {
    if (!threadOpen) return
    const vv = typeof window !== 'undefined' ? window.visualViewport : null
    let raf = 0
    const apply = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const height = vv?.height ?? window.innerHeight
        const top = vv?.offsetTop ?? 0
        const keyboard = window.innerWidth < 768 && window.innerHeight - height > 120
        setViewport((prev) =>
          Math.abs(prev.height - height) < 0.5 &&
          Math.abs(prev.top - top) < 0.5 &&
          prev.keyboard === keyboard
            ? prev
            : { height, top, keyboard },
        )
        if (stickToBottomRef.current) {
          const el = threadRef.current
          if (el) el.scrollTop = el.scrollHeight
        }
      })
    }
    apply()
    vv?.addEventListener('resize', apply)
    vv?.addEventListener('scroll', apply)
    window.addEventListener('resize', apply)
    window.addEventListener('orientationchange', apply)
    return () => {
      cancelAnimationFrame(raf)
      vv?.removeEventListener('resize', apply)
      vv?.removeEventListener('scroll', apply)
      window.removeEventListener('resize', apply)
      window.removeEventListener('orientationchange', apply)
    }
  }, [threadOpen])

  // Load the conversation from the server when a partner is opened, then keep it reconciled while
  // the thread stays open. Polling is a safety net for missed realtime events and reconnects;
  // deleted/edited/read rows are removed or updated by the replace/merge step.
  useEffect(() => {
    if (!selectedId || !userId) return
    let cancelled = false
    const load = () => {
      if (document.visibilityState === 'hidden') return
      void fetchChatMessages(userId, selectedId)
        .then((rows) => {
          if (cancelled) return
          const cutoff = useChat.getState().clearedAt?.[selectedId] ?? 0
          const visible = cutoff > 0 ? rows.filter((message) => message.createdAt > cutoff) : rows
          useChat.getState().replaceServerMessages(selectedId, visible)
        })
        .catch((err) => console.warn('[chat] could not load messages', err))
    }
    load()
    const poll = window.setInterval(load, 6000)
    const onResume = () => load()
    window.addEventListener('focus', onResume)
    window.addEventListener('online', onResume)
    document.addEventListener('visibilitychange', onResume)
    return () => {
      cancelled = true
      window.clearInterval(poll)
      window.removeEventListener('focus', onResume)
      window.removeEventListener('online', onResume)
      document.removeEventListener('visibilitychange', onResume)
    }
  }, [selectedId, userId])

  // Tell the shell when a direct or group thread is open so the mobile bottom nav slides away.
  useEffect(() => {
    useUi.getState().setChatThreadOpen(threadOpen)
  }, [threadOpen])

  useEffect(
    () => () => {
      useUi.getState().setChatThreadOpen(false)
    },
    [],
  )

  useEffect(
    () => () => {
      const rec = recorderRef.current
      if (rec && rec.state !== 'inactive') {
        rec.onstop = null
        rec.stop()
      }
      cleanupRecorder()
      stopVoice()
      stopPreview()
    },
    [cleanupRecorder, stopVoice, stopPreview],
  )

  // Remember the draft of the current conversation while the composer is not editing a message.
  useEffect(() => {
    if (!selectedId) return
    if (editingId) return
    if (text.length > 0) draftsRef.current[selectedId] = text
    else delete draftsRef.current[selectedId]
  }, [text, selectedId, editingId])

  // Auto-resize the composer textarea as the text wraps onto new lines.
  useEffect(() => {
    const el = textInputRef.current
    if (!el) return
    el.style.height = 'auto'
    const next = Math.min(140, Math.max(36, el.scrollHeight))
    el.style.height = `${next}px`
  }, [text])

  // Incoming messages newer than the last read mark, used for the jump-to-latest unread badge.
  const unreadTail = useMemo(() => {
    if (!selectedId) return 0
    const since = readAtMap?.[selectedId] ?? 0
    let count = 0
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i]
      if (message.createdAt <= since) break
      if (message.from === 'them') count += 1
    }
    return count
  }, [selectedId, readAtMap, messages])

  // Unread incoming count per conversation for the sidebar list; clears when the thread is opened
  // or scrolled to the bottom and updates immediately from realtime/store changes.
  const unreadByPartner = useMemo(() => {
    const out: Record<string, number> = {}
    for (const [id, list] of Object.entries(threads)) {
      const since = readAtMap?.[id] ?? 0
      let count = 0
      for (let i = list.length - 1; i >= 0; i--) {
        const message = list[i]
        if (message.from === 'them' && message.createdAt > since) count += 1
      }
      if (count > 0) out[id] = count
    }
    return out
  }, [threads, readAtMap])

  const liveUnreadId = useMemo(() => {
    if (!selectedId || nearBottom) return null
    const since = readAtMap?.[selectedId] ?? 0
    const first = messages.find((message) => message.from === 'them' && message.createdAt > since)
    return first?.id ?? null
  }, [selectedId, nearBottom, readAtMap, messages])
  const newMessageId = liveUnreadId ?? unreadDividerId

  const matches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return []
    return messages.filter((message) => searchHaystack(message).includes(q))
  }, [messages, searchQuery])

  const matchIds = useMemo(() => new Set(matches.map((message) => message.id)), [matches])
  const safeIndex = matches.length > 0 ? Math.min(searchIndex, matches.length - 1) : 0

  const jumpToMessage = useCallback((messageId: string) => {
    const el = messageRefs.current[messageId]
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    setFlashId(messageId)
    window.setTimeout(() => setFlashId((current) => (current === messageId ? null : current)), 1200)
  }, [])

  // Jump to the active search match whenever the query or the active index changes.
  useEffect(() => {
    if (!searchOpen) return
    if (!searchQuery.trim() || matches.length === 0) return
    const target = matches[Math.min(searchIndex, matches.length - 1)]
    if (target) jumpToMessage(target.id)
  }, [searchOpen, searchQuery, searchIndex, matches, jumpToMessage])

  // Where the action menu sits: measured and clamped inside the viewport after it renders.
  useLayoutEffect(() => {
    if (!menu) return
    const el = menuRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const mine = messages.find((item) => item.id === menu.msgId)?.from === 'me'
    let left = mine ? menu.x - rect.width : menu.x
    let top = menu.y
    if (left < 8) left = 8
    if (left + rect.width > vw - 8) left = Math.max(8, vw - rect.width - 8)
    if (top + rect.height > vh - 8) top = Math.max(8, vh - rect.height - 8)
    if (top < 8) top = 8
    setMenuPos({ left, top })
  }, [menu, menuExpanded, messages])

  const lastMessageId = messages.length > 0 ? messages[messages.length - 1].id : undefined

  const onThreadScroll = () => {
    const el = threadRef.current
    if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 64
    stickToBottomRef.current = atBottom
    setNearBottom(atBottom)
    if (atBottom) {
      if (selectedId) {
        const state = useChat.getState()
        const list = state.threads[selectedId] ?? []
        const last = list[list.length - 1]
        const since = state.readAt?.[selectedId] ?? 0
        if (last && last.createdAt > since) {
          state.markThreadRead(selectedId, last.createdAt)
          markReadRemote(selectedId)
        }
      }
    }
    cancelPress()
    if (menu) closeMenu()
  }

  // Opening a thread jumps to the newest message. A new message scrolls down only when the reader
  // is already near the bottom; incoming messages otherwise grow the unread count on the button.
  useEffect(() => {
    const el = threadRef.current
    const prev = prevThreadRef.current
    const switched = prev.id !== selectedId
    const appended = !switched && prev.lastId !== lastMessageId
    prevThreadRef.current = { id: selectedId, count: messages.length, lastId: lastMessageId }
    const lastMsg = messages.length > 0 ? messages[messages.length - 1] : undefined
    if (switched) {
      stickToBottomRef.current = true
      if (el) el.scrollTop = el.scrollHeight
      return
    }
    if (!el || !appended) return
    if (stickToBottomRef.current) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
      if (selectedId && lastMsg?.from === 'them') {
        useChat.getState().markThreadRead(selectedId, lastMsg.createdAt)
        markReadRemote(selectedId)
      }
    }
  }, [selectedId, messages, lastMessageId, markReadRemote])

  // When the main music player starts, stop any voice note or preview so only one source is audible.
  useEffect(() => {
    if (playerStatus !== 'playing') return
    if (audioRef.current) stopVoice()
    if (previewAudioRef.current) stopPreview()
  }, [playerStatus, stopVoice, stopPreview])

  // Tick once a second while the partner shares a Listen Together state so progress stays live.
  useEffect(() => {
    if (!listenPartner) return
    const timer = window.setInterval(() => setListenTick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [listenPartner])

  const saveDraft = useCallback((partnerId: string) => {
    if (editingId) return
    if (text.length > 0) draftsRef.current[partnerId] = text
    else delete draftsRef.current[partnerId]
  }, [editingId, text])

  const resetComposer = () => {
    setReplyTo(null)
    setEditingId(null)
    setEmojiOpen(false)
    closeMenu()
  }

  const openPartner = (item: ChatPartner) => {
    const id = item.id
    stopTyping()
    if (selectedId) saveDraft(selectedId)
    stopVoice()
    stopPreview()
    setLightbox(null)
    setPendingVoice(null)
    setError(null)
    setInfoOpen(false)
    setWallpaperOpen(false)
    setConfirmAction(null)
    setConfirmDeleteForBoth(false)
    setConfirmError(null)
    setWallpaper(readChatWallpaper(id))
    resetComposer()
    setPendingImage(null)
    setSelectedIds(new Set())
    closeSearch()
    setNearBottom(true)
    stickToBottomRef.current = true
    // Find the first unread incoming message for the divider, then mark the thread read.
    const state = useChat.getState()
    const cutoff = state.clearedAt?.[id] ?? 0
    const list = (state.threads[id] ?? []).filter((message) => message.createdAt > cutoff)
    const since = state.readAt?.[id] ?? 0
    const firstUnread = list.find((message) => message.from === 'them' && message.createdAt > since)
    setUnreadDividerId(firstUnread ? firstUnread.id : null)
    const last = list[list.length - 1]
    if (last) state.markThreadRead(id, last.createdAt)
    markReadRemote(id)
    setSelectedPartner(item)
    setSelectedId(id)
    setText(draftsRef.current[id] ?? '')
  }

  const closeThread = () => {
    stopTyping()
    if (selectedId) saveDraft(selectedId)
    stopVoice()
    stopPreview()
    setLightbox(null)
    setPendingVoice(null)
    setError(null)
    setInfoOpen(false)
    setWallpaperOpen(false)
    setConfirmAction(null)
    setConfirmDeleteForBoth(false)
    setConfirmError(null)
    setWallpaper(DEFAULT_CHAT_WALLPAPER)
    resetComposer()
    setSelectedIds(new Set())
    closeSearch()
    setUnreadDividerId(null)
    setNearBottom(true)
    setSelectedPartner(null)
    setSelectedId(null)
  }

  // Groups: keep the selected group and tab counts fresh without closing the active room.
  useEffect(() => {
    if (!userId) return
    let cancelled = false
    void fetchMyGroups(userId)
      .then((list) => {
        if (!cancelled) setGroups(list)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [userId, groupsReloadKey])

  const handleGroupsLoaded = useCallback((list: ChatGroup[]) => {
    setGroups(list)
  }, [])

  const handleGroupChange = useCallback((next: ChatGroup) => {
    setSelectedGroup((prev) => (prev && prev.id === next.id ? next : prev))
    setGroups((prev) => prev.map((item) => (item.id === next.id ? next : item)))
  }, [])

  const handleGroupRemoved = useCallback((groupId: string) => {
    setSelectedGroup((prev) => (prev && prev.id === groupId ? null : prev))
    setGroups((prev) => prev.filter((item) => item.id !== groupId))
    setGroupsReloadKey((key) => key + 1)
  }, [])

  const changeChatTab = (tab: ChatTab) => {
    setChatTab(tab)
    setSelectedGroup(null)
    if (tab !== 'direct' && selectedId) closeThread()
  }

  const openGroup = (group: ChatGroup) => {
    if (selectedId) closeThread()
    setSelectedGroup(group)
  }

  const openDirectFriend = (item: ChatPartner) => {
    setSelectedGroup(null)
    setChatTab('direct')
    closeThread()
    openPartner(item)
  }

  // Add a pending message locally, then persist it. A failed send stays visible as failed and can
  // be retried instead of pretending it was delivered.
  const deliverMessage = (partnerId: string, message: ChatMessage) => {
    if (!userId) {
      useChat.getState().addMessage(partnerId, { ...message, status: 'failed' })
      setError('chat.sendFailed')
      return
    }
    useChat.getState().addMessage(partnerId, { ...message, status: 'pending' })
    void sendChatMessage(userId, partnerId, message)
      .then((saved) => {
        // Keep local extras (pending row stays until this replace) but adopt server timestamps/read.
        useChat.getState().upsertMessage(partnerId, saved)
      })
      .catch((err) => {
        console.warn('[chat] send failed', err)
        useChat.getState().setMessageStatus(partnerId, message.id, 'failed')
        setError('chat.sendFailed')
      })
  }

  const push = (msg: Pick<ChatMessage, 'kind'> & Omit<Partial<ChatMessage>, 'kind' | 'id' | 'from' | 'createdAt'>) => {
    if (!selectedId) return
    deliverMessage(selectedId, {
      ...msg,
      id: newId(),
      from: 'me',
      kind: msg.kind,
      createdAt: Date.now(),
    })
  }

  const retryMessage = (msg: ChatMessage) => {
    if (!selectedId || !userId || msg.from !== 'me' || msg.status !== 'failed') return
    const partnerId = selectedId
    useChat.getState().updateMessage(partnerId, msg.id, { status: 'pending' })
    setError(null)
    void sendChatMessage(userId, partnerId, { ...msg, status: 'sent' })
      .then((saved) => useChat.getState().upsertMessage(partnerId, saved))
      .catch((err) => {
        console.warn('[chat] retry send failed', err)
        useChat.getState().setMessageStatus(partnerId, msg.id, 'failed')
        setError('chat.sendFailed')
      })
  }

  const startRecording = async () => {
    if (!canChat || recording) return
    stopPreview()
    setPendingVoice(null)
    setError(null)
    try {
      if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setError('chat.recordFailed')
        return
      }
      // Clean voice capture: let the browser cancel echo and noise. If one constraint is not
      // supported, fall through to a plain audio request instead of failing the recording.
      const voiceConstraints: MediaTrackConstraints = {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      }
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: voiceConstraints })
      } catch (err) {
        const name = (err as { name?: string } | null)?.name
        if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'NotFoundError') throw err
        stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      }
      streamRef.current = stream
      // Pick the first supported voice MIME type (Opus preferred) and 128 kbps, with safe fallbacks.
      const mimes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']
      const mime =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? (mimes.find((type) => MediaRecorder.isTypeSupported(type)) ?? '')
          : ''
      let rec: MediaRecorder
      try {
        rec = new MediaRecorder(stream, {
          audioBitsPerSecond: 128000,
          ...(mime ? { mimeType: mime } : {}),
        })
      } catch {
        try {
          rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
        } catch {
          rec = new MediaRecorder(stream)
        }
      }
      recorderRef.current = rec
      discardRecRef.current = false
      chunksRef.current = []
      recStartRef.current = Date.now()
      rec.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data)
      }
      rec.onerror = () => {
        chunksRef.current = []
        recorderRef.current = null
        cleanupRecorder()
        setRecording(false)
        setError('chat.recordFailed')
      }
      rec.onstop = () => {
        const duration = Math.max(0.1, (Date.now() - recStartRef.current) / 1000)
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || mime || 'audio/webm' })
        chunksRef.current = []
        recorderRef.current = null
        cleanupRecorder()
        setRecording(false)
        if (discardRecRef.current) {
          discardRecRef.current = false
          return
        }
        if (!blob.size) {
          setError('chat.recordFailed')
          return
        }
        const target = partnerIdRef.current
        void blobToDataUrl(blob)
          .then(async (dataUrl) => {
            if (!target) return
            const peaks = await analyzeVoicePeaks(blob, WAVE_BAR_COUNT)
            stopPreview()
            setPreviewTime(0)
            setPendingVoice({ dataUrl, duration, ...(peaks ? { peaks } : {}) })
          })
          .catch(() => setError('chat.recordFailed'))
      }
      rec.start()
      setRecording(true)
      setRecElapsed(0)
      if (recIntervalRef.current !== null) window.clearInterval(recIntervalRef.current)
      recIntervalRef.current = window.setInterval(() => {
        setRecElapsed((Date.now() - recStartRef.current) / 1000)
      }, 200)
      // Auto-stop a voice note after 60 seconds.
      recTimerRef.current = window.setTimeout(() => {
        const active = recorderRef.current
        if (active && active.state !== 'inactive') active.stop()
      }, 60000)
    } catch (err) {
      cleanupRecorder()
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

  const cancelRecording = () => {
    if (!recording) return
    discardRecRef.current = true
    const rec = recorderRef.current
    if (rec && rec.state !== 'inactive') {
      rec.stop()
    } else {
      cleanupRecorder()
      setRecording(false)
    }
  }

  const onPickImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    if (!file.type.startsWith('image/')) {
      setError('chat.imageFailed')
      return
    }
    if (file.size > MAX_CHAT_IMAGE_BYTES) {
      setError('chat.imageTooLarge')
      return
    }
    try {
      const resized = await resizeCoverImage(file, 900)
      const dataUrl = resized ? await blobToDataUrl(resized) : null
      if (dataUrl) setPendingImage(dataUrl)
      else setError('chat.imageFailed')
    } catch {
      setError('chat.imageFailed')
    }
  }

  const sendCurrent = () => {
    if (!canChat || !selectedId) return
    stopTyping()
    const trimmed = text.trim()
    if (pendingVoice && !pendingImage && !trimmed) {
      sendPendingVoice()
      return
    }
    if (editingId) {
      if (!trimmed || !userId) return
      const target = messages.find((item) => item.id === editingId)
      const previousText = target?.text ?? ''
      const previousEditedAt = target?.editedAt
      useChat.getState().updateMessage(selectedId, editingId, { text: trimmed, editedAt: Date.now() })
      setEditingId(null)
      setText('')
      setError(null)
      void editChatMessage(userId, editingId, trimmed)
        .then((saved) => useChat.getState().upsertMessage(selectedId, saved))
        .catch((err) => {
          console.warn('[chat] edit failed', err)
          useChat.getState().updateMessage(selectedId, editingId, {
            text: previousText,
            editedAt: previousEditedAt,
          })
          setError('chat.sendFailed')
        })
      return
    }
    if (!trimmed && !pendingImage) return
    const replyPatch = replyTo ? { replyTo } : {}
    setError(null)
    if (pendingImage) {
      push({ kind: 'image', image: pendingImage, ...(trimmed ? { text: trimmed } : {}), ...replyPatch })
      setPendingImage(null)
    } else {
      push({ kind: 'text', text: trimmed, ...replyPatch })
    }
    setText('')
    setReplyTo(null)
    closeMenu()
    stickToBottomRef.current = true
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    sendCurrent()
  }

  // Enter sends a message; Shift+Enter inserts a newline. Escape closes pickers / cancels edits.
  const onInputKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      if (emojiOpen) {
        setEmojiOpen(false)
        return
      }
      if (editingId) {
        cancelEdit()
        return
      }
      if (replyTo) {
        setReplyTo(null)
        return
      }
      if (selectMode) {
        setSelectedIds(new Set())
        return
      }
    }
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
    e.preventDefault()
    sendCurrent()
  }

  // Insert the picked emoji at the cursor (or at the end) and keep focus in the textarea.
  const insertEmoji = (emoji: string) => {
    const input = textInputRef.current
    const start = input?.selectionStart ?? text.length
    const end = input?.selectionEnd ?? text.length
    const next = `${text.slice(0, start)}${emoji}${text.slice(end)}`.slice(0, 1000)
    const pos = Math.min(1000, start + emoji.length)
    setText(next)
    requestAnimationFrame(() => {
      if (!input) return
      input.focus()
      input.setSelectionRange(pos, pos)
    })
  }

  const canSend = text.trim().length > 0 || pendingImage !== null
  const textHasEmoji = hasEmoji(text)

  const shareTrack = () => {
    if (!canChat || !currentTrack) return
    stopVoice()
    stopPreview()
    push({ kind: 'track', track: { ...currentTrack } })
    stickToBottomRef.current = true
  }

  const playSharedTrack = (msg: ChatMessage) => {
    if (!msg.track) return
    stopVoice()
    stopPreview()
    const player = usePlayer.getState()
    if (samePlaybackTrack(player.current, msg.track)) {
      player.togglePlay()
      return
    }
    player.playQueue([msg.track], 0, { type: 'library' })
  }

  const previewOf = (msg: ChatMessage): string => {
    if (msg.kind === 'track') return `${t('chat.replyPreview.track')}: ${msg.track?.title ?? ''}`
    if (msg.kind === 'image') return msg.text || t('chat.replyPreview.image')
    if (msg.kind === 'voice') return t('chat.replyPreview.voice')
    return msg.text ?? ''
  }

  // One-line chat-list preview: text body when present, otherwise a short localized label.
  const listPreviewOf = (msg: ChatMessage | undefined): string => {
    if (!msg) return ''
    const body = (msg.text ?? '').trim()
    if (body) return body
    if (msg.kind === 'image') return t('chat.replyPreview.image')
    if (msg.kind === 'voice') return t('chat.replyPreview.voice')
    if (msg.kind === 'track') return t('chat.replyPreview.track')
    return ''
  }

  // Text selected inside one message, captured when the action menu opens.
  const selectionTextIn = (msgId: string): string => {
    const host = messageRefs.current[msgId]
    if (!host) return ''
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return ''
    const value = selection.toString().trim()
    if (!value) return ''
    const range = selection.getRangeAt(0)
    if (!host.contains(range.commonAncestorContainer)) return ''
    return value
  }

  const openMenu = (msgId: string, x: number, y: number) => {
    cancelPress()
    setMenuExpanded(false)
    setMenuPos(null)
    setMenu({ msgId, x, y, selectedText: selectionTextIn(msgId) })
  }

  const writeClipboard = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      return
    } catch {
      /* fall back to a temporary textarea below */
    }
    try {
      const area = document.createElement('textarea')
      area.value = value
      area.style.position = 'fixed'
      area.style.opacity = '0'
      document.body.appendChild(area)
      area.select()
      document.execCommand('copy')
      area.remove()
    } catch {
      /* clipboard unavailable: the toast still reports the action */
    }
  }

  const copyMessage = async (msg: ChatMessage) => {
    const value = msg.text ?? previewOf(msg)
    closeMenu()
    await writeClipboard(value)
    showToast(t('chat.copied'))
  }

  const copySelection = async (value: string) => {
    closeMenu()
    if (!value) return
    await writeClipboard(value)
    showToast(t('chat.copied'))
  }

  const startEdit = (msg: ChatMessage) => {
    if (selectedId) saveDraft(selectedId)
    setEditingId(msg.id)
    setReplyTo(null)
    closeMenu()
    setEmojiOpen(false)
    setText(msg.text ?? '')
    requestAnimationFrame(() => textInputRef.current?.focus())
  }

  const cancelEdit = () => {
    setEditingId(null)
    setText(selectedId ? (draftsRef.current[selectedId] ?? '') : '')
  }

  const startReply = (msg: ChatMessage, quote?: string) => {
    setEditingId(null)
    setReplyTo(msg.id)
    closeMenu()
    setEmojiOpen(false)
    if (quote) {
      const prefix = `> ${quote.replace(/\s*\n+\s*/g, ' ').slice(0, 200)}\n`
      setText((prev) => {
        const body = prev.trim()
        if (!body) return prefix
        if (body.startsWith(prefix)) return prev
        return `${prefix}${prev}`
      })
    }
    requestAnimationFrame(() => textInputRef.current?.focus())
  }

  const reactTo = (msgId: string, emoji: string) => {
    if (!selectedId || !userId) return
    const partnerId = selectedId
    const target = useChat.getState().threads[partnerId]?.find((item) => item.id === msgId)
    if (!target) return
    const before = target.reactions
    useChat.getState().toggleReaction(partnerId, msgId, emoji)
    closeMenu()
    if (target.status === 'pending' || target.status === 'failed') return
    const after = useChat.getState().threads[partnerId]?.find((item) => item.id === msgId)?.reactions ?? []
    void updateChatMessageRemote(userId, msgId, { reactions: after, partnerId })
      .then((saved) => useChat.getState().upsertMessage(partnerId, saved))
      .catch((err) => {
        console.warn('[chat] reaction failed', err)
        useChat.getState().updateMessage(partnerId, msgId, { reactions: before })
        setError('chat.sendFailed')
      })
  }

  const togglePin = (msg: ChatMessage) => {
    if (!selectedId || !userId) return
    const partnerId = selectedId
    const next = !msg.pinned
    useChat.getState().updateMessage(partnerId, msg.id, { pinned: next })
    closeMenu()
    if (msg.status === 'pending' || msg.status === 'failed') return
    void updateChatMessageRemote(userId, msg.id, { pinned: next })
      .then((saved) => useChat.getState().upsertMessage(partnerId, saved))
      .catch((err) => {
        console.warn('[chat] pin failed', err)
        useChat.getState().updateMessage(partnerId, msg.id, { pinned: !next })
        setError('chat.sendFailed')
      })
  }

  const deleteMessage = (msg: ChatMessage) => {
    if (!selectedId) return
    const index = messages.findIndex((item) => item.id === msg.id)
    const partnerId = selectedId
    const onServer = msg.status !== 'pending' && msg.status !== 'failed'
    useChat.getState().deleteMessage(partnerId, msg.id)
    if (replyTo === msg.id) setReplyTo(null)
    if (editingId === msg.id) {
      setEditingId(null)
      setText(draftsRef.current[partnerId] ?? '')
    }
    closeMenu()
    let restored = false
    const restoreLocal = () => {
      if (restored) return
      restored = true
      useChat.getState().insertMessageAt(partnerId, msg, index < 0 ? 0 : index)
    }
    const remote = onServer ? deleteChatMessages([msg.id]) : Promise.resolve()
    void remote.catch((err) => {
      console.warn('[chat] delete failed', err)
      restoreLocal()
      setError('chat.deleteFailed')
    })
    showToast(
      t('chat.deleted'),
      msg.from === 'me'
        ? () => {
            restoreLocal()
            if (onServer && userId) {
              void remote
                .then(() => restoreChatMessages(userId, partnerId, [msg]))
                .catch((err) => {
                  console.warn('[chat] restore failed', err)
                  useChat.getState().deleteMessage(partnerId, msg.id)
                  setError('chat.deleteFailed')
                })
            }
          }
        : undefined,
    )
  }

  const toggleSelected = (msgId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(msgId)) next.delete(msgId)
      else next.add(msgId)
      return next
    })
  }

  const enterSelectMode = (msgId: string) => {
    setSelectedIds(new Set([msgId]))
    closeMenu()
    setReplyTo(null)
    setEmojiOpen(false)
    closeSearch()
  }

  const deleteSelected = () => {
    if (!selectedId || selectedIds.size === 0) return
    const partnerId = selectedId
    const snapshot: { message: ChatMessage; index: number }[] = []
    messages.forEach((message, index) => {
      if (selectedIds.has(message.id)) snapshot.push({ message, index })
    })
    if (snapshot.length === 0) return
    for (const item of snapshot) useChat.getState().deleteMessage(partnerId, item.message.id)
    if (replyTo && selectedIds.has(replyTo)) setReplyTo(null)
    if (editingId && selectedIds.has(editingId)) {
      setEditingId(null)
      setText(draftsRef.current[partnerId] ?? '')
    }
    setSelectedIds(new Set())
    closeMenu()
    const serverIds = snapshot
      .filter((item) => item.message.status !== 'pending' && item.message.status !== 'failed')
      .map((item) => item.message.id)
    const mineAll = snapshot.every((item) => item.message.from === 'me')
    let restored = false
    const restoreLocal = () => {
      if (restored) return
      restored = true
      for (const item of snapshot) useChat.getState().insertMessageAt(partnerId, item.message, item.index)
    }
    const remote = serverIds.length > 0 ? deleteChatMessages(serverIds) : Promise.resolve()
    void remote.catch((err) => {
      console.warn('[chat] bulk delete failed', err)
      restoreLocal()
      setError('chat.deleteFailed')
    })
    showToast(
      t('chat.bulkDeleted', { n: snapshot.length }),
      mineAll
        ? () => {
            restoreLocal()
            if (serverIds.length > 0 && userId) {
              void remote
                .then(() =>
                  restoreChatMessages(
                    userId,
                    partnerId,
                    snapshot.map((item) => item.message),
                  ),
                )
                .catch((err) => {
                  console.warn('[chat] bulk restore failed', err)
                  for (const item of snapshot) {
                    useChat.getState().deleteMessage(partnerId, item.message.id)
                  }
                  setError('chat.deleteFailed')
                })
            }
          }
        : undefined,
    )
  }

  const pinnedMessages = useMemo(() => messages.filter((msg) => msg.pinned), [messages])

  const jumpToNextPinned = () => {
    if (pinnedMessages.length === 0) return
    const index = pinCursorRef.current % pinnedMessages.length
    pinCursorRef.current = index + 1
    jumpToMessage(pinnedMessages[index].id)
  }

  const jumpToMatch = (index: number) => {
    if (matches.length === 0) return
    const next = ((index % matches.length) + matches.length) % matches.length
    setSearchIndex(next)
    const target = matches[next]
    if (target) jumpToMessage(target.id)
  }

  const changeSearch = (value: string) => {
    setSearchQuery(value)
    setSearchIndex(0)
  }

  const toggleSearch = () => {
    if (searchOpen) closeSearch()
    else {
      setSearchOpen(true)
      setEmojiOpen(false)
      closeMenu()
    }
  }

  const scrollToBottom = () => {
    const el = threadRef.current
    if (!el) return
    stickToBottomRef.current = true
    setNearBottom(true)
    setUnreadDividerId(null)
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    if (selectedId) {
      const state = useChat.getState()
      const list = state.threads[selectedId] ?? []
      const last = list[list.length - 1]
      if (last) {
        state.markThreadRead(selectedId, last.createdAt)
        markReadRemote(selectedId)
      }
    }
  }

  // Presence comes only from the partner's heartbeat row (`chat_presence`): never from local chat
  // actions or the age of a message. A stale heartbeat drops back to Offline after the TTL.
  const presence = useMemo(() => {
    if (!partner) return { online: false, label: '' }
    const entry = presenceMap?.[partner.id]
    const online = Boolean(entry?.online) && nowTick - (entry?.lastSeenAt ?? 0) < CHAT_PRESENCE_TTL_MS
    if (online) return { online: true, label: t('chat.online') }
    const seenAt = entry?.lastSeenAt ?? 0
    if (seenAt) {
      const date = new Date(seenAt)
      if (date.toDateString() === new Date(nowTick).toDateString()) {
        return {
          online: false,
          label: t('chat.lastSeenAt', {
            time: date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          }),
        }
      }
    }
    return { online: false, label: t('chat.lastSeenRecently') }
  }, [partner, presenceMap, t, nowTick])

  // Listen Together: derive the partner's live position from their latest broadcast and allow one-tap join.
  const listenTrack = listenPartner?.track ?? null
  const listenDuration =
    listenTrack && typeof listenTrack.duration === 'number' && listenTrack.duration > 0
      ? listenTrack.duration
      : 0
  const listenElapsed = listenPartner
    ? Math.max(
        0,
        listenPartner.position +
          (listenPartner.playing ? Math.max(0, (listenTick - listenPartner.receivedAt) / 1000) : 0),
      )
    : 0
  const listenPos = listenDuration > 0 ? Math.min(listenDuration, listenElapsed) : listenElapsed
  const listenSame = Boolean(listenTrack && currentTrack?.id === listenTrack.id)
  const joinListen = () => {
    if (!listenPartner || !listenTrack) return
    stopVoice()
    stopPreview()
    const player = usePlayer.getState()
    const wasSame = player.current?.id === listenTrack.id
    if (!wasSame) player.playQueue([listenTrack], 0, { type: 'library' })
    const apply = () => {
      try {
        const active = usePlayer.getState()
        if (active.current?.id !== listenTrack.id) return
        if (listenPartner.playing && active.status !== 'playing') active.play()
        if (listenPos > 0) active.seek(listenPos)
      } catch {
        // Best-effort sync; playback still continues if the seek fails.
      }
    }
    if (wasSame) apply()
    else window.setTimeout(apply, 350)
  }

  const toggleStage = () => {
    if (session.open) {
      session.closeStage()
      return
    }
    stopVoice()
    stopPreview()
    session.openStage()
  }

  const scrollToFirst = () => {
    const el = threadRef.current
    if (!el || messages.length === 0) return
    stickToBottomRef.current = false
    setNearBottom(false)
    el.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const applyWallpaper = (next: ChatWallpaper): boolean => {
    if (!selectedId) {
      setWallpaper(next)
      return true
    }
    const previous = wallpaper
    const saved = writeChatWallpaper(selectedId, next)
    if (!saved) {
      // Storage quota or blocked storage: keep the previous working wallpaper instead of a
      // session-only change the user thinks was saved.
      setWallpaper(previous)
      return false
    }
    setWallpaper(next)
    return true
  }

  const runConfirm = async () => {
    const action = confirmAction
    const partnerId = selectedId
    if (!action || !partnerId || confirmBusy) return
    if (confirmDeleteForBoth && !userId) {
      setConfirmError(action === 'clear' ? 'chat.clearFailed' : 'chat.deleteChatFailed')
      return
    }
    const applyDone = () => {
      const cutoff = Date.now()
      useChat.getState().setClearedAt(partnerId, cutoff)
      if (action === 'clear') {
        useChat.getState().clearThread(partnerId)
        setUnreadDividerId(null)
        setSelectedIds(new Set())
        resetComposer()
        closeSearch()
        setPendingImage(null)
        setPendingVoice(null)
        setText('')
        showToast(t(confirmDeleteForBoth ? 'chat.cleared' : 'chat.clearedForMe'))
      } else {
        useChat.getState().deleteThread(partnerId)
        setPartners((prev) => prev.filter((item) => item.id !== partnerId))
        setPendingImage(null)
        setText('')
        closeThread()
        delete draftsRef.current[partnerId]
        showToast(t(confirmDeleteForBoth ? 'chat.chatDeleted' : 'chat.deletedForMe'))
      }
      setConfirmAction(null)
      setConfirmDeleteForBoth(false)
    }
    if (!confirmDeleteForBoth) {
      setConfirmError(null)
      applyDone()
      return
    }
    setConfirmBusy(true)
    setConfirmError(null)
    try {
      if (!userId) throw new Error('Cloud is not configured')
      await deleteConversationMessages(userId, partnerId)
      applyDone()
    } catch (err) {
      console.warn('[chat] conversation delete failed', err)
      setConfirmError(action === 'clear' ? 'chat.clearFailed' : 'chat.deleteChatFailed')
    } finally {
      setConfirmBusy(false)
    }
  }

  const renderMessage = (
    msg: ChatMessage,
    options: { grouped: boolean; highlight: string; spacingClass: string },
  ) => {
    const { highlight, spacingClass } = options
    const mine = msg.from === 'me'
    const selected = selectedIds.has(msg.id)
    const bubbleTone = mine
      ? 'rounded-br-md border border-accent/25 bg-accent/[0.16] text-fg'
      : 'rounded-bl-md border border-line/80 bg-raised text-fg'
    const parent = msg.replyTo ? messages.find((item) => item.id === msg.replyTo) : undefined
    const flashing = flashId === msg.id
    const gestureEnabled = canChat && !selectMode

    // Grouped reactions: one chip per emoji with a count and whether the user reacted.
    const reactionGroups: { emoji: string; count: number; mine: boolean }[] = []
    for (const reaction of msg.reactions ?? []) {
      const existing = reactionGroups.find((group) => group.emoji === reaction.emoji)
      if (existing) {
        existing.count += 1
        if (reaction.from === 'me') existing.mine = true
      } else {
        reactionGroups.push({ emoji: reaction.emoji, count: 1, mine: reaction.from === 'me' })
      }
    }

    const messageHandlers = {
      onContextMenu: (e: ReactMouseEvent<HTMLDivElement>) => {
        if (!gestureEnabled) return
        e.preventDefault()
        cancelPress()
        openMenu(msg.id, e.clientX, e.clientY)
      },
      onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!gestureEnabled || e.pointerType !== 'touch') return
        cancelPress()
        const target = e.target as Element | null
        if (target?.closest('a, button')) return
        const x = e.clientX
        const y = e.clientY
        const id = msg.id
        const timer = window.setTimeout(() => {
          if (pressRef.current?.id !== id) return
          pressRef.current = null
          openMenu(id, x, y)
          try {
            navigator.vibrate?.(10)
          } catch {
            /* vibration is optional */
          }
        }, LONG_PRESS_MS)
        pressRef.current = { id, x, y, timer }
      },
      onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => {
        const press = pressRef.current
        if (!press) return
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > LONG_PRESS_MOVE_PX) {
          cancelPress()
          lastTapRef.current = null
        }
      },
      onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => {
        const press = pressRef.current
        if (!press) return
        window.clearTimeout(press.timer)
        pressRef.current = null
        if (e.pointerType !== 'touch') return
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > LONG_PRESS_MOVE_PX) return
        const target = e.target as Element | null
        if (target?.closest('a, button')) return
        const now = Date.now()
        const last = lastTapRef.current
        if (last && last.id === msg.id && now - last.time <= DOUBLE_TAP_MS) {
          lastTapRef.current = null
          reactTo(msg.id, QUICK_REACTIONS[0])
          try {
            navigator.vibrate?.(8)
          } catch {
            /* vibration is optional */
          }
          return
        }
        lastTapRef.current = { id: msg.id, time: now }
      },
      onPointerCancel: cancelPress,
      onPointerLeave: cancelPress,
    }

    let body
    if (msg.kind === 'track' && msg.track) {
      const trackActive = samePlaybackTrack(currentTrack, msg.track)
      const trackPlaying = trackActive && playerStatus === 'playing'
      const trackLabel = trackPlaying ? t('chat.pauseTrack') : t('chat.playTrack')
      body = (
        <button
          type="button"
          onClick={() => playSharedTrack(msg)}
          aria-label={`${trackLabel}: ${msg.track.title}`}
          title={`${trackLabel}: ${msg.track.title}`}
          aria-pressed={trackPlaying}
          className={`group flex min-w-0 max-w-full items-center gap-3 rounded-2xl border p-2.5 text-left transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
            mine
              ? 'border-accent/30 bg-accent/[0.14] hover:bg-accent/20'
              : 'border-line/80 bg-raised hover:bg-raised-2'
          } ${trackActive ? 'ring-1 ring-accent/45' : ''} ${flashing ? 'ring-2 ring-accent/60' : ''}`}
          style={{ width: 'min(18rem, 80vw)' }}
        >
          <Artwork track={msg.track} className="h-12 w-12 shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block font-mono text-[10px] uppercase tracking-[0.16em] text-dim">
              {t('chat.sharedTrack')}
            </span>
            <span className="mt-0.5 block truncate text-sm font-medium text-fg">{msg.track.title}</span>
            <span className="block truncate text-xs text-dim">
              {msg.track.artist}
              {msg.track.duration ? ` · ${formatTime(msg.track.duration)}` : ''}
            </span>
          </span>
          <span
            aria-hidden="true"
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition-transform duration-150 group-hover:scale-105 group-active:scale-95 motion-reduce:transition-none ${
              trackActive ? 'ring-2 ring-accent/25' : ''
            }`}
          >
            {trackPlaying ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
          </span>
        </button>
      )
    } else if (msg.kind === 'image' && msg.image) {
      const imageSrc = msg.image
      body = (
        <div
          className={`min-w-0 overflow-hidden rounded-2xl border p-1.5 ${
            mine ? 'border-accent/30 bg-accent/[0.14]' : 'border-line/80 bg-raised'
          } ${flashing ? 'ring-2 ring-accent/60' : ''}`}
          style={{ width: 'min(16rem, 80vw)' }}
        >
          <button
            type="button"
            onClick={() => setLightbox({ src: imageSrc, alt: t('chat.imageMessage') })}
            aria-label={t('chat.openImage')}
            className="group/image relative block w-full min-w-0 overflow-hidden rounded-xl bg-fg/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            <MessageImage src={imageSrc} alt={t('chat.imageMessage')} />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-black/0 transition-colors group-hover/image:bg-black/10 motion-reduce:transition-none"
            />
          </button>
          {msg.text && (
            <div className="whitespace-pre-wrap break-words px-1.5 pb-1 pt-2 text-sm leading-snug [overflow-wrap:anywhere] text-fg">
              <MessageText text={msg.text} {...(highlight ? { highlight } : {})} />
            </div>
          )}
        </div>
      )
    } else if (msg.kind === 'voice' && msg.voice) {
      const active = voiceId === msg.id
      const playing = active && voicePlaying
      const saved = voicePositions[msg.id] ?? 0
      const elapsed = active ? voiceTime : saved
      const total = active && voiceDur > 0 ? voiceDur : msg.voice.duration
      const pct = total > 0 ? Math.min(100, Math.max(0, (elapsed / total) * 100)) : 0
      body = (
        <div
          className={`min-w-0 rounded-2xl border px-2.5 py-2.5 ${
            mine ? 'border-accent/30 bg-accent/[0.14]' : 'border-line/80 bg-raised'
          } ${flashing ? 'ring-2 ring-accent/60' : ''}`}
          style={{ width: 'min(16.5rem, 82vw)' }}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => toggleVoice(msg)}
              aria-label={playing ? t('chat.pauseVoice') : t('chat.playVoice')}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition-transform duration-150 hover:scale-105 active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              {playing ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
            </button>
            <div className="min-w-0 flex-1">
              <VoiceWaveform
                pct={pct}
                peaks={msg.voice.peaks}
                seed={msg.id}
                onScrub={(ratio) => seekVoice(msg, ratio)}
                label={t('chat.voiceMessage')}
                className="h-7"
              />
              <div className="mt-1 flex min-w-0 items-center justify-between gap-2 text-[10px] text-dim">
                <span className="min-w-0 truncate">{t('chat.voiceMessage')}</span>
                <span className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={cycleVoiceRate}
                    aria-label={`${t('chat.voiceSpeed')}: ${speedLabel(voiceRate)}`}
                    title={t('chat.voiceSpeed')}
                    className="tnum inline-flex h-5 items-center rounded-full border border-accent/45 bg-accent/15 px-1.5 text-[10px] font-medium text-accent transition-colors hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                  >
                    {speedLabel(voiceRate)}
                  </button>
                  <span className="tnum">
                    {elapsed > 0.05
                      ? `${formatTime(elapsed)} / ${formatTime(total)}`
                      : formatTime(msg.voice.duration)}
                  </span>
                </span>
              </div>
            </div>
          </div>
        </div>
      )
    } else {
      body = (
        <div
          className={`max-w-[85%] min-w-0 rounded-2xl px-3 py-2 text-sm leading-snug ${bubbleTone} ${
            flashing ? 'ring-2 ring-accent/60' : ''
          }`}
        >
          <MessageText text={msg.text ?? ''} {...(highlight ? { highlight } : {})} />
        </div>
      )
    }

    return (
      <div
        ref={(el) => {
          messageRefs.current[msg.id] = el
        }}
        {...messageHandlers}
        tabIndex={selectMode ? 0 : -1}
        onKeyDown={
          selectMode
            ? (e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  e.preventDefault()
                  toggleSelected(msg.id)
                }
              }
            : undefined
        }
        role={selectMode ? 'checkbox' : undefined}
        aria-checked={selectMode ? selected : undefined}
        aria-label={selectMode ? t('chat.selectMessage') : undefined}
        onClickCapture={
          selectMode
            ? (e: ReactMouseEvent<HTMLDivElement>) => {
                e.stopPropagation()
                e.preventDefault()
                toggleSelected(msg.id)
              }
            : undefined
        }
        className={`flex min-w-0 flex-col gap-1 ${spacingClass} ${mine ? 'items-end' : 'items-start'}`}
      >
        {msg.pinned && (
          <div className="flex min-w-0 max-w-full items-center gap-1.5 px-0.5">
            <PinGlyph size={11} className="shrink-0 text-accent/80" />
          </div>
        )}

        <div className={`flex w-full min-w-0 max-w-full items-end gap-1.5 ${mine ? 'flex-row-reverse' : 'flex-row'}`}>
          {selectMode && (
            <span
              aria-hidden="true"
              className={`mb-1 grid h-5 w-5 shrink-0 place-items-center rounded-full border transition-colors motion-reduce:transition-none ${
                selected ? 'border-accent bg-accent text-on-accent' : 'border-line-strong text-transparent'
              }`}
            >
              <CheckIcon size={11} />
            </span>
          )}
          <div className={`flex min-w-0 max-w-full flex-1 flex-col gap-1 ${mine ? 'items-end' : 'items-start'}`}>
        {parent && (
          <button
            type="button"
            onClick={() => jumpToMessage(parent.id)}
            className={`block max-w-[85%] min-w-0 rounded-xl border-l-2 border-accent/60 bg-fg/[0.05] px-2.5 py-1.5 text-left text-[11px] leading-snug transition-colors hover:bg-fg/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
              mine ? 'self-end' : 'self-start'
            }`}
          >
            <span className="block truncate font-medium text-accent/90">
              {parent.from === 'me' ? t('chat.you') : partner?.name}
            </span>
            <span className="line-clamp-2 break-words [overflow-wrap:anywhere] text-dim">
              <PreviewText text={previewOf(parent)} />
            </span>
          </button>
        )}

        {body}

        {reactionGroups.length > 0 && (
          <div
            key={(msg.reactions ?? []).map((reaction) => `${reaction.emoji}:${reaction.from}`).join('|')}
            className={`animate-reaction motion-reduce:animate-none mt-0.5 flex max-w-full min-w-0 flex-wrap items-center gap-0.5 rounded-2xl border border-line bg-raised/85 px-1 py-0.5 shadow-[0_4px_12px_-6px_rgba(0,0,0,0.6)] backdrop-blur-md ${
              mine ? 'justify-end' : 'justify-start'
            }`}
          >
            {reactionGroups.map((group) => (
              <button
                key={group.emoji}
                type="button"
                onClick={() => reactTo(msg.id, group.emoji)}
                aria-label={t('chat.removeReaction', { emoji: group.emoji })}
                aria-pressed={group.mine}
                className={`inline-flex h-6 min-w-0 items-center gap-0.5 rounded-full px-1.5 text-[11px] leading-none transition-[background-color,transform] duration-150 active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                  group.mine ? 'bg-accent/20 text-accent' : 'text-fg hover:bg-fg/[0.09]'
                }`}
              >
                <span className="inline-flex h-[13px] w-[13px] shrink-0 items-center justify-center overflow-hidden [&>img]:h-full [&>img]:w-full [&>span]:text-[11px] [&>span]:leading-none">
                  <AppleEmoji emoji={group.emoji} />
                </span>
                {group.count > 1 && <span className="tnum text-[10px] font-medium">{group.count}</span>}
              </button>
            ))}
          </div>
        )}

        <span className="tnum flex items-center gap-1 px-1 text-[10px] text-dim/80">
          {msg.editedAt ? <span>{t('chat.edited')}</span> : null}
          <span>{messageTime(msg.createdAt)}</span>
          {mine &&
            (msg.status === 'failed' ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  retryMessage(msg)
                }}
                aria-label={`${t('chat.failed')} — ${t('chat.retry')}`}
                title={`${t('chat.failed')} — ${t('chat.retry')}`}
                className="inline-flex items-center gap-1 rounded-full px-1 text-red-400 transition-colors hover:bg-red-500/10 hover:text-red-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
              >
                <ReadCheck read={false} status="failed" />
                <span className="text-[10px] font-medium">{t('chat.retry')}</span>
              </button>
            ) : (
              <span
                aria-label={
                  msg.status === 'pending'
                    ? t('chat.sending')
                    : msg.read
                      ? t('chat.read')
                      : t('chat.sent')
                }
                title={
                  msg.status === 'pending'
                    ? t('chat.sending')
                    : msg.read
                      ? t('chat.read')
                      : t('chat.sent')
                }
              >
                <ReadCheck read={Boolean(msg.read)} status={msg.status} />
              </span>
            ))}
        </span>
          </div>
        </div>
      </div>
    )
  }

  let menuStyle: CSSProperties | null = null
  const menuMsg = menu ? messages.find((item) => item.id === menu.msgId) : undefined
  if (menu) {
    const width = `min(${MENU_WIDTH}px, calc(100vw - 1rem))`
    menuStyle = menuPos
      ? { left: menuPos.left, top: menuPos.top, width }
      : { left: menu.x, top: menu.y, width, visibility: 'hidden' }
  }

  const replyTarget = replyTo ? messages.find((item) => item.id === replyTo) : undefined
  const editingTarget = editingId ? messages.find((item) => item.id === editingId) : undefined

  const threadShellStyle = threadOpen
    ? ({
        '--chat-vv-h': `${viewport.height}px`,
        '--chat-vv-top': `${viewport.top}px`,
      } as CSSProperties)
    : undefined

  const totalDirectUnread = Object.values(unreadByPartner).reduce((sum, count) => sum + count, 0)

  return (
    <section
      className={`relative min-w-0 overflow-x-hidden ${
        threadOpen
          ? 'chat-thread-shell w-full md:static md:z-auto md:mx-auto md:block md:h-auto md:max-h-none md:overflow-visible md:bg-transparent md:pb-10 md:pt-4'
          : 'mx-auto w-full pb-10 pt-2 md:pt-4'
      }`}
      style={threadShellStyle}
      data-kb-open={threadOpen && viewport.keyboard ? 'true' : undefined}
      aria-label={t('chat.title')}
    >
      {/* Own Premium status banner, shown until Premium is active. */}
      {!selfPremium && (
        <div className="mb-4 rounded-2xl border border-accent/25 bg-accent/[0.06] p-4">
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
              <SparkleIcon size={16} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-fg">{t('chat.needSelfPremium.title')}</p>
              <p className="mt-1 text-xs leading-relaxed text-dim">{t('chat.needSelfPremium.body')}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link
                  to="/premium"
                  className="inline-flex min-h-10 items-center rounded-full bg-accent px-4 text-xs font-medium text-on-accent transition-transform duration-100 hover:brightness-110 active:scale-[0.98] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                >
                  {t('chat.goPremium')}
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}

      <div
        className={
          threadOpen
            ? 'flex min-h-0 min-w-0 flex-1 flex-col gap-0 md:grid md:h-[min(80dvh,780px)] md:min-h-[480px] md:grid-cols-[280px_minmax(0,1fr)] md:gap-5 lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[360px_minmax(0,1fr)]'
            : 'grid min-h-0 min-w-0 gap-4 md:h-[min(80dvh,780px)] md:min-h-[480px] md:grid-cols-[280px_minmax(0,1fr)] md:gap-5 lg:grid-cols-[320px_minmax(0,1fr)] xl:grid-cols-[360px_minmax(0,1fr)]'
        }
      >
        {/* Direct / Groups / Friends list. Bounded height so it scrolls inside the card. */}
        <aside
          className={`h-[min(72dvh,680px)] min-h-[400px] min-w-0 flex-col md:h-full md:min-h-0 ${
            threadOpen ? 'hidden md:flex' : 'flex'
          }`}
        >
          <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-line/60 bg-raised/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.035),0_14px_40px_-32px_rgba(0,0,0,0.75)] backdrop-blur-xl">
            <div className="shrink-0 border-b border-line/60 px-2.5 py-2 sm:px-3 sm:py-2.5">
              <ChatTabs active={chatTab} onChange={changeChatTab} counts={{ direct: totalDirectUnread, groups: groups.length }} />
            </div>
            {chatTab === 'direct' && (
            <div
              role="tabpanel"
              id="chat-tabpanel-direct"
              aria-labelledby="chat-tab-direct"
              className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            >
            <div className="shrink-0 border-b border-line/50 px-3 py-2.5">
              <div className="relative min-w-0">
                <SearchIcon
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('chat.searchPlaceholder')}
                  aria-label={t('chat.searchPlaceholder')}
                  maxLength={80}
                  className="h-10 w-full min-w-0 rounded-xl border border-line/60 bg-fg/[0.025] pl-9 pr-2.5 text-base text-fg placeholder:text-dim transition-[border-color,box-shadow] focus:border-accent/50 focus:ring-2 focus:ring-accent/20 focus:outline-none sm:h-9 sm:text-xs"
                />
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-2">
              {peopleLoading && filteredPartners.length === 0 ? (
                <div className="flex flex-col gap-1" role="status" aria-live="polite">
                  <span className="sr-only">{t('common.loading')}</span>
                  {[0, 1, 2, 3, 4].map((row) => (
                    <div
                      key={row}
                      aria-hidden="true"
                      className="flex min-h-14 items-center gap-3 rounded-xl px-2.5 py-2.5"
                    >
                      <span className="chat-skeleton h-10 w-10 shrink-0 rounded-full" />
                      <span className="min-w-0 flex-1">
                        <span className="chat-skeleton block h-3 w-2/5 rounded-full" />
                        <span className="chat-skeleton mt-2 block h-2.5 w-1/4 rounded-full" />
                      </span>
                    </div>
                  ))}
                </div>
              ) : filteredPartners.length === 0 ? (
                <div className="flex flex-col items-center gap-2.5 rounded-xl border border-line/50 bg-fg/[0.02] px-4 py-7 text-center">
                  <span
                    aria-hidden="true"
                    className="grid h-11 w-11 place-items-center rounded-2xl border border-line/60 bg-fg/[0.03] text-dim"
                  >
                    {trimmedQuery ? <SearchIcon size={18} /> : <ChatIcon size={18} />}
                  </span>
                  <p className="max-w-[15rem] text-balance text-xs leading-relaxed text-dim">
                    {trimmedQuery ? t('chat.searchEmpty') : t('chat.emptyPeople')}
                  </p>
                  {trimmedQuery ? (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      className="inline-flex min-h-9 items-center rounded-full border border-line/70 px-3 text-[11px] font-medium text-fg transition-colors hover:bg-fg/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                    >
                      {t('search.clear')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => changeChatTab('friends')}
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-accent px-3 text-[11px] font-semibold text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                    >
                      <UserIcon size={13} />
                      {t('chat.emptyDirectCta')}
                    </button>
                  )}
                </div>
              ) : (
              <div className="flex min-w-0 flex-col gap-1">
              {filteredPartners.map((item) => {
                const active = item.id === selectedId
                const itemThread = threads[item.id] ?? EMPTY_MESSAGES
                const lastPreview = listPreviewOf(itemThread[itemThread.length - 1])
                const itemPresence = presenceMap?.[item.id]
                const itemOnline =
                  Boolean(itemPresence?.online) &&
                  nowTick - (itemPresence?.lastSeenAt ?? 0) < CHAT_PRESENCE_TTL_MS
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openPartner(item)}
                    className={`group relative flex min-h-14 w-full min-w-0 items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/80 ${
                      active ? 'bg-accent/[0.08]' : 'hover:bg-fg/[0.04]'
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-2 left-0 w-0.5 rounded-r-full bg-accent"
                      />
                    )}
                    <span className="relative shrink-0">
                      <ProfileAvatar
                        name={item.name}
                        avatarUrl={item.avatarUrl}
                        className="h-10 w-10 rounded-full text-sm ring-1 ring-line"
                        iconSize={16}
                      />
                      <span
                        aria-hidden="true"
                        className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-raised ${
                          itemOnline ? 'bg-emerald-400' : 'bg-dim/40'
                        }`}
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="min-w-0 truncate text-sm font-medium text-fg">{item.name}</span>
                        {item.premium && item.badge && (
                          <span className="shrink-0">
                            <ActiveBadgeMark badge={item.badge} />
                          </span>
                        )}
                      </span>
                      {lastPreview ? (
                        <span className="mt-0.5 block truncate text-[11px] text-dim">{lastPreview}</span>
                      ) : item.handle ? (
                        <span className="mt-0.5 block truncate font-mono text-[11px] text-dim">
                          @{item.handle}
                        </span>
                      ) : null}
                    </span>
                    {(unreadByPartner[item.id] ?? 0) > 0 && (
                      <span
                        aria-label={t('chat.unreadCount', { n: unreadByPartner[item.id] })}
                        className="tnum inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-accent px-1.5 text-[10px] font-semibold text-on-accent"
                      >
                        {(unreadByPartner[item.id] ?? 0) > 99 ? '99+' : unreadByPartner[item.id]}
                      </span>
                    )}
                  </button>
                )
              })}
              </div>
              )}
            </div>
            </div>
            )}
            {chatTab === 'groups' && userId && (
              <div
                role="tabpanel"
                id="chat-tabpanel-groups"
                aria-labelledby="chat-tab-groups"
                className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
              >
                <GroupsPanel
                  selfId={userId}
                  selectedGroupId={selectedGroup?.id ?? null}
                  reloadKey={groupsReloadKey}
                  onSelect={openGroup}
                  onGroupsLoaded={handleGroupsLoaded}
                />
              </div>
            )}
            {chatTab === 'friends' && (
              <div
                role="tabpanel"
                id="chat-tabpanel-friends"
                aria-labelledby="chat-tab-friends"
                className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
              >
                {userId ? (
                  <FriendsPanel selfId={userId} onOpenDirect={openDirectFriend} onFriendsLoaded={setFriendsCount} />
                ) : (
                  <div className="flex flex-1 items-center justify-center px-4 py-8 text-center text-xs text-dim">
                    {t('common.loading')}
                  </div>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Conversation panel. An open thread has no rectangular backing: the rounded header and
            composer sit directly on the page surface without a boxy strip behind their corners. */}
        <div
          className={`chat-thread-panel min-h-0 min-w-0 flex-col ${
            selectedGroup
              ? 'flex flex-1 md:h-full'
              : selectedId
                ? `flex flex-1 md:h-full ${partner ? `chat-wallpaper ${chatWallpaperClass(wallpaper)}` : ''}`
                : 'hidden h-[min(72dvh,680px)] min-h-[400px] md:flex md:h-full md:min-h-0 md:rounded-2xl md:border md:border-line/60 md:bg-raised/50 md:shadow-[inset_0_1px_0_rgba(255,255,255,0.035),0_14px_40px_-32px_rgba(0,0,0,0.75)] md:backdrop-blur-xl'
          }`}
          style={!selectedGroup && selectedId && partner ? chatWallpaperStyle(wallpaper) : undefined}
        >
          {selectedGroup && userId ? (
            <GroupChatRoom
              key={selectedGroup.id}
              group={selectedGroup}
              selfId={userId}
              onClose={() => setSelectedGroup(null)}
              onGroupChange={handleGroupChange}
              onRemoved={handleGroupRemoved}
            />
          ) : !partner ? (
            <div className="flex min-h-0 flex-1 items-center justify-center px-4 py-6 sm:px-8 sm:py-8">
              <div className="chat-empty-stage w-full max-w-sm rounded-2xl border border-line/40 bg-raised/70 p-5 text-center shadow-[inset_0_1px_0_rgba(255,255,255,0.035),0_18px_50px_-38px_rgba(0,0,0,0.8)] backdrop-blur-xl sm:p-7">
                <span
                  aria-hidden="true"
                  className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-accent/25 bg-accent/10 text-accent"
                >
                  {chatTab === 'groups' ? <UsersIcon size={20} /> : chatTab === 'friends' ? <UserIcon size={20} /> : <ChatIcon size={20} />}
                </span>
                <h3 className="mt-4 text-base font-semibold tracking-tight text-fg">
                  {chatTab === 'groups'
                    ? t('chat.tab.groups')
                    : chatTab === 'friends'
                      ? t('chat.tab.friends')
                      : t('chat.tab.direct')}
                </h3>
                <p className="mx-auto mt-1.5 max-w-[17rem] text-balance text-xs leading-relaxed text-dim">
                  {chatTab === 'groups'
                    ? t('chat.groups.emptyBody')
                    : chatTab === 'friends'
                      ? friendsCount > 0
                        ? t('chat.friends.pick')
                        : t('chat.friends.empty')
                      : t('chat.pickPartner')}
                </p>
                {chatTab === 'direct' && (
                  <button
                    type="button"
                    onClick={() => changeChatTab('friends')}
                    className="mt-4 inline-flex min-h-10 items-center gap-1.5 rounded-full bg-accent px-4 text-[11px] font-semibold text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                  >
                    <UserIcon size={13} />
                    {t('chat.emptyDirectCta')}
                  </button>
                )}
                <div
                  role="group"
                  aria-label={t('chat.tabsLabel')}
                  className="mt-5 grid grid-cols-3 gap-1.5"
                >
                  {([
                    { id: 'direct' as ChatTab, label: t('chat.tab.direct'), Icon: ChatIcon },
                    { id: 'groups' as ChatTab, label: t('chat.tab.groups'), Icon: UsersIcon },
                    { id: 'friends' as ChatTab, label: t('chat.tab.friends'), Icon: UserIcon },
                  ]).map(({ id, label, Icon }) => {
                    const active = chatTab === id
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => changeChatTab(id)}
                        aria-pressed={active}
                        className={`flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 rounded-xl border px-1.5 py-2 text-[10px] font-semibold transition-[background-color,border-color,color,transform] duration-200 motion-reduce:transition-none active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:text-[11px] ${
                          active
                            ? 'border-accent/30 bg-accent/10 text-accent'
                            : 'border-line/60 bg-fg/[0.03] text-dim hover:border-line-strong hover:bg-fg/[0.06] hover:text-fg'
                        }`}
                      >
                        <Icon size={15} className="shrink-0" />
                        <span className="min-w-0 max-w-full truncate">{label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Thread header: back on phones, partner identity with online / last seen status. */}
              <div className="relative z-20 mx-2 mt-2 flex min-w-0 shrink-0 items-center gap-2.5 rounded-[22px] border border-line/70 bg-raised px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_10px_28px_-20px_rgba(0,0,0,0.55)] sm:mx-3 sm:px-4 sm:py-2.5">
                <button
                  type="button"
                  onClick={closeThread}
                  aria-label={t('chat.back')}
                  title={t('chat.back')}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:hidden"
                >
                  <BackIcon size={18} />
                </button>
                {searchOpen ? (
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    <div className="relative min-w-0 flex-1">
                      <SearchIcon
                        size={13}
                        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim"
                      />
                      <input
                        autoFocus
                        value={searchQuery}
                        onChange={(e) => changeSearch(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            closeSearch()
                            return
                          }
                          if (e.key === 'Enter') {
                            e.preventDefault()
                            jumpToMatch(e.shiftKey ? safeIndex - 1 : safeIndex + 1)
                          }
                        }}
                        placeholder={t('chat.searchChatPlaceholder')}
                        aria-label={t('chat.searchChatPlaceholder')}
                        maxLength={80}
                        className="h-8 w-full min-w-0 rounded-full border border-line bg-base/50 pl-8 pr-2.5 text-base text-fg placeholder:text-dim focus:border-accent/60 focus:outline-none sm:text-xs"
                      />
                    </div>
                    {searchQuery.trim().length > 0 && (
                      <span className="tnum shrink-0 whitespace-nowrap text-[11px] text-dim">
                        {matches.length > 0 ? t('chat.matchCount', { current: safeIndex + 1, total: matches.length }) : t('chat.noMatches')}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => jumpToMatch(safeIndex - 1)}
                      disabled={matches.length === 0}
                      aria-label={t('chat.prevMatch')}
                      title={t('chat.prevMatch')}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                    >
                      <ChevronUpIcon size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => jumpToMatch(safeIndex + 1)}
                      disabled={matches.length === 0}
                      aria-label={t('chat.nextMatch')}
                      title={t('chat.nextMatch')}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                    >
                      <ChevronDownIcon size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={closeSearch}
                      aria-label={t('chat.closeSearch')}
                      title={t('chat.closeSearch')}
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                    >
                      <CloseIcon size={13} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setInfoOpen(true)}
                    aria-label={t('chat.partnerInfo', { name: partner.name })}
                    title={t('chat.partnerInfo', { name: partner.name })}
                    className="-m-1 flex min-w-0 flex-1 items-center gap-2.5 rounded-xl p-1 text-left transition-colors hover:bg-fg/[0.05] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                  >
                    <ProfileAvatar
                      name={partner.name}
                      avatarUrl={partner.avatarUrl}
                      className="h-9 w-9 shrink-0 rounded-full text-sm ring-1 ring-line"
                      iconSize={15}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="min-w-0 truncate text-sm font-semibold text-fg">{partner.name}</span>
                        {partner.premium && partner.badge && <ActiveBadgeMark badge={partner.badge} />}
                      </div>
                      <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-dim" role="status" aria-live="polite">
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                            partnerTyping ? 'bg-accent' : presence.online ? 'bg-emerald-400' : 'bg-dim/50'
                          }`}
                        />
                        {partnerTyping ? (
                          <span className="inline-flex min-w-0 items-center gap-1 text-accent">
                            <span className="min-w-0 truncate">{t('chat.typing')}</span>
                            <span aria-hidden="true" className="inline-flex shrink-0 items-end gap-0.5 pb-0.5">
                              {[0, 1, 2].map((dot) => (
                                <span
                                  key={dot}
                                  className="h-1 w-1 rounded-full bg-accent animate-dot motion-reduce:animate-none"
                                  style={{ animationDelay: `${dot * 160}ms` }}
                                />
                              ))}
                            </span>
                          </span>
                        ) : (
                          <span className="min-w-0 truncate">{presence.label}</span>
                        )}
                      </div>
                    </div>
                  </button>
                )}
                {!searchOpen && selectMode && (
                  <button
                    type="button"
                    onClick={deleteSelected}
                    disabled={selectedIds.size === 0}
                    aria-label={t('chat.deleteSelected')}
                    title={t('chat.deleteSelected')}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-red-400/30 bg-red-500/10 px-2.5 text-[11px] font-semibold text-red-300 transition-colors hover:bg-red-500/20 disabled:opacity-40 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                  >
                    <TrashIcon size={14} />
                    <span className="tnum">{selectedIds.size}</span>
                    <span className="whitespace-nowrap">{t('chat.delete')}</span>
                  </button>
                )}
                {!searchOpen && canChat && !selectMode && (
                  <>
                    <button
                      type="button"
                      onClick={toggleSearch}
                      aria-label={t('chat.searchInChat')}
                      title={t('chat.searchInChat')}
                      aria-pressed={searchOpen}
                      className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
                        searchOpen ? 'bg-accent/15 text-accent' : 'text-dim hover:bg-fg/[0.07] hover:text-fg'
                      }`}
                    >
                      <SearchIcon size={16} />
                    </button>
                    <ChatHeaderMenu
                      shareTrackDisabled={!currentTrack}
                      stageOpen={session.open}
                      scrollFirstDisabled={messages.length === 0}
                      clearDisabled={messages.length === 0}
                      onShareTrack={shareTrack}
                      onToggleStage={toggleStage}
                      onScrollToFirst={scrollToFirst}
                      onChangeWallpaper={() => setWallpaperOpen(true)}
                      onClearHistory={() => {
                        setConfirmError(null)
                        setConfirmDeleteForBoth(false)
                        setConfirmAction('clear')
                      }}
                      onDeleteChat={() => {
                        setConfirmError(null)
                        setConfirmDeleteForBoth(false)
                        setConfirmAction('delete')
                      }}
                    />
                  </>
                )}
              </div>

              {/* Listen Together mini-session: partner's track, play/pause state and synced progress. */}
              {canChat && listenPartner && listenTrack && (
                <div className="flex min-w-0 shrink-0 items-center gap-2 border-b border-line bg-accent/[0.06] px-3 py-2 sm:px-4">
                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
                    <NoteIcon size={13} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-fg">
                      {listenSame
                        ? t('chat.listenSame')
                        : t('chat.listenPartner', { name: partner?.name ?? '' })}
                    </span>
                    <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-dim">
                      <span className="min-w-0 truncate">{listenTrack.title}</span>
                      <span aria-hidden="true" className="shrink-0 text-dim/50">
                        ·
                      </span>
                      <span className="tnum shrink-0">
                        {listenPartner.playing ? t('action.pause') : t('action.play')} {formatTime(listenPos)}
                      </span>
                    </span>
                    <span className="mt-1 block h-0.5 w-full overflow-hidden rounded-full bg-fg/10">
                      <span
                        className="block h-full origin-left rounded-full bg-accent transition-transform duration-500 motion-reduce:transition-none"
                        style={{
                          transform: `scaleX(${
                            listenDuration > 0 ? Math.min(100, Math.max(0, (listenPos / listenDuration) * 100)) / 100 : 0
                          })`,
                        }}
                      />
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={joinListen}
                    aria-label={`${listenSame ? t('chat.listenSync') : t('chat.listenJoin')} — ${listenTrack.title}`}
                    className="inline-flex h-8 shrink-0 items-center rounded-full bg-accent px-3 text-[11px] font-medium text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                  >
                    {listenSame ? t('chat.listenSync') : t('chat.listenJoin')}
                  </button>
                </div>
              )}

              {/* Pinned messages bar: jumps to and flashes the next pinned message. */}
              {canChat && pinnedMessages.length > 0 && (
                <button
                  type="button"
                  onClick={jumpToNextPinned}
                  aria-label={t('chat.pinned')}
                  className="flex min-w-0 shrink-0 items-center gap-2 border-b border-line bg-accent/[0.06] px-3 py-2 text-left transition-colors hover:bg-accent/[0.1] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/70 sm:px-4"
                >
                  <PinGlyph size={13} className="shrink-0 text-accent" />
                  <span className="min-w-0 flex-1 truncate text-xs text-fg">
                    <PreviewText text={previewOf(pinnedMessages[pinnedMessages.length - 1])} />
                  </span>
                  <span className="tnum shrink-0 text-[10px] text-dim">
                    {t('chat.pinnedCount', { n: pinnedMessages.length })}
                  </span>
                </button>
              )}

              {/* Message list: the only scrollable part of the bounded chat pane. */}
              <div className="relative min-h-0 flex-1">
                <div
                  ref={threadRef}
                  onScroll={onThreadScroll}
                  className="h-full min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain px-3 py-3 sm:px-4"
                >
                  {messages.length === 0 && canChat && (
                    <ChatWelcomeSticker seed={`${userId ?? 'guest'}:${selectedId ?? ''}`} />
                  )}
                  {messages.map((msg, index) => {
                    const prev = index > 0 ? messages[index - 1] : undefined
                    const day = dayStart(msg.createdAt)
                    const newDay = prev === undefined || dayStart(prev.createdAt) !== day
                    const grouped =
                      prev !== undefined &&
                      !newDay &&
                      prev.from === msg.from &&
                      msg.createdAt - prev.createdAt < GROUP_WINDOW_MS &&
                      !msg.replyTo
                    const dividerBefore = newDay || newMessageId === msg.id
                    const spacingClass =
                      index === 0 || dividerBefore ? '' : grouped ? 'mt-1' : 'mt-3.5'
                    const highlight =
                      searchOpen && searchQuery.trim().length > 0 && matchIds.has(msg.id)
                        ? searchQuery.trim()
                        : ''
                    return (
                      <Fragment key={msg.id}>
                        {newDay && <DateDivider label={dateLabel(day, todayStart, t)} />}
                        {newMessageId === msg.id && (
                          <UnreadDivider
                            label={liveUnreadId === msg.id ? t('chat.newMessage') : t('chat.unreadDivider')}
                          />
                        )}
                        {renderMessage(msg, { grouped, highlight, spacingClass })}
                      </Fragment>
                    )
                  })}
                </div>
                {!nearBottom && messages.length > 0 && (
                  <button
                    type="button"
                    onClick={scrollToBottom}
                    aria-label={t('chat.scrollToBottom')}
                    title={t('chat.scrollToBottom')}
                    className="absolute bottom-3 right-3 z-10 inline-flex h-9 max-w-[calc(100%-1.5rem)] min-w-9 items-center justify-center gap-1.5 rounded-full border border-line bg-raised/95 px-2.5 text-fg shadow-xl backdrop-blur-xl transition-transform duration-150 active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                  >
                    <ChevronDownIcon size={15} className="shrink-0" />
                    {unreadTail > 0 && (
                      <>
                        <span className="min-w-0 truncate text-[11px] font-medium text-accent">
                          {t('chat.newMessage')}
                        </span>
                        <span className="tnum inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-accent px-1.5 text-[10px] font-semibold text-on-accent">
                          {unreadTail > 99 ? '99+' : unreadTail}
                        </span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* Composer: available while the signed-in user has active Premium. */}
              {canChat && (
                <form
                  onSubmit={submit}
                  className="chat-composer shrink-0 bg-transparent px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 sm:px-4 sm:pt-3 md:pb-3"
                >
                  {replyTo && replyTarget && (
                    <div className="mb-1 flex min-w-0 items-center gap-1.5 rounded-lg border border-line bg-base/40 px-2 py-1.5">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[10px] font-medium uppercase tracking-[0.12em] text-accent/90">
                          {t('chat.replyTo')}
                        </span>
                        <span className="mt-0 block truncate text-xs text-dim">
                          <PreviewText text={previewOf(replyTarget)} />
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setReplyTo(null)}
                        aria-label={t('chat.cancel')}
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-dim hover:bg-fg/[0.07] hover:text-fg"
                      >
                        <CloseIcon size={12} />
                      </button>
                    </div>
                  )}
                  {editingId && (
                    <div className="mb-1 flex min-w-0 items-center gap-1.5 rounded-lg border border-accent/25 bg-accent/[0.06] px-2 py-1.5">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[10px] font-medium uppercase tracking-[0.12em] text-accent/90">
                          {t('chat.editing')}
                        </span>
                        <span className="mt-0 block truncate text-xs text-dim">
                          <PreviewText text={editingTarget?.text ?? ''} />
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={cancelEdit}
                        aria-label={t('chat.cancel')}
                        className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-dim hover:bg-fg/[0.07] hover:text-fg"
                      >
                        <CloseIcon size={12} />
                      </button>
                    </div>
                  )}
                  {pendingImage && (
                    <div className="mb-3 flex min-w-0 items-start gap-3 rounded-2xl border border-line bg-base/40 p-2.5">
                      <img
                        src={pendingImage}
                        alt={t('chat.imageMessage')}
                        decoding="async"
                        className="aspect-[4/3] w-24 shrink-0 rounded-xl object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-fg">{t('chat.imageMessage')}</p>
                        <button
                          type="button"
                          onClick={() => setPendingImage(null)}
                          className="mt-2 inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-fg/[0.05] px-3 text-[11px] text-dim transition-colors hover:text-fg motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                        >
                          <CloseIcon size={12} />
                          {t('chat.removeImage')}
                        </button>
                      </div>
                    </div>
                  )}

                  {pendingVoice && (
                    <div className="mb-3 flex min-w-0 items-center gap-2.5 rounded-2xl border border-line bg-base/40 p-2.5">
                      <button
                        type="button"
                        onClick={togglePreview}
                        aria-label={previewPlaying ? t('chat.pauseVoice') : t('chat.playVoice')}
                        title={previewPlaying ? t('chat.pauseVoice') : t('chat.playVoice')}
                        className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition-transform duration-150 hover:scale-105 active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                      >
                        {previewPlaying ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-fg">{t('chat.voicePreview')}</p>
                        <VoiceWaveform
                          pct={
                            pendingVoice.duration > 0
                              ? Math.min(100, Math.max(0, (previewTime / pendingVoice.duration) * 100))
                              : 0
                          }
                          peaks={pendingVoice.peaks}
                          seed="voice-preview"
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
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={discardPreview}
                          aria-label={t('chat.discardVoice')}
                          title={t('chat.discardVoice')}
                          className="grid h-9 w-9 place-items-center rounded-full text-dim transition-colors hover:bg-red-500/10 hover:text-red-300 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                        >
                          <TrashIcon size={15} />
                        </button>
                        <button
                          type="button"
                          onClick={sendPendingVoice}
                          aria-label={t('chat.sendVoice')}
                          title={t('chat.sendVoice')}
                          className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent text-on-accent shadow-[0_5px_14px_-6px_var(--color-accent)] transition-transform duration-100 hover:brightness-110 active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                        >
                          <SendIcon size={16} />
                        </button>
                      </div>
                    </div>
                  )}

                  {error && (
                    <p role="alert" className="mb-2 text-xs leading-relaxed text-red-400">
                      {t(error)}
                    </p>
                  )}

                  <div className="relative min-w-0">
                    {emojiOpen && (
                      <div
                        ref={emojiPanelRef}
                        role="dialog"
                        aria-label={t('chat.emojiPicker')}
                        className="absolute bottom-full right-0 z-20 mb-2 w-[min(18rem,calc(100vw-2.5rem))] min-w-0 rounded-2xl border border-line bg-raised p-2 shadow-2xl"
                      >
                        <EmojiPicker onPick={insertEmoji} />
                      </div>
                    )}
                    <div className={`min-w-0 rounded-[26px] border border-line/70 bg-raised p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_10px_28px_-20px_rgba(0,0,0,0.6)] transition-colors ${recording ? 'border-red-400/35' : 'focus-within:border-accent/60 focus-within:ring-2 focus-within:ring-accent/25'}`}>
                      {recording ? (
                        <div className="flex min-h-10 min-w-0 items-center gap-2.5 px-1.5 py-0.5">
                          <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-red-500 motion-reduce:animate-none" />
                          <span className="min-w-0 flex-1 truncate text-xs text-fg" role="status" aria-live="polite">
                            {t('chat.recording')} <span className="tnum">{formatTime(recElapsed)}</span>
                          </span>
                          <button
                            type="button"
                            onClick={cancelRecording}
                            aria-label={t('chat.cancel')}
                            title={t('chat.cancel')}
                            className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                          >
                            <CloseIcon size={15} />
                          </button>
                          <button
                            type="button"
                            onClick={toggleRecording}
                            aria-label={t('chat.stopRecording')}
                            title={t('chat.stopRecording')}
                            className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-red-500 text-white transition-transform active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                          >
                            <CheckIcon size={16} />
                          </button>
                        </div>
                      ) : (
                        <div className="flex min-w-0 items-end gap-1">
                      <input
                        ref={imageInputRef}
                        type="file"
                        accept="image/*"
                        onChange={onPickImage}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => imageInputRef.current?.click()}
                        aria-label={t('chat.attachImage')}
                        title={t('chat.attachImage')}
                        className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                      >
                        <ImageIcon size={17} />
                      </button>
                      <div className="relative min-w-0 flex-1">
                        {text.length === 0 && (
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-1.5 top-1 flex h-6 min-w-0 items-center text-base leading-6 text-dim sm:text-sm"
                          >
                            <span className="min-w-0 truncate">{t('chat.inputPlaceholder')}</span>
                          </span>
                        )}
                        {textHasEmoji && (
                          <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 overflow-hidden px-1.5 py-2 text-base leading-6 sm:text-sm"
                          >
                            <div
                              className="min-w-0 whitespace-pre-wrap break-words text-fg [overflow-wrap:anywhere]"
                              style={{ transform: `translateY(-${inputScroll}px)` }}
                            >
                              <EmojiText text={text} />
                              {'\u200b'}
                            </div>
                          </div>
                        )}
                        <textarea
                          ref={textInputRef}
                          value={text}
                          onChange={(e) => {
                            const value = e.target.value
                            setText(value)
                            if (value.trim().length > 0) notifyTyping()
                            else stopTyping()
                          }}
                          onBlur={stopTyping}
                          onScroll={(e) => setInputScroll(e.currentTarget.scrollTop)}
                          onKeyDown={onInputKeyDown}
                          maxLength={1000}
                          rows={1}
                          aria-label={t('chat.inputPlaceholder')}
                          className={`relative block max-h-[140px] min-h-9 w-full min-w-0 resize-none whitespace-pre-wrap break-words bg-transparent px-1.5 py-1 text-base leading-6 [overflow-wrap:anywhere] focus:outline-none sm:text-sm ${
                            textHasEmoji ? 'text-transparent caret-[var(--color-fg)]' : 'text-fg'
                          }`}
                        />
                      </div>
                      <button
                        ref={emojiBtnRef}
                        type="button"
                        onClick={() => setEmojiOpen((open) => !open)}
                        aria-label={t('chat.emoji')}
                        title={t('chat.emoji')}
                        aria-haspopup="dialog"
                        aria-expanded={emojiOpen}
                        aria-pressed={emojiOpen}
                        className={`grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
                          emojiOpen ? 'bg-accent/15 text-accent' : 'text-dim hover:bg-fg/[0.07] hover:text-fg'
                        }`}
                      >
                        <EmojiIcon size={17} />
                      </button>
                      {canSend || pendingVoice ? (
                        <button
                          key="send"
                          type="submit"
                          aria-label={t('chat.send')}
                          title={t('chat.send')}
                          className="grid h-10 w-10 shrink-0 animate-fade place-items-center rounded-full bg-accent text-on-accent shadow-[0_6px_18px_-8px_var(--color-accent)] ring-1 ring-black/10 transition-transform duration-100 hover:brightness-110 active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                        >
                          <SendIcon size={18} />
                        </button>
                      ) : (
                        <button
                          key="voice"
                          type="button"
                          onClick={toggleRecording}
                          aria-label={t('chat.recordVoice')}
                          title={t('chat.recordVoice')}
                          className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                        >
                          <MicIcon size={16} />
                        </button>
                      )}
                        </div>
                      )}
                    </div>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </div>

      {/* Message action menu: desktop right-click and mobile long-press. */}
      {menu && menuMsg && menuStyle && (
        <div
          className="fixed inset-0 z-[70]"
          onClick={closeMenu}
          onContextMenu={(e) => {
            e.preventDefault()
            closeMenu()
          }}
        >
          <div
            ref={menuRef}
            role="menu"
            aria-label={t('chat.messageMenu')}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return
              const items = Array.from(
                menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [],
              )
              if (items.length === 0) return
              e.preventDefault()
              const current = items.indexOf(document.activeElement as HTMLButtonElement)
              const next =
                e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? items.length - 1
                    : e.key === 'ArrowDown'
                      ? (current + 1 + items.length) % items.length
                      : (current - 1 + items.length) % items.length
              items[next]?.focus()
            }}
            style={menuStyle}
            className="fixed z-[80] max-h-[calc(100dvh-1rem)] overflow-y-auto overscroll-contain rounded-2xl border border-line bg-raised/95 p-1.5 text-sm shadow-[0_18px_50px_rgba(0,0,0,0.55)] backdrop-blur-xl"
          >
            <div className="mb-1 flex items-center justify-between gap-0.5 border-b border-line px-1 pb-1.5">
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  role="menuitem"
                  aria-label={t('chat.react') + ' ' + emoji}
                  onClick={() => reactTo(menu.msgId, emoji)}
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-base transition-transform duration-100 hover:scale-110 hover:bg-fg/[0.09] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                >
                  <AppleEmoji emoji={emoji} />
                </button>
              ))}
              <button
                type="button"
                aria-label={t('chat.moreReactions')}
                title={t('chat.moreReactions')}
                aria-expanded={menuExpanded}
                onClick={() => setMenuExpanded((open) => !open)}
                className={`grid h-7 w-7 shrink-0 place-items-center rounded-full transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                  menuExpanded ? 'bg-accent/15 text-accent' : 'text-dim hover:bg-fg/[0.09] hover:text-fg'
                }`}
              >
                {menuExpanded ? <ChevronUpIcon size={13} /> : <ChevronDownIcon size={13} />}
              </button>
            </div>

            {menuExpanded && (
              <div className="mb-1 border-b border-line px-1 pb-2">
                <EmojiPicker onPick={(emoji) => reactTo(menu.msgId, emoji)} />
              </div>
            )}

            {!menuExpanded && (() => {
              const msg = menuMsg
              const mine = msg.from === 'me'
              const itemClass =
                'flex w-full min-w-0 items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[13px] text-fg transition-colors hover:bg-fg/[0.08] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70'
              return (
                <>
                  <button type="button" role="menuitem" className={itemClass} onClick={() => startReply(msg)}>
                    {t('chat.reply')}
                  </button>
                  {menu.selectedText.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      className={itemClass}
                      onClick={() => void copySelection(menu.selectedText)}
                    >
                      {t('chat.copySelection')}
                    </button>
                  )}
                  {menu.selectedText.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      className={itemClass}
                      onClick={() => startReply(msg, menu.selectedText)}
                    >
                      {t('chat.quoteReply')}
                    </button>
                  )}
                  {(msg.text || msg.kind !== 'voice') && (
                    <button type="button" role="menuitem" className={itemClass} onClick={() => void copyMessage(msg)}>
                      {t('chat.copy')}
                    </button>
                  )}
                  {mine && msg.kind === 'text' && (
                    <button type="button" role="menuitem" className={itemClass} onClick={() => startEdit(msg)}>
                      {t('chat.edit')}
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className={itemClass}
                    onClick={() => togglePin(msg)}
                  >
                    {msg.pinned ? t('chat.unpin') : t('chat.pin')}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={itemClass}
                    onClick={() => enterSelectMode(msg.id)}
                  >
                    {t('chat.select')}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className={`${itemClass} text-red-300 hover:bg-red-500/10`}
                    onClick={() => deleteMessage(msg)}
                  >
                    {t('chat.delete')}
                  </button>
                </>
              )
            })()}
          </div>
        </div>
      )}

      {toast && (
        <ToastViewport thread={selectedId !== null}>
          <Toast
            key={toast.id}
            tone="success"
            duration={TOAST_MS}
            onDismiss={dismissToast}
            actionLabel={toast.undo ? t('chat.undo') : undefined}
            onAction={
              toast.undo
                ? () => {
                    const undo = toast.undo
                    setToast(null)
                    undo?.()
                  }
                : undefined
            }
          >
            {toast.text}
          </Toast>
        </ToastViewport>
      )}

      {wallpaperOpen && partner && (
        <ChatWallpaperModal
          value={wallpaper}
          onSelect={applyWallpaper}
          onClose={() => setWallpaperOpen(false)}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={confirmAction === 'clear' ? t('chat.confirmClearTitle') : t('chat.confirmDeleteTitle')}
          body={
            confirmAction === 'clear'
              ? t(confirmDeleteForBoth ? 'chat.confirmClearBody' : 'chat.confirmClearOnlyMeBody', {
                  n: messages.length,
                  name: partner?.name ?? '',
                })
              : t(confirmDeleteForBoth ? 'chat.confirmDeleteBody' : 'chat.confirmDeleteOnlyMeBody', {
                  name: partner?.name ?? '',
                })
          }
          confirmLabel={confirmAction === 'clear' ? t('chat.clearConfirm') : t('chat.deleteConfirm')}
          busy={confirmBusy}
          error={confirmError ? t(confirmError) : null}
          choiceLabel={t('chat.alsoDeleteFor', { name: partner?.name ?? '' })}
          choiceDescription={t(
            confirmDeleteForBoth ? 'chat.deleteForBothHint' : 'chat.deleteOnlyMeHint',
            { name: partner?.name ?? '' },
          )}
          choiceChecked={confirmDeleteForBoth}
          onChoiceChange={(checked) => {
            setConfirmError(null)
            setConfirmDeleteForBoth(checked)
          }}
          onCancel={() => {
            if (confirmBusy) return
            setConfirmAction(null)
            setConfirmDeleteForBoth(false)
            setConfirmError(null)
          }}
          onConfirm={() => {
            void runConfirm()
          }}
        />
      )}

      {partner && infoOpen && (
        <PartnerInfoModal
          partner={partner}
          messages={messages}
          voiceId={voiceId}
          voiceTime={voiceTime}
          voiceDur={voiceDur}
          onToggleVoice={toggleVoice}
          onSeekVoice={seekVoice}
          onClose={() => setInfoOpen(false)}
        />
      )}

      {canChat && partner && session.open && (
        <SharedStage
          partnerName={partner.name}
          partner={session.partner}
          connected={session.connected}
          available={session.available}
          onClose={session.closeStage}
          onPlayPause={session.playPause}
          onSeek={session.seekTo}
          onNext={session.nextTrack}
          onPrev={session.prevTrack}
          onSync={session.syncToPartner}
        />
      )}

      {lightbox && (
        <ImageLightbox
          src={lightbox.src}
          alt={lightbox.alt}
          onClose={() => setLightbox(null)}
        />
      )}
    </section>
  )
}
