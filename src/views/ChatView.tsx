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
} from '@/components/icons-extra'
import { AppleEmoji } from '@/components/chat/AppleEmoji'
import { EmojiPicker } from '@/components/chat/EmojiPicker'
import { QUICK_REACTIONS } from '@/components/chat/emojiData'
import { MessageText, PreviewText } from '@/components/chat/MessageText'
import { PartnerInfoModal } from '@/components/chat/PartnerInfoModal'
import { VoiceWaveform } from '@/components/chat/VoiceWaveform'
import { Artwork } from '@/components/player/Artwork'
import { ActiveBadgeMark, PremiumBadge } from '@/components/premium/PremiumBadge'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { blobToDataUrl, resizeCoverImage } from '@/services/audioMeta'
import { analyzeVoicePeaks, WAVE_BAR_COUNT } from '@/services/voiceWaveform'
import { searchPublicProfiles } from '@/services/profiles'
import {
  CHAT_PRESENCE_TTL_MS,
  deleteChatMessages,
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
import { useActiveBadge, usePremium } from '@/store/premium'
import { useUi } from '@/store/ui'

const EMPTY_MESSAGES: ChatMessage[] = []
const MENU_WIDTH = 240
const LONG_PRESS_MS = 480
const LONG_PRESS_MOVE_PX = 10
const DOUBLE_TAP_MS = 320
const GROUP_WINDOW_MS = 5 * 60 * 1000
const TOAST_MS = 4000
const SPEEDS: readonly number[] = [1, 1.5, 2]
const RECORDING_BARS: readonly number[] = [
  0.3, 0.55, 0.8, 0.45, 0.65, 0.95, 0.5, 0.35, 0.7, 0.85, 0.4, 0.6,
  0.9, 0.5, 0.35, 0.75, 0.6, 0.95, 0.45, 0.7, 0.55, 0.85, 0.4, 0.65,
]
const DAY_MS = 24 * 60 * 60 * 1000

function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `m-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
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

/** Dark pill toast with a countdown bar and optional Undo action. */
function ToastPill({
  text,
  undoLabel,
  onUndo,
  onDismiss,
  ms,
}: {
  text: string
  undoLabel?: string
  onUndo?: () => void
  onDismiss: () => void
  ms: number
}) {
  const barRef = useRef<HTMLSpanElement>(null)
  const dismissRef = useRef(onDismiss)

  useEffect(() => {
    dismissRef.current = onDismiss
  }, [onDismiss])

  useEffect(() => {
    const el = barRef.current
    let raf = 0
    const start = performance.now()
    const tick = (now: number) => {
      const progress = Math.min(1, Math.max(0, (now - start) / ms))
      if (el) el.style.transform = `scaleX(${1 - progress})`
      if (progress < 1) raf = requestAnimationFrame(tick)
      else dismissRef.current()
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [ms])

  return (
    <div
      role="status"
      className="animate-fade pointer-events-auto relative min-w-0 max-w-full overflow-hidden rounded-full border border-line bg-raised/95 text-sm text-fg shadow-2xl backdrop-blur-xl"
    >
      <div className="flex min-w-0 items-center gap-3 px-4 py-2.5">
        <span className="min-w-0 truncate">{text}</span>
        {onUndo && undoLabel && (
          <button
            type="button"
            onClick={onUndo}
            className="shrink-0 rounded-full px-2 py-0.5 text-sm font-medium text-accent transition-colors hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
          >
            {undoLabel}
          </button>
        )}
      </div>
      <span
        ref={barRef}
        aria-hidden="true"
        className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-accent/70"
        style={{ transform: 'scaleX(1)' }}
      />
    </div>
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
  const ownBadge = useActiveBadge()
  const currentTrack = usePlayer((s) => s.current)
  const playerStatus = usePlayer((s) => s.status)
  const threads = useChat((s) => s.threads)
  const presenceMap = useChat((s) => s.presence)
  const readAtMap = useChat((s) => s.readAt)

  const userId = useAuth((s) => s.userId)
  const [selectedId, setSelectedId] = useState<string | null>(null)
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
  const messages: ChatMessage[] = selectedId ? (threads[selectedId] ?? EMPTY_MESSAGES) : EMPTY_MESSAGES
  const canChat = selfPremium && partner !== null

  const [text, setText] = useState('')
  const [pendingImage, setPendingImage] = useState<string | null>(null)
  const [error, setError] = useState<TKey | null>(null)
  const [recording, setRecording] = useState(false)
  const [recElapsed, setRecElapsed] = useState(0)
  const [emojiOpen, setEmojiOpen] = useState(false)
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

  // Refs.
  const toastSeqRef = useRef(0)
  const draftsRef = useRef<Record<string, string>>({})
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const voiceIdRef = useRef<string | null>(null)
  const voiceRateRef = useRef(1)
  const voicePositionsRef = useRef<Record<string, number>>({})
  const pendingSeekRef = useRef<{ id: string; ratio: number } | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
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

  const toggleVoice = (msg: ChatMessage) => {
    if (!msg.voice) return
    const activeAudio = audioRef.current
    if (voiceIdRef.current === msg.id && activeAudio) {
      if (activeAudio.paused) {
        usePlayer.getState().pause()
        void activeAudio.play().catch(() => undefined)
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
        void audio.play().catch(() => undefined)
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

  // Close the message action menu on Escape or resize.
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
    if (!selectedId) return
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
  }, [selectedId])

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
          useChat.getState().replaceServerMessages(selectedId, rows)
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

  // Tell the shell when a direct thread is open so the mobile bottom nav slides away.
  useEffect(() => {
    useUi.getState().setChatThreadOpen(selectedId !== null)
  }, [selectedId])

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
    },
    [cleanupRecorder, stopVoice],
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
    const next = Math.min(140, Math.max(40, el.scrollHeight))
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

  // When the main music player starts, stop any voice note so only one source is audible.
  useEffect(() => {
    if (playerStatus === 'playing' && audioRef.current) stopVoice()
  }, [playerStatus, stopVoice])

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
    if (selectedId) saveDraft(selectedId)
    stopVoice()
    setError(null)
    setInfoOpen(false)
    resetComposer()
    setPendingImage(null)
    setSelectedIds(new Set())
    closeSearch()
    setNearBottom(true)
    stickToBottomRef.current = true
    // Find the first unread incoming message for the divider, then mark the thread read.
    const state = useChat.getState()
    const list = state.threads[id] ?? []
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
    if (selectedId) saveDraft(selectedId)
    stopVoice()
    setError(null)
    setInfoOpen(false)
    resetComposer()
    setSelectedIds(new Set())
    closeSearch()
    setUnreadDividerId(null)
    setNearBottom(true)
    setSelectedPartner(null)
    setSelectedId(null)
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
        if (!blob.size) {
          setError('chat.recordFailed')
          return
        }
        const id = newId()
        const target = partnerIdRef.current
        void blobToDataUrl(blob)
          .then(async (dataUrl) => {
            if (!target) return
            const peaks = await analyzeVoicePeaks(blob, WAVE_BAR_COUNT)
            deliverMessage(target, {
              id,
              from: 'me',
              kind: 'voice',
              voice: { dataUrl, duration, ...(peaks ? { peaks } : {}) },
              createdAt: Date.now(),
            })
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

  const onPickImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !file.type.startsWith('image/')) return
    setError(null)
    const resized = await resizeCoverImage(file, 900)
    const dataUrl = resized ? await blobToDataUrl(resized) : null
    if (dataUrl) setPendingImage(dataUrl)
    else setError('chat.sendFailed')
  }

  const sendCurrent = () => {
    if (!canChat || !selectedId) return
    const trimmed = text.trim()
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

  const shareTrack = () => {
    if (!canChat || !currentTrack) return
    stopVoice()
    push({ kind: 'track', track: { ...currentTrack } })
    stickToBottomRef.current = true
  }

  const playSharedTrack = (msg: ChatMessage) => {
    if (!msg.track) return
    stopVoice()
    usePlayer.getState().playQueue([msg.track], 0, { type: 'library' })
  }

  const previewOf = (msg: ChatMessage): string => {
    if (msg.kind === 'track') return `${t('chat.replyPreview.track')}: ${msg.track?.title ?? ''}`
    if (msg.kind === 'image') return msg.text || t('chat.replyPreview.image')
    if (msg.kind === 'voice') return t('chat.replyPreview.voice')
    return msg.text ?? ''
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
    const restoreLocal = () => useChat.getState().insertMessageAt(partnerId, msg, index < 0 ? 0 : index)
    const remote = onServer ? deleteChatMessages([msg.id]) : Promise.resolve()
    void remote.catch((err) => {
      console.warn('[chat] delete failed', err)
      restoreLocal()
      setError('chat.deleteFailed')
      showToast(t('chat.deleteFailed'))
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

  const exitSelection = () => setSelectedIds(new Set())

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
    const restoreLocal = () => {
      for (const item of snapshot) useChat.getState().insertMessageAt(partnerId, item.message, item.index)
    }
    const remote = serverIds.length > 0 ? deleteChatMessages(serverIds) : Promise.resolve()
    void remote.catch((err) => {
      console.warn('[chat] bulk delete failed', err)
      restoreLocal()
      setError('chat.deleteFailed')
      showToast(t('chat.deleteFailed'))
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

  const renderMessage = (
    msg: ChatMessage,
    options: { grouped: boolean; showMeta: boolean; highlight: string; spacingClass: string },
  ) => {
    const { showMeta, highlight, spacingClass } = options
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
      body = (
        <button
          type="button"
          onClick={() => playSharedTrack(msg)}
          aria-label={`${t('chat.playTrack')}: ${msg.track.title}`}
          className={`group flex min-w-0 max-w-full items-center gap-3 rounded-2xl border p-2.5 text-left transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
            mine
              ? 'border-accent/30 bg-accent/[0.14] hover:bg-accent/20'
              : 'border-line/80 bg-raised hover:bg-raised-2'
          } ${flashing ? 'ring-2 ring-accent/60' : ''}`}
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
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition-transform duration-150 group-hover:scale-105 group-active:scale-95 motion-reduce:transition-none">
            <PlayIcon size={15} />
          </span>
        </button>
      )
    } else if (msg.kind === 'image' && msg.image) {
      body = (
        <div
          className={`min-w-0 overflow-hidden rounded-2xl border p-1.5 ${
            mine ? 'border-accent/30 bg-accent/[0.14]' : 'border-line/80 bg-raised'
          } ${flashing ? 'ring-2 ring-accent/60' : ''}`}
          style={{ width: 'min(16rem, 80vw)' }}
        >
          <img
            src={msg.image}
            alt={t('chat.imageMessage')}
            loading="lazy"
            decoding="async"
            className="aspect-[4/3] w-full rounded-xl object-cover"
          />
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
                    className="tnum inline-flex h-5 items-center rounded-full border border-line bg-fg/[0.05] px-1.5 text-[10px] font-medium text-fg transition-colors hover:bg-fg/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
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
        {showMeta && (
          <div className="flex min-w-0 max-w-full items-center gap-1.5 px-0.5">
            {selectMode && (
              <span
                aria-hidden="true"
                className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border transition-colors motion-reduce:transition-none ${
                  selected ? 'border-accent bg-accent text-on-accent' : 'border-line-strong text-transparent'
                }`}
              >
                <CheckIcon size={10} />
              </span>
            )}
            <span className="min-w-0 truncate text-[11px] font-medium text-dim">
              {mine ? t('chat.you') : partner?.name}
            </span>
            {mine
              ? ownBadge && <ActiveBadgeMark badge={ownBadge} />
              : partner?.premium && partner.badge && <PremiumBadge id={partner.badge} />}
            {msg.pinned && <PinGlyph size={11} className="shrink-0 text-accent/80" />}
          </div>
        )}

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

  const threadShellStyle = selectedId
    ? ({
        '--chat-vv-h': `${viewport.height}px`,
        '--chat-vv-top': `${viewport.top}px`,
      } as CSSProperties)
    : undefined

  return (
    <section
      className={`relative min-w-0 overflow-x-hidden ${
        selectedId
          ? 'chat-thread-shell md:static md:z-auto md:mx-auto md:block md:h-auto md:max-h-none md:max-w-4xl md:overflow-visible md:bg-transparent md:pb-10 md:pt-4'
          : 'mx-auto max-w-4xl pb-10 pt-2 md:pt-4'
      }`}
      style={threadShellStyle}
      data-kb-open={selectedId && viewport.keyboard ? 'true' : undefined}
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
          selectedId
            ? 'flex min-h-0 min-w-0 flex-1 flex-col gap-0 md:grid md:h-[min(72dvh,660px)] md:min-h-[380px] md:grid-cols-[220px_minmax(0,1fr)] md:gap-4'
            : 'grid min-h-0 min-w-0 gap-4 md:h-[min(72dvh,660px)] md:min-h-[380px] md:grid-cols-[220px_minmax(0,1fr)]'
        }
      >
        {/* Partner list. Bounded height so many people scroll inside the card, never push the page down. */}
        <aside
          className={`h-[min(72dvh,660px)] min-h-[380px] min-w-0 flex-col md:h-full ${
            selectedId ? 'hidden md:flex' : 'flex'
          }`}
        >
          <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-line/70 bg-raised/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_18px_50px_-34px_rgba(0,0,0,0.9)] backdrop-blur-xl">
            <div className="flex shrink-0 items-center gap-2.5 border-b border-line/60 px-4 py-3.5">
              <span
                aria-hidden="true"
                className="grid h-7 w-7 shrink-0 place-items-center rounded-xl border border-accent/20 bg-accent/10 text-accent"
              >
                <ChatIcon size={14} />
              </span>
              <span className="min-w-0 flex-1 truncate text-xs font-semibold uppercase tracking-[0.16em] text-dim">
                {t('chat.partners')}
              </span>
              {filteredPartners.length > 0 && (
                <span className="tnum shrink-0 rounded-full border border-line/70 bg-fg/[0.03] px-2 py-0.5 font-mono text-[10px] text-dim">
                  {filteredPartners.length}
                </span>
              )}
            </div>
            <div className="shrink-0 border-b border-line/60 p-3">
              <div className="relative min-w-0">
                <SearchIcon
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim"
                />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setPeopleLoading(true)
                  }}
                  placeholder={t('chat.searchPlaceholder')}
                  aria-label={t('chat.searchPlaceholder')}
                  maxLength={80}
                  className="h-10 w-full min-w-0 rounded-xl border border-line/70 bg-base/60 pl-9 pr-3 text-base text-fg placeholder:text-dim transition-[border-color,box-shadow] focus:border-accent/50 focus:ring-2 focus:ring-accent/20 focus:outline-none sm:text-xs"
                />
              </div>
            </div>
            <div className="min-h-0 flex-1 divide-y divide-line/50 overflow-x-hidden overflow-y-auto overscroll-contain">
              {filteredPartners.length === 0 && (
                <div className="flex flex-col items-center gap-2 px-5 py-8 text-center">
                  <span
                    aria-hidden="true"
                    className="grid h-10 w-10 place-items-center rounded-2xl border border-line/70 bg-fg/[0.03] text-dim"
                  >
                    {trimmedQuery ? <SearchIcon size={17} /> : <ChatIcon size={17} />}
                  </span>
                  <p className="max-w-[15rem] text-balance text-xs leading-relaxed text-dim">
                    {peopleLoading
                      ? t('common.loading')
                      : trimmedQuery
                        ? t('chat.searchEmpty')
                        : t('chat.emptyPeople')}
                  </p>
                </div>
              )}
              {filteredPartners.map((item) => {
                const active = item.id === selectedId
                const itemPresence = presenceMap?.[item.id]
                const itemOnline =
                  Boolean(itemPresence?.online) &&
                  nowTick - (itemPresence?.lastSeenAt ?? 0) < CHAT_PRESENCE_TTL_MS
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openPartner(item)}
                    className={`group relative flex w-full min-w-0 items-center gap-3 px-3.5 py-3.5 text-left transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/80 ${
                      active ? 'bg-accent/[0.09]' : 'hover:bg-fg/[0.04]'
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-2 left-0 w-0.5 rounded-r-full bg-accent"
                      />
                    )}
                    <ProfileAvatar
                      name={item.name}
                      avatarUrl={item.avatarUrl}
                      className="h-10 w-10 shrink-0 rounded-full text-sm ring-1 ring-line"
                      iconSize={16}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="min-w-0 truncate text-sm font-medium text-fg">{item.name}</span>
                        {item.premium && item.badge && <PremiumBadge id={item.badge} />}
                      </span>
                      {item.handle && (
                        <span className="mt-1 flex min-w-0 items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              itemOnline ? 'bg-emerald-400' : 'bg-dim/40'
                            }`}
                          />
                          <span className="truncate font-mono text-[11px] text-dim">@{item.handle}</span>
                        </span>
                      )}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>
        </aside>

        {/* Conversation panel. Full-bleed full-screen on phones once a chat opens; a card on desktop. */}
        <div
          className={`min-h-0 min-w-0 flex-col overflow-hidden md:rounded-2xl md:border md:border-line/70 md:bg-raised/55 md:shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_18px_50px_-34px_rgba(0,0,0,0.9)] md:backdrop-blur-xl ${
            selectedId
              ? 'flex flex-1 bg-canvas md:h-full'
              : 'hidden h-[min(72dvh,660px)] min-h-[380px] bg-raised/55 md:flex md:h-full'
          }`}
        >
          {!partner ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 px-6 py-10 text-center">
              <span
                aria-hidden="true"
                className="grid h-12 w-12 place-items-center rounded-2xl border border-line/70 bg-fg/[0.03] text-dim"
              >
                <ChatIcon size={20} />
              </span>
              <p className="max-w-xs text-balance text-sm leading-relaxed text-dim">{t('chat.pickPartner')}</p>
            </div>
          ) : (
            <>
              {/* Thread header: back on phones, partner identity with online / last seen status. */}
              <div className="flex min-w-0 shrink-0 items-center gap-2.5 border-b border-line bg-canvas/95 px-3 py-2.5 backdrop-blur-xl sm:px-4 md:bg-transparent md:py-3 md:backdrop-blur-none">
                <button
                  type="button"
                  onClick={closeThread}
                  aria-label={t('chat.back')}
                  title={t('chat.back')}
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:hidden"
                >
                  <BackIcon size={18} />
                </button>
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
                      {partner.premium && partner.badge && <PremiumBadge id={partner.badge} />}
                    </div>
                    <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11px] text-dim">
                      <span
                        aria-hidden="true"
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          presence.online ? 'bg-emerald-400' : 'bg-dim/50'
                        }`}
                      />
                      <span className="min-w-0 truncate">{presence.label}</span>
                    </div>
                  </div>
                </button>
                {canChat && !selectMode && (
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
                    <button
                      type="button"
                      onClick={shareTrack}
                      disabled={!currentTrack}
                      aria-label={t('chat.shareTrack')}
                      title={currentTrack ? t('chat.shareTrack') : t('chat.shareTrackHint')}
                      className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                    >
                      <NoteIcon size={17} />
                    </button>
                  </>
                )}
              </div>

              {/* In-chat search bar with match count and previous / next controls. */}
              {searchOpen && canChat && !selectMode && (
                <div className="flex min-w-0 shrink-0 items-center gap-1.5 border-b border-line bg-base/30 px-3 py-2 sm:px-4">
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
              )}

              {/* Selection bar: count, cancel and bulk delete with undo. */}
              {selectMode && (
                <div className="flex min-w-0 shrink-0 items-center gap-2 border-b border-line bg-accent/[0.06] px-3 py-2 sm:px-4">
                  <button
                    type="button"
                    onClick={exitSelection}
                    aria-label={t('chat.cancelSelection')}
                    title={t('chat.cancelSelection')}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                  >
                    <CloseIcon size={14} />
                  </button>
                  <span className="tnum min-w-0 flex-1 truncate text-xs font-medium text-fg">
                    {t('chat.selectedCount', { n: selectedIds.size })}
                  </span>
                  <button
                    type="button"
                    onClick={deleteSelected}
                    disabled={selectedIds.size === 0}
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-red-400/25 bg-red-500/10 px-3 text-[11px] font-medium text-red-200 transition-colors hover:bg-red-500/20 disabled:opacity-40 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                  >
                    <TrashIcon size={13} />
                    {t('chat.deleteSelected')}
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
                    <div className="flex h-full items-center justify-center px-4 text-center">
                      <p className="text-sm text-dim">{t('chat.emptyThread')}</p>
                    </div>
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
                    const showMeta = !grouped || selectMode
                    const dividerBefore = newDay || unreadDividerId === msg.id
                    const spacingClass =
                      index === 0 || dividerBefore ? '' : grouped ? 'mt-1.5' : 'mt-3'
                    const highlight =
                      searchOpen && searchQuery.trim().length > 0 && matchIds.has(msg.id)
                        ? searchQuery.trim()
                        : ''
                    return (
                      <Fragment key={msg.id}>
                        {newDay && <DateDivider label={dateLabel(day, todayStart, t)} />}
                        {unreadDividerId === msg.id && <UnreadDivider label={t('chat.unreadDivider')} />}
                        {renderMessage(msg, { grouped, showMeta, highlight, spacingClass })}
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
                    className="absolute bottom-3 right-3 z-10 inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-full border border-line bg-raised/95 px-2.5 text-fg shadow-xl backdrop-blur-xl transition-transform duration-150 active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                  >
                    <ChevronDownIcon size={15} />
                    {unreadTail > 0 && (
                      <span className="tnum whitespace-nowrap pr-0.5 text-[11px] font-medium text-accent">
                        {t('chat.unreadCount', { n: unreadTail })}
                      </span>
                    )}
                  </button>
                )}
              </div>

              {/* Composer: available while the signed-in user has active Premium. */}
              {canChat && (
                <form
                  onSubmit={submit}
                  className="chat-composer shrink-0 border-t border-line/80 bg-raised/40 p-3 backdrop-blur-xl sm:p-4 md:bg-transparent md:backdrop-blur-none"
                >
                  {replyTo && replyTarget && (
                    <div className="mb-2 flex min-w-0 items-center gap-2 rounded-xl border border-line bg-base/40 px-2.5 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[10px] font-medium uppercase tracking-[0.12em] text-accent/90">
                          {t('chat.replyTo')}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-dim">
                          <PreviewText text={previewOf(replyTarget)} />
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setReplyTo(null)}
                        aria-label={t('chat.cancel')}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-dim hover:bg-fg/[0.07] hover:text-fg"
                      >
                        <CloseIcon size={13} />
                      </button>
                    </div>
                  )}
                  {editingId && (
                    <div className="mb-2 flex min-w-0 items-center gap-2 rounded-xl border border-accent/25 bg-accent/[0.06] px-2.5 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="block text-[10px] font-medium uppercase tracking-[0.12em] text-accent/90">
                          {t('chat.editing')}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-dim">
                          <PreviewText text={editingTarget?.text ?? ''} />
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={cancelEdit}
                        aria-label={t('chat.cancel')}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-dim hover:bg-fg/[0.07] hover:text-fg"
                      >
                        <CloseIcon size={13} />
                      </button>
                    </div>
                  )}
                  {pendingImage && (
                    <div className="mb-3 flex min-w-0 items-start gap-3 rounded-2xl border border-line bg-base/40 p-2.5">
                      <img
                        src={pendingImage}
                        alt={t('chat.imageMessage')}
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
                    <div className="flex min-w-0 items-end gap-1 rounded-2xl border border-line bg-raised/80 p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors focus-within:border-accent/60 focus-within:ring-2 focus-within:ring-accent/25">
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
                            className="pointer-events-none absolute inset-x-1.5 top-2 flex h-6 min-w-0 items-center text-base leading-6 text-dim sm:text-sm"
                          >
                            <span className="min-w-0 truncate">{t('chat.inputPlaceholder')}</span>
                          </span>
                        )}
                        <textarea
                          ref={textInputRef}
                          value={text}
                          onChange={(e) => setText(e.target.value)}
                          onKeyDown={onInputKeyDown}
                          maxLength={1000}
                          rows={1}
                          aria-label={t('chat.inputPlaceholder')}
                          className="block max-h-[140px] min-h-10 w-full min-w-0 resize-none whitespace-pre-wrap break-words bg-transparent px-1.5 py-2 text-base leading-6 text-fg [overflow-wrap:anywhere] focus:outline-none sm:text-sm"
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
                      {canSend ? (
                        <button
                          key="send"
                          type="submit"
                          aria-label={t('chat.send')}
                          title={t('chat.send')}
                          className="grid h-10 w-10 shrink-0 animate-fade place-items-center rounded-full bg-accent text-on-accent transition-transform duration-100 hover:brightness-110 active:scale-95 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                        >
                          <SendIcon size={16} />
                        </button>
                      ) : (
                        <button
                          key="voice"
                          type="button"
                          onClick={toggleRecording}
                          aria-label={recording ? t('chat.stopRecording') : t('chat.recordVoice')}
                          title={recording ? t('chat.stopRecording') : t('chat.recordVoice')}
                          aria-pressed={recording}
                          className={`grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
                            recording
                              ? 'bg-red-500/15 text-red-200'
                              : 'text-dim hover:bg-fg/[0.07] hover:text-fg'
                          }`}
                        >
                          {recording ? <CloseIcon size={15} /> : <MicIcon size={16} />}
                        </button>
                      )}
                    </div>
                  </div>
                  {recording && (
                    <div
                      role="status"
                      className="mt-2 flex min-w-0 items-center gap-2 rounded-xl border border-red-400/20 bg-red-500/[0.06] px-2.5 py-2"
                    >
                      <span aria-hidden="true" className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-red-400" />
                      <span className="shrink-0 text-[11px] text-red-200">{t('chat.recording')}</span>
                      <span aria-hidden="true" className="flex h-5 min-w-0 flex-1 items-center gap-[2px]">
                        {RECORDING_BARS.map((height, i) => (
                          <span
                            key={i}
                            className="min-w-0 flex-1 basis-0 animate-eq-soft rounded-full bg-red-300/70"
                            style={{ height: `${Math.round(height * 100)}%`, animationDelay: `${i * 40}ms` }}
                          />
                        ))}
                      </span>
                      <span className="tnum shrink-0 text-[11px] text-red-200">{formatTime(recElapsed)}</span>
                    </div>
                  )}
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

            {(() => {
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

      {/* Dark pill toast with countdown bar and optional Undo. */}
      {toast && (
        <div
          className={`pointer-events-none fixed inset-x-0 z-[75] flex justify-center px-4 md:bottom-24 ${
            selectedId
              ? 'bottom-[calc(env(safe-area-inset-bottom)+5.5rem)]'
              : 'bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom)+5.5rem)]'
          }`}
        >
          <ToastPill
            key={toast.id}
            text={toast.text}
            undoLabel={toast.undo ? t('chat.undo') : undefined}
            onUndo={
              toast.undo
                ? () => {
                    const undo = toast.undo
                    setToast(null)
                    undo?.()
                  }
                : undefined
            }
            onDismiss={dismissToast}
            ms={TOAST_MS}
          />
        </div>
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
    </section>
  )
}
