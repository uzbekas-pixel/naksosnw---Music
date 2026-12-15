import { supabase } from '@/lib/supabase'
import { useAuth } from '@/store/auth'
import { useSettings } from '@/store/settings'

const TIMEOUT_MS = 8000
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

export interface FeedbackInput {
  message: string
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

function readLocal(): FeedbackMessage[] {
  try {
    const raw = localStorage.getItem(LOCAL_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as FeedbackMessage[]) : []
  } catch {
    return []
  }
}

function writeLocal(messages: FeedbackMessage[]): void {
  try {
    if (messages.length === 0) localStorage.removeItem(LOCAL_KEY)
    else localStorage.setItem(LOCAL_KEY, JSON.stringify(messages.slice(-200)))
  } catch {
    // Storage unavailable; the in-memory list still shows this session.
  }
}

function patchLocal(id: string, patch: Partial<FeedbackMessage>): void {
  const local = readLocal()
  let changed = false
  const next = local.map((message) => {
    if (message.id !== id) return message
    changed = true
    return { ...message, ...patch }
  })
  if (changed) writeLocal(next)
}

function localUnread(messages: FeedbackMessage[]): number {
  return messages.filter((message) => message.sender_role === 'developer' && !message.read_by_user).length
}

async function authHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (!supabase) return headers
  try {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (token) headers.Authorization = `Bearer ${token}`
  } catch {
    // Not signed in / session unavailable: the API falls back to the device id.
  }
  return headers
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
  const local = readLocal()
  const fallback = (): FeedbackThreadState => ({
    persisted: false,
    thread: null,
    messages: local,
    unreadCount: localUnread(local),
  })
  try {
    const headers = await authHeaders()
    const res = await request(`${ENDPOINT}?deviceId=${encodeURIComponent(readDeviceId())}`, {
      method: 'GET',
      headers,
    })
    if (!res.ok) return fallback()
    const data = (await res.json()) as Partial<FeedbackThreadState>
    if (!data.persisted) return fallback()
    const serverMessages = Array.isArray(data.messages) ? data.messages : []
    if (serverMessages.length > 0) writeLocal([])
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

    const headers = await authHeaders()
    const res = await request(ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message: text,
        deviceId: readDeviceId(),
        userName,
        usage,
        lang: useSettings.getState().language,
        page: window.location.pathname,
      }),
    })
    if (!res.ok) return false
    const data = (await res.json().catch(() => null)) as
      | { ok?: boolean; persisted?: boolean; message?: FeedbackMessage | null }
      | null
    if (!data?.ok) return false

    if (data.message) {
      if (data.persisted) writeLocal([])
      else {
        const local = readLocal().filter((message) => message.id !== data.message?.id)
        writeLocal([...local, data.message])
      }
    } else {
      const local = readLocal()
      writeLocal([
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

async function postAction(body: Record<string, unknown>): Promise<{
  ok: boolean
  persisted: boolean
  message: FeedbackMessage | null
}> {
  const headers = await authHeaders()
  const res = await request(ENDPOINT, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...body, deviceId: readDeviceId() }),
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
  if (id.startsWith('local-')) {
    patchLocal(id, { body: text, edited_at: stamp })
    return true
  }
  try {
    const result = await postAction({ action: 'edit', messageId: id, message: text })
    if (!result.ok) return false
    patchLocal(id, result.message ?? { body: text, edited_at: stamp })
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
  if (id.startsWith('local-')) {
    patchLocal(id, cleared)
    return true
  }
  try {
    const result = await postAction({ action: 'delete', messageId: id })
    if (!result.ok) return false
    patchLocal(id, result.message ?? cleared)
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
  if (id.startsWith('local-')) {
    const local = readLocal()
    const message = local.find((item) => item.id === id)
    patchLocal(id, { reactions: toggle(message?.reactions) })
    return true
  }
  try {
    const result = await postAction({ action: 'react', messageId: id, emoji })
    if (!result.ok) return false
    if (result.message) {
      patchLocal(id, { reactions: result.message.reactions ?? [] })
    } else {
      const local = readLocal()
      const message = local.find((item) => item.id === id)
      patchLocal(id, { reactions: toggle(message?.reactions) })
    }
    return true
  } catch {
    return false
  }
}

/** Mark developer replies in this thread as read by the user. */
export async function markFeedbackRead(): Promise<void> {
  const local = readLocal()
  if (local.some((message) => message.sender_role === 'developer' && !message.read_by_user)) {
    writeLocal(local.map((message) => (message.sender_role === 'developer' ? { ...message, read_by_user: true } : message)))
  }
  try {
    const headers = await authHeaders()
    await request(ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'read', deviceId: readDeviceId() }),
    })
  } catch {
    // Best effort: the local cache is already marked read.
  }
}
