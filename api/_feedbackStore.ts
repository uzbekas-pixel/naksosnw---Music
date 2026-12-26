/**
 * Server-only Supabase helpers for the two-way Developer Chat.
 *
 * Uses the service role key, which bypasses Row Level Security. It must stay on the server
 * (`SUPABASE_SERVICE_ROLE_KEY`, never a `VITE_` variable) because it can read every user's thread.
 * The client talks only to `/api/feedback`, and the API enforces ownership on each request:
 * a signed-in user is identified by their Supabase access token; a guest is identified by the
 * random device id stored on their device.
 */

import type { IncomingMessage } from 'node:http'

export interface FeedbackThreadRow {
  id: string
  user_id: string | null
  device_id: string | null
  display_name: string | null
  status?: string | null
  created_at: string
  updated_at?: string
  last_message_at?: string
}

export interface FeedbackMessageAttachmentRow {
  dataUrl: string
  name: string
  mime?: string
  size?: number
}

export interface FeedbackMessageRow {
  id: string
  thread_id: string
  sender_role: 'user' | 'developer'
  body: string
  attachment?: FeedbackMessageAttachmentRow | null
  telegram_message_id: number | null
  read_by_user: boolean
  edited_at: string | null
  deleted_at: string | null
  reactions: string[] | null
  created_at: string
}

export interface StoreConfig {
  url: string
  key: string
}

export interface TelegramConfig {
  token: string
  adminChatId: string
}

/** Names of the missing Supabase env vars, or `null` when storage is fully configured. */
export function storeEnvIssue(): string | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim()
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  const missing: string[] = []
  if (!url) missing.push('SUPABASE_URL (or VITE_SUPABASE_URL)')
  if (!key) missing.push('SUPABASE_SERVICE_ROLE_KEY')
  return missing.length ? missing.join(', ') : null
}

/** Names of the missing Telegram env vars, or `null` when the bot is configured. */
export function telegramEnvIssue(requireToken = true): string | null {
  const token = (process.env.TELEGRAM_BOT_TOKEN || process.env.FEEDBACK_TELEGRAM_BOT_TOKEN || '').trim()
  const adminChatId = (process.env.TELEGRAM_ADMIN_CHAT_ID || process.env.FEEDBACK_TELEGRAM_CHAT_ID || '').trim()
  const missing: string[] = []
  if (requireToken && !token) missing.push('TELEGRAM_BOT_TOKEN (or FEEDBACK_TELEGRAM_BOT_TOKEN)')
  if (!adminChatId) missing.push('TELEGRAM_ADMIN_CHAT_ID (or FEEDBACK_TELEGRAM_CHAT_ID)')
  return missing.length ? missing.join(', ') : null
}

let warnedStoreMissing = false

/** Supabase REST config, or `null` when the server secrets are not set. */
export function storeConfig(): StoreConfig | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/$/, '')
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim()
  if (!url || !key) {
    if (!warnedStoreMissing) {
      warnedStoreMissing = true
      console.error(`[feedback] Supabase env vars are missing (${storeEnvIssue()}); cloud feedback storage is disabled`)
    }
    return null
  }
  return { url, key }
}

/** Telegram bot credentials, kept on the server only. */
export function telegramConfig(): TelegramConfig {
  const token = (process.env.TELEGRAM_BOT_TOKEN || process.env.FEEDBACK_TELEGRAM_BOT_TOKEN || '').trim()
  const adminChatId = (process.env.TELEGRAM_ADMIN_CHAT_ID || process.env.FEEDBACK_TELEGRAM_CHAT_ID || '').trim()
  return { token, adminChatId }
}

function headerValue(
  headers: IncomingMessage['headers'] | Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const value = headers?.[name.toLowerCase()]
  if (Array.isArray(value)) return value[0]
  return typeof value === 'string' ? value : undefined
}

/** Max size of an access token accepted in the Authorization header; larger tokens go in the body. */
export const MAX_HEADER_TOKEN = 8192

/** Read a small Bearer token from the Authorization header, or `undefined` when absent or too large. */
export function headerAccessToken(
  headers: IncomingMessage['headers'] | Record<string, string | string[] | undefined>,
): string | undefined {
  const auth = headerValue(headers, 'authorization')
  if (!auth || auth.length > MAX_HEADER_TOKEN) return undefined
  if (!auth.toLowerCase().startsWith('bearer ')) return undefined
  const token = auth.slice(7).trim()
  return token || undefined
}

/** Read the caller's Supabase user id from their access token, or `null` for a guest. */
export async function resolveUserId(
  req: IncomingMessage,
  config: StoreConfig,
  tokenOverride?: string,
): Promise<string | null> {
  const token = tokenOverride ?? headerAccessToken(req.headers)
  if (!token) return null
  try {
    const res = await fetch(`${config.url}/auth/v1/user`, {
      headers: { apikey: config.key, Authorization: `Bearer ${token}` },
    })
    if (!res.ok) return null
    const data = (await res.json()) as { id?: string }
    return typeof data.id === 'string' ? data.id : null
  } catch {
    return null
  }
}

async function rest<T>(
  config: StoreConfig,
  path: string,
  options: { method?: string; body?: unknown; prefer?: string } = {},
): Promise<T> {
  const headers: Record<string, string> = {
    apikey: config.key,
    Authorization: `Bearer ${config.key}`,
    'Content-Type': 'application/json',
  }
  if (options.prefer) headers.Prefer = options.prefer
  const res = await fetch(`${config.url}/rest/v1/${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`Supabase ${res.status}: ${text.slice(0, 300)}`)
  if (!text) return undefined as T
  try {
    return JSON.parse(text) as T
  } catch {
    return undefined as T
  }
}

function identityFilter(identity: { userId?: string | null; deviceId?: string | null }): string | null {
  if (identity.userId) return `user_id=eq.${encodeURIComponent(identity.userId)}`
  if (identity.deviceId) return `device_id=eq.${encodeURIComponent(identity.deviceId)}`
  return null
}

/** True when `userId` owns a profile with `role = 'admin'` (server-side check with the service key). */
export async function isAdminUser(config: StoreConfig, userId: string): Promise<boolean> {
  try {
    const rows = await rest<{ id: string }[]>(
      config,
      `profiles?id=eq.${encodeURIComponent(userId)}&role=eq.admin&select=id&limit=1`,
    )
    return Boolean(rows?.[0]?.id)
  } catch {
    return false
  }
}

/** List every feedback thread, newest activity first (Admin Panel inbox). */
export async function listAllFeedbackThreads(config: StoreConfig): Promise<FeedbackThreadRow[]> {
  const rows = await rest<FeedbackThreadRow[]>(
    config,
    'feedback_threads?select=*&order=last_message_at.desc&limit=100',
  )
  return rows ?? []
}

/** Update a thread's open/closed status and return the fresh row. */
export async function setThreadStatus(
  config: StoreConfig,
  threadId: string,
  status: 'open' | 'closed',
): Promise<FeedbackThreadRow | null> {
  const rows = await rest<FeedbackThreadRow[]>(
    config,
    `feedback_threads?id=eq.${encodeURIComponent(threadId)}`,
    { method: 'PATCH', body: { status, updated_at: new Date().toISOString() }, prefer: 'return=representation' },
  )
  return rows?.[0] ?? null
}

/** Find the caller's existing thread, or `null` when they have not written yet. */
export async function getThreadForIdentity(
  config: StoreConfig,
  identity: { userId?: string | null; deviceId?: string | null },
): Promise<FeedbackThreadRow | null> {
  const filter = identityFilter(identity)
  if (!filter) return null
  const rows = await rest<FeedbackThreadRow[]>(config, `feedback_threads?${filter}&select=*&limit=1`)
  return rows?.[0] ?? null
}

/** Find or create the caller's single thread. A new thread is linked to the user or the device. */
export async function getOrCreateThread(
  config: StoreConfig,
  identity: { userId?: string | null; deviceId?: string | null; displayName?: string },
): Promise<FeedbackThreadRow | null> {
  const filter = identityFilter(identity)
  if (!filter) return null
  const existing = await getThreadForIdentity(config, identity)
  if (existing) {
    const name = identity.displayName?.trim()
    if (name && name !== existing.display_name) {
      try {
        const updated = await rest<FeedbackThreadRow[]>(
          config,
          `feedback_threads?id=eq.${encodeURIComponent(existing.id)}`,
          { method: 'PATCH', body: { display_name: name }, prefer: 'return=representation' },
        )
        if (updated?.[0]) return updated[0]
      } catch {
        // A name refresh is optional; the thread itself still works.
      }
    }
    return existing
  }
  try {
    const created = await rest<FeedbackThreadRow[]>(config, 'feedback_threads', {
      method: 'POST',
      body: {
        user_id: identity.userId ?? null,
        device_id: identity.userId ? null : (identity.deviceId ?? null),
        display_name: identity.displayName?.trim() || null,
      },
      prefer: 'return=representation',
    })
    if (created?.[0]) return created[0]
  } catch {
    // Concurrent first messages can race on the unique index; re-read below.
  }
  return getThreadForIdentity(config, identity)
}

/** Append one message and bump the thread's last-activity time. */
export async function appendFeedbackMessage(
  config: StoreConfig,
  input: {
    threadId: string
    senderRole: 'user' | 'developer'
    body: string
    readByUser: boolean
    telegramMessageId?: number
    attachment?: FeedbackMessageAttachmentRow | null
  },
): Promise<FeedbackMessageRow | null> {
  const rows = await rest<FeedbackMessageRow[]>(config, 'feedback_messages', {
    method: 'POST',
    body: {
      thread_id: input.threadId,
      sender_role: input.senderRole,
      body: input.body,
      read_by_user: input.readByUser,
      telegram_message_id: input.telegramMessageId ?? null,
      ...(input.attachment ? { attachment: input.attachment } : {}),
    },
    prefer: 'return=representation',
  })
  const saved = rows?.[0] ?? null
  const stamp = saved?.created_at ?? new Date().toISOString()
  try {
    await rest(config, `feedback_threads?id=eq.${encodeURIComponent(input.threadId)}`, {
      method: 'PATCH',
      body: { last_message_at: stamp, updated_at: stamp },
      prefer: 'return=minimal',
    })
  } catch (err) {
    console.warn('[feedback] could not bump thread timestamp:', err instanceof Error ? err.message : err)
  }
  return saved
}

/** Store the Telegram message id of a forwarded user message so a Reply maps back to the thread. */
export async function setTelegramMessageId(
  config: StoreConfig,
  messageId: string,
  telegramMessageId: number,
): Promise<FeedbackMessageRow | null> {
  const rows = await rest<FeedbackMessageRow[]>(
    config,
    `feedback_messages?id=eq.${encodeURIComponent(messageId)}`,
    { method: 'PATCH', body: { telegram_message_id: telegramMessageId }, prefer: 'return=representation' },
  )
  return rows?.[0] ?? null
}

/** Read one message by id, or `null` when it does not exist. */
export async function getFeedbackMessage(
  config: StoreConfig,
  messageId: string,
): Promise<FeedbackMessageRow | null> {
  const rows = await rest<FeedbackMessageRow[]>(
    config,
    `feedback_messages?id=eq.${encodeURIComponent(messageId)}&select=*&limit=1`,
  )
  return rows?.[0] ?? null
}

/** Patch one message (edit body, soft-delete, or replace reactions) and return the fresh row. */
export async function patchFeedbackMessage(
  config: StoreConfig,
  messageId: string,
  patch: Record<string, unknown>,
): Promise<FeedbackMessageRow | null> {
  const rows = await rest<FeedbackMessageRow[]>(
    config,
    `feedback_messages?id=eq.${encodeURIComponent(messageId)}`,
    { method: 'PATCH', body: patch, prefer: 'return=representation' },
  )
  return rows?.[0] ?? null
}

/** List a thread's messages in chronological order. */
export async function listFeedbackMessages(config: StoreConfig, threadId: string): Promise<FeedbackMessageRow[]> {
  const rows = await rest<FeedbackMessageRow[]>(
    config,
    `feedback_messages?thread_id=eq.${encodeURIComponent(threadId)}&select=*&order=created_at.asc&limit=200`,
  )
  return rows ?? []
}

/** Mark every developer reply in the thread as read by the user. */
export async function markFeedbackRead(config: StoreConfig, threadId: string): Promise<void> {
  await rest(
    config,
    `feedback_messages?thread_id=eq.${encodeURIComponent(threadId)}&sender_role=eq.developer&read_by_user=eq.false`,
    { method: 'PATCH', body: { read_by_user: true }, prefer: 'return=minimal' },
  )
}

/** Resolve a Telegram reply target back to the user thread that owns that forwarded message. */
export async function findThreadIdByTelegramMessage(
  config: StoreConfig,
  telegramMessageId: number,
): Promise<string | null> {
  const rows = await rest<{ thread_id: string }[]>(
    config,
    `feedback_messages?telegram_message_id=eq.${telegramMessageId}&sender_role=eq.user&select=thread_id&limit=1`,
  )
  return rows?.[0]?.thread_id ?? null
}

/** Read a header value; shared by the webhook route. */
export function readHeader(
  headers: IncomingMessage['headers'] | Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  return headerValue(headers, name)
}
