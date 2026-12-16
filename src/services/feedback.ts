import { supabase } from '@/lib/supabase'
import { useAuth } from '@/store/auth'
import { usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'

const TIMEOUT_MS = 12000
/** Same-origin endpoint; the Vite middleware / Vercel function talks to Supabase and Telegram. */
const ENDPOINT = '/api/feedback'
const DEVICE_KEY = 'naksosnw_feedback_device'
const LOCAL_KEY = 'naksosnw_feedback_local'

export type FeedbackRole = 'user' | 'developer'

export interface FeedbackMessage {
  id: string
  thread_id?: string
  sender_role: FeedbackRole
  body: string
  created_at: string
  read_by_user: boolean
  telegram_message_id?: number | null
  edited_at?: string | null
  deleted_at?: string | null
  reactions?: string[] | null
  /** True for an optimistic local copy shown when cloud storage is unavailable. */
  pending?: boolean
}

/** Quick reactions offered in the chat; the API accepts only these values. */
export const FEEDBACK_REACTIONS = ['👍', '❤️', '😂', '🎉', '🙏'] as const

export interface FeedbackThread {
  id: string
  user_id?: string | null
  device_id?: string | null
  display_name?: string | null
  created_at: string
  updated_at?: string
  last_message_at?: string
}

export interface FeedbackThreadState {
  persisted: boolean
  thread: FeedbackThread | null
  messages: FeedbackMessage[]
  unreadCount: number
}

/** Image attachments are capped below the serverless body limit (base64 adds ~33%). */
export const FEEDBACK_IMAGE_MAX_BYTES = 2.5 * 1024 * 1024
export const FEEDBACK_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

export interface FeedbackAttachment {
  dataUrl: string
  name: string
  mime: string
  size: number
}

export interface FeedbackContext {
  track: {
    title: string
    artist: string
    duration?: number
    currentTime?: number
  } | null
  view: {
    path: string
    nowPlaying: boolean
    lyrics: boolean
  }
  viewport: {
    width: number
    height: number
  }
}

export interface FeedbackInput {
  message: string
  /** True when the user opted in to sharing the compact track/screen snapshot. */
  includeContext?: boolean
  /** Optional pre-captured context; otherwise captured at send time when opted in. */
  context?: FeedbackContext
  attachment?: { dataUrl: string; name: string } | null
}

/** Compact snapshot of the active track, screen state and viewport, captured only when opted in. */
export function captureFeedbackContext(): FeedbackContext {
  const player = usePlayer.getState()
  const progress = useProgress.getState()
  const ui = useUi.getState()
  const current = player.current
  const duration = progress.durationReady ? progress.duration : (current?.duration ?? progress.duration)
  return {
    track: current
      ? {
          title: current.title.slice(0, 120),
          artist: current.artist.slice(0, 120),
          ...(duration > 0 ? { duration: Math.round(duration) } : {}),
          currentTime: Math.max(0, Math.round(progress.currentTime * 10) / 10),
        }
      : null,
    view: {
      path: window.location.pathname.slice(0, 300),
      nowPlaying: ui.nowPlayingOpen,
      lyrics: ui.lyricsOpen,
    },
    viewport: {
      width: Math.max(1, Math.round(window.innerWidth)),
      height: Math.max(1, Math.round(window.innerHeight)),
    },
  }
}

/** Stable random id for a guest (not signed in) thread; acts as that device's thread capability. */
function readDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_KEY)
    if (existing) return existing
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
    localStorage.setItem(DEVICE_KEY, id)
    return id
  } catch {
    // Private mode / disabled storage: a per-session id is still enough for this tab.
    return `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  }
}

/** Local cache key scoped to one identity: a signed-in user id or this device's guest id. */
function localKeyFor(userId: string | null): string {
  return userId ? `${LOCAL_KEY}:user:${userId}` : `${LOCAL_KEY}:guest:${readDeviceId()}`
}

function readLocal(userId: string | null): FeedbackMessage[] {
  const key = localKeyFor(userId)
  try {
    let raw = localStorage.getItem(key)
    // One-time migration: history saved before identity scoping belongs to the guest on this device.
    if (!raw && !userId) {
      const legacy = localStorage.getItem(LOCAL_KEY)
      if (legacy) {
        localStorage.setItem(key, legacy)
        localStorage.removeItem(LOCAL_KEY)
        raw = legacy
      }
    }
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as FeedbackMessage[]) : []
  } catch {
    return []
  }
}

function writeLocal(userId: string | null, messages: FeedbackMessage[]): void {
  const key = localKeyFor(userId)
  try {
    if (messages.length === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(messages.slice(-200)))
  } catch {
    // Storage unavailable; the in-memory list still shows this session.
  }
}

function patchLocal(userId: string | null, id: string, patch: Partial<FeedbackMessage>): void {
  const local = readLocal(userId)
  let changed = false
  const next = local.map((message) => {
    if (message.id !== id) return message
    changed = true
    return { ...message, ...patch }
  })
  if (changed) writeLocal(userId, next)
}

function localUnread(messages: FeedbackMessage[]): number {
  return messages.filter((message) => message.sender_role === 'developer' && !message.read_by_user).length
}

const JSON_HEADERS: Record<string, string> = { 'Content-Type': 'application/json' }

/**
 * Get auth data for API calls. The access token travels in the JSON body, not in the
 * Authorization header: large Supabase JWTs (over 16 KB) trigger HTTP 431 in Node/Vercel.
 */
async function authContext(): Promise<{ accessToken: string | null; userId: string | null }> {
  if (!supabase) return { accessToken: null, userId: useAuth.getState().userId ?? null }
  try {
    const { data } = await supabase.auth.getSession()
    const session = data.session
    return {
      accessToken: session?.access_token ?? null,
      userId: session?.user?.id ?? null,
    }
  } catch {
    // Session unavailable: if the store still knows the account, never fall back to the guest thread.
    return { accessToken: null, userId: useAuth.getState().userId ?? null }
  }
}

async function request(path: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    return await fetch(path, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Load the caller's conversation. Uses the server API (authenticated by the Supabase access token
 * or the guest device id). If the server or Supabase is unavailable, falls back to the messages
 * cached on this device so the chat still works in local-only mode.
 */
export async function fetchFeedbackThread(): Promise<FeedbackThreadState> {
  const { accessToken, userId } = await authContext()
  const local = readLocal(userId)
  const fallback = (): FeedbackThreadState => ({
    persisted: false,
    thread: null,
    messages: local,
    unreadCount: localUnread(local),
  })
  try {
    // POST `action: 'list'` keeps the token in the body so polling never hits header/URL limits.
    const res = await request(ENDPOINT, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        action: 'list',
        ...(accessToken ? { accessToken } : {}),
        ...(userId ? {} : { deviceId: readDeviceId() }),
      }),
    })
    if (!res.ok) return fallback()
    const data = (await res.json()) as Partial<FeedbackThreadState>
    if (!data.persisted) return fallback()
    const serverMessages = Array.isArray(data.messages) ? data.messages : []
    if (serverMessages.length > 0) writeLocal(userId, [])
    const messages = serverMessages.length > 0 ? serverMessages : local
    return {
      persisted: true,
      thread: data.thread ?? null,
      messages,
      unreadCount:
        serverMessages.length > 0
          ? typeof data.unreadCount === 'number'
            ? data.unreadCount
            : localUnread(serverMessages)
          : localUnread(messages),
    }
  } catch {
    return fallback()
  }
}

/**
 * Send one message to the developer. The server saves it to Supabase and forwards it to Telegram
 * (SardorAssistant), recording the Telegram message id. Resolves `true` on success. Without cloud
 * storage the message is still sent to Telegram and echoed locally.
 */
export async function sendFeedback(input: FeedbackInput): Promise<boolean> {
  const text = input.message.trim()
  if (!text) return false
  try {
    const userName = useAuth.getState().name?.trim() || 'Guest'

    // Usage time: how long the user has been around, measured from the first visit we ever recorded.
    let firstVisit = localStorage.getItem('naksosnw_first_visit')
    if (!firstVisit) {
      firstVisit = new Date().toISOString()
      localStorage.setItem('naksosnw_first_visit', firstVisit)
    }
    const daysUsed = Math.floor((Date.now() - new Date(firstVisit).getTime()) / (1000 * 60 * 60 * 24))
    const usage = daysUsed <= 0 ? 'Bugun qo‘shilgan' : `${daysUsed} kundan beri`

    const context = input.includeContext ? (input.context ?? captureFeedbackContext()) : undefined
    const { accessToken, userId } = await authContext()
    const res = await request(ENDPOINT, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        message: text,
        ...(accessToken ? { accessToken } : {}),
        ...(userId ? {} : { deviceId: readDeviceId() }),
        userName,
        usage,
        lang: useSettings.getState().language,
        page: window.location.pathname,
        ...(context ? { context } : {}),
        ...(input.attachment ? { attachment: input.attachment } : {}),
      }),
    })
    if (!res.ok) return false
    const data = (await res.json().catch(() => null)) as
      | { ok?: boolean; persisted?: boolean; message?: FeedbackMessage | null }
      | null
    if (!data?.ok) return false

    if (data.message) {
      if (data.persisted) writeLocal(userId, [])
      else {
        const local = readLocal(userId).filter((message) => message.id !== data.message?.id)
        writeLocal(userId, [...local, data.message])
      }
    } else {
      const local = readLocal(userId)
      writeLocal(userId, [
        ...local,
        {
          id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          sender_role: 'user',
          body: text,
          created_at: new Date().toISOString(),
          read_by_user: true,
          pending: true,
        },
      ])
    }
    return true
  } catch {
    return false
  }
}

async function postAction(
  body: Record<string, unknown>,
  accessToken: string | null,
  userId: string | null,
): Promise<{
  ok: boolean
  persisted: boolean
  message: FeedbackMessage | null
}> {
  const res = await request(ENDPOINT, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      ...body,
      ...(accessToken ? { accessToken } : {}),
      ...(userId ? {} : { deviceId: readDeviceId() }),
    }),
  })
  if (!res.ok) return { ok: false, persisted: false, message: null }
  const data = (await res.json().catch(() => null)) as
    | { ok?: boolean; persisted?: boolean; message?: FeedbackMessage | null }
    | null
  return {
    ok: Boolean(data?.ok),
    persisted: Boolean(data?.persisted),
    message: data?.message ?? null,
  }
}

/** Edit one of the user's own sent messages. */
export async function editFeedbackMessage(id: string, message: string): Promise<boolean> {
  const text = message.trim()
  if (!id || !text) return false
  const stamp = new Date().toISOString()
  const { accessToken, userId } = await authContext()
  if (id.startsWith('local-')) {
    patchLocal(userId, id, { body: text, edited_at: stamp })
    return true
  }
  try {
    const result = await postAction({ action: 'edit', messageId: id, message: text }, accessToken, userId)
    if (!result.ok) return false
    patchLocal(userId, id, result.message ?? { body: text, edited_at: stamp })
    return true
  } catch {
    return false
  }
}

/** Soft-delete one of the user's own sent messages. */
export async function deleteFeedbackMessage(id: string): Promise<boolean> {
  if (!id) return false
  const stamp = new Date().toISOString()
  const cleared = { body: '', deleted_at: stamp, reactions: [] }
  const { accessToken, userId } = await authContext()
  if (id.startsWith('local-')) {
    patchLocal(userId, id, cleared)
    return true
  }
  try {
    const result = await postAction({ action: 'delete', messageId: id }, accessToken, userId)
    if (!result.ok) return false
    patchLocal(userId, id, result.message ?? cleared)
    return true
  } catch {
    return false
  }
}

/** Toggle one quick emoji reaction on a message. */
export async function toggleFeedbackReaction(id: string, emoji: string): Promise<boolean> {
  if (!id || !emoji) return false
  const toggle = (current: string[] | null | undefined): string[] => {
    const list = Array.isArray(current) ? current : []
    return list.includes(emoji) ? list.filter((item) => item !== emoji) : [...list, emoji]
  }
  const { accessToken, userId } = await authContext()
  if (id.startsWith('local-')) {
    const local = readLocal(userId)
    const message = local.find((item) => item.id === id)
    patchLocal(userId, id, { reactions: toggle(message?.reactions) })
    return true
  }
  try {
    const result = await postAction({ action: 'react', messageId: id, emoji }, accessToken, userId)
    if (!result.ok) return false
    if (result.message) {
      patchLocal(userId, id, { reactions: result.message.reactions ?? [] })
    } else {
      const local = readLocal(userId)
      const message = local.find((item) => item.id === id)
      patchLocal(userId, id, { reactions: toggle(message?.reactions) })
    }
    return true
  } catch {
    return false
  }
}

/** Mark developer replies in this thread as read by the user. */
export async function markFeedbackRead(): Promise<void> {
  const { accessToken, userId } = await authContext()
  const local = readLocal(userId)
  if (local.some((message) => message.sender_role === 'developer' && !message.read_by_user)) {
    writeLocal(
      userId,
      local.map((message) => (message.sender_role === 'developer' ? { ...message, read_by_user: true } : message)),
    )
  }
  try {
    await request(ENDPOINT, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        action: 'read',
        ...(accessToken ? { accessToken } : {}),
        ...(userId ? {} : { deviceId: readDeviceId() }),
      }),
    })
  } catch {
    // Best effort: the local cache is already marked read.
  }
}
