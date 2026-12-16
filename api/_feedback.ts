/**
 * Shared core for the feedback endpoints (`GET` / `POST /api/feedback`).
 *
 * Two transports consume it: the Vercel function `api/feedback.ts` in production and the Vite
 * middleware `server/feedbackApi.ts` on `npm run dev` / `npm run preview` — so a message follows
 * the same validation, storage and delivery path on every host. The file is prefixed with `_` so
 * Vercel does not expose it as a route of its own (same convention as `api/music/_providers.ts`).
 *
 * Flow:
 *   POST { message, deviceId?, userName?, usage?, lang?, page? }
 *     → saves the user message in Supabase (when configured)
 *     → forwards it to Telegram (SardorAssistant) and stores the returned message_id
 *   POST { action: 'read', deviceId? }
 *     → marks developer replies as read by the user
 *   GET ?deviceId=…
 *     → returns the caller's thread, its messages and the unread count
 *
 * Secrets (Supabase service role key, Telegram bot token, admin chat id) stay in server env vars
 * and are never sent to the browser.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  appendFeedbackMessage,
  getFeedbackMessage,
  getOrCreateThread,
  getThreadForIdentity,
  headerAccessToken,
  listFeedbackMessages,
  markFeedbackRead,
  patchFeedbackMessage,
  resolveUserId,
  setTelegramMessageId,
  storeConfig,
  storeEnvIssue,
  telegramConfig,
  telegramEnvIssue,
  type FeedbackMessageRow,
  type FeedbackThreadRow,
} from './_feedbackStore.ts'

const MAX_MESSAGE = 2000
const MAX_PAGE = 300
const MAX_NAME = 120
const MAX_USAGE = 200
const MAX_DEVICE = 128
const MAX_BODY_BYTES = 64 * 1024
/** Max access token size accepted inside the JSON body (large Supabase JWTs live here, not in headers). */
const MAX_TOKEN = 40 * 1024
const TELEGRAM_TIMEOUT_MS = 5000
/** Quick reactions the chat offers; the API rejects anything else. */
const REACTIONS = ['👍', '❤️', '😂', '🎉', '🙏']
const MESSAGE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A validated feedback report plus the light context captured client-side. */
export interface FeedbackInput {
  message: string
  deviceId?: string
  userName?: string
  usage?: string
  lang?: string
  page?: string
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Cache-Control': 'no-store',
}

/** Write a JSON body with the shared CORS / no-store headers. */
export function sendFeedbackJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...CORS_HEADERS })
  res.end(JSON.stringify(body))
}

/** Answer a CORS preflight; returns true when the request was an OPTIONS and is already answered. */
export function feedbackPreflight(req: { method?: string }, res: ServerResponse): boolean {
  if (req.method !== 'OPTIONS') return false
  res.writeHead(204, CORS_HEADERS)
  res.end()
  return true
}

/** Trim + clamp a free-text field; `undefined` when it is absent, blank or not a string. */
function field(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, max) : undefined
}

/** Validate a Supabase message UUID; local-only ids never reach the API. */
function messageId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const id = value.trim()
  return MESSAGE_ID_RE.test(id) ? id : undefined
}

/** Validate a raw request body into a report, or `null` when the message is missing / blank. */
export function normalizeFeedback(body: unknown): FeedbackInput | null {
  if (!body || typeof body !== 'object') return null
  const raw = body as Record<string, unknown>
  const message = field(raw.message, MAX_MESSAGE)
  if (!message) return null
  return {
    message,
    deviceId: field(raw.deviceId, MAX_DEVICE),
    userName: field(raw.userName, MAX_NAME),
    usage: field(raw.usage, MAX_USAGE),
    lang: field(raw.lang, 8),
    page: field(raw.page, MAX_PAGE),
  }
}

/**
 * Escape the characters Telegram's legacy Markdown reads as entities, so the user's own text is
 * always shown verbatim instead of accidentally unbalancing the message (which the API rejects).
 */
function escapeMarkdown(value: string): string {
  return value.replace(/[_*`[]/g, (ch) => `\\${ch}`)
}

/** The text the developer receives, with a little context so the report is actionable. */
export function formatFeedback(input: FeedbackInput, when = new Date(), threadId?: string): string {
  const lines = [
    '📬 *User feedback / bug report:*',
    '',
    `👤 From: ${escapeMarkdown(input.userName ?? 'Guest')}`,
  ]
  if (input.usage) lines.push(`⏱ Experience: ${escapeMarkdown(input.usage)}`)
  if (threadId) lines.push(`🧵 Thread: ${threadId.slice(0, 8)}`)
  lines.push('', '📝 Message:', escapeMarkdown(input.message))
  const meta: string[] = []
  if (input.lang) meta.push(`lang: ${input.lang}`)
  if (input.page) meta.push(`page: ${input.page}`)
  meta.push(`at: ${when.toISOString()}`)
  lines.push('', `— ${meta.join(' · ')}`, '', '↩ Reply to this message in Telegram to answer the user.')
  return lines.join('\n')
}

/** Read and JSON-parse the request body (bounded); `undefined` on an empty, oversized or bad body. */
export async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = chunk as Buffer
    size += buf.length
    if (size > MAX_BODY_BYTES) return undefined
    chunks.push(buf)
  }
  if (size === 0) return undefined
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return undefined
  }
}

/** Forward a message to the developer's Telegram chat and return the sent message id. */
async function sendTelegramMessage(text: string): Promise<number | null> {
  const { token, adminChatId } = telegramConfig()
  if (!token || !adminChatId) {
    console.error(`[feedback] Telegram env vars are missing (${telegramEnvIssue()}); feedback was not forwarded`)
    return null
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS)
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: adminChatId,
        text,
        parse_mode: 'Markdown',
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    })
    const data = (await res.json().catch(() => null)) as
      | { ok?: boolean; result?: { message_id?: number }; description?: string }
      | null
    if (!res.ok || !data?.ok) {
      console.error(`[feedback] Telegram responded ${res.status}: ${data?.description ?? 'unknown error'}`)
      return null
    }
    return typeof data.result?.message_id === 'number' ? data.result.message_id : null
  } catch (error) {
    console.error('[feedback] Telegram forward failed:', error instanceof Error ? error.message : error)
    return null
  } finally {
    clearTimeout(timer)
  }
}

function queryParam(url: string | undefined, name: string): string | undefined {
  try {
    const value = new URL(url ?? '/', 'http://localhost').searchParams.get(name)?.trim()
    return value ? value.slice(0, MAX_DEVICE) : undefined
  } catch {
    return undefined
  }
}

interface Identity {
  userId: string | null
  deviceId?: string
  unauthorized?: boolean
}

/**
 * Get the Supabase access token. The client sends it in the JSON body because large JWTs (over
 * 16 KB) trigger HTTP 431 when put in the Authorization header. A small Authorization header is
 * still accepted as a fallback for older clients.
 */
function accessTokenFrom(req: IncomingMessage, body?: Record<string, unknown>): string | undefined {
  const fromBody = body ? field(body.accessToken, MAX_TOKEN) : undefined
  if (fromBody) return fromBody
  return headerAccessToken(req.headers)
}

async function resolveIdentity(
  req: IncomingMessage,
  config: ReturnType<typeof storeConfig>,
  deviceId: string | undefined,
  accessToken: string | undefined,
): Promise<Identity> {
  if (!config) return { userId: null, deviceId: accessToken ? undefined : deviceId }
  const userId = await resolveUserId(req, config, accessToken)
  if (userId) return { userId }
  if (accessToken) {
    console.warn('[feedback] Access token was rejected; request not treated as a guest')
    return { userId: null, unauthorized: true }
  }
  return { userId: null, deviceId }
}

async function handleLoad(
  req: IncomingMessage,
  body?: Record<string, unknown>,
): Promise<{ status: number; body: unknown }> {
  const deviceId = (body ? field(body.deviceId, MAX_DEVICE) : undefined) ?? queryParam(req.url, 'deviceId')
  const accessToken = accessTokenFrom(req, body)
  const config = storeConfig()
  if (!config) {
    return { status: 200, body: { persisted: false, thread: null, messages: [], unreadCount: 0 } }
  }
  const identity = await resolveIdentity(req, config, deviceId, accessToken)
  if (identity.unauthorized) return { status: 401, body: { error: 'Invalid session' } }
  if (!identity.userId && !identity.deviceId) {
    return { status: 400, body: { error: 'An identity is required' } }
  }
  try {
    const thread = await getThreadForIdentity(config, identity)
    if (!thread) {
      return { status: 200, body: { persisted: true, thread: null, messages: [], unreadCount: 0 } }
    }
    const messages = await listFeedbackMessages(config, thread.id)
    const unreadCount = messages.filter((m) => m.sender_role === 'developer' && !m.read_by_user).length
    return { status: 200, body: { persisted: true, thread, messages, unreadCount } }
  } catch (err) {
    console.error('[feedback] could not load thread:', err instanceof Error ? err.message : err)
    return { status: 500, body: { error: 'Could not load the conversation' } }
  }
}

async function handleMarkRead(req: IncomingMessage, body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  const deviceId = field(body.deviceId, MAX_DEVICE)
  const accessToken = accessTokenFrom(req, body)
  const config = storeConfig()
  if (!config) return { status: 200, body: { ok: true, persisted: false } }
  try {
    const identity = await resolveIdentity(req, config, deviceId, accessToken)
    if (identity.unauthorized) return { status: 401, body: { error: 'Invalid session' } }
    if (!identity.userId && !identity.deviceId) return { status: 400, body: { error: 'An identity is required' } }
    const thread = await getThreadForIdentity(config, identity)
    if (thread) await markFeedbackRead(config, thread.id)
    return { status: 200, body: { ok: true, persisted: true } }
  } catch (err) {
    console.error('[feedback] could not mark thread read:', err instanceof Error ? err.message : err)
    return { status: 500, body: { error: 'Could not update the thread' } }
  }
}

async function handleEdit(req: IncomingMessage, body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  const id = messageId(body.messageId)
  const message = field(body.message, MAX_MESSAGE)
  if (!id || !message) return { status: 400, body: { error: 'A message is required' } }

  const config = storeConfig()
  if (!config) return { status: 503, body: { error: 'Cloud storage is not configured' } }
  const accessToken = accessTokenFrom(req, body)
  try {
    const deviceId = field(body.deviceId, MAX_DEVICE)
    const identity = await resolveIdentity(req, config, deviceId, accessToken)
    if (identity.unauthorized) return { status: 401, body: { error: 'Invalid session' } }
    if (!identity.userId && !identity.deviceId) return { status: 400, body: { error: 'An identity is required' } }
    const thread = await getThreadForIdentity(config, identity)
    if (!thread) return { status: 404, body: { error: 'Conversation not found' } }
    const existing = await getFeedbackMessage(config, id)
    if (!existing || existing.thread_id !== thread.id) {
      return { status: 404, body: { error: 'Message not found' } }
    }
    if (existing.sender_role !== 'user') return { status: 403, body: { error: 'Only your own messages can be edited' } }
    if (existing.deleted_at) return { status: 400, body: { error: 'This message was deleted' } }
    const updated = await patchFeedbackMessage(config, id, {
      body: message,
      edited_at: new Date().toISOString(),
    })
    return { status: 200, body: { ok: true, persisted: true, message: updated } }
  } catch (err) {
    console.error('[feedback] could not edit message:', err instanceof Error ? err.message : err)
    return { status: 500, body: { error: 'Could not update the message' } }
  }
}

async function handleDelete(req: IncomingMessage, body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  const id = messageId(body.messageId)
  if (!id) return { status: 400, body: { error: 'A message is required' } }

  const config = storeConfig()
  if (!config) return { status: 503, body: { error: 'Cloud storage is not configured' } }
  const accessToken = accessTokenFrom(req, body)
  try {
    const deviceId = field(body.deviceId, MAX_DEVICE)
    const identity = await resolveIdentity(req, config, deviceId, accessToken)
    if (identity.unauthorized) return { status: 401, body: { error: 'Invalid session' } }
    if (!identity.userId && !identity.deviceId) return { status: 400, body: { error: 'An identity is required' } }
    const thread = await getThreadForIdentity(config, identity)
    if (!thread) return { status: 404, body: { error: 'Conversation not found' } }
    const existing = await getFeedbackMessage(config, id)
    if (!existing || existing.thread_id !== thread.id) {
      return { status: 404, body: { error: 'Message not found' } }
    }
    if (existing.sender_role !== 'user') return { status: 403, body: { error: 'Only your own messages can be deleted' } }
    const updated = await patchFeedbackMessage(config, id, {
      body: '',
      deleted_at: new Date().toISOString(),
      reactions: [],
    })
    return { status: 200, body: { ok: true, persisted: true, message: updated } }
  } catch (err) {
    console.error('[feedback] could not delete message:', err instanceof Error ? err.message : err)
    return { status: 500, body: { error: 'Could not delete the message' } }
  }
}

async function handleReact(req: IncomingMessage, body: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  const id = messageId(body.messageId)
  const emoji = field(body.emoji, 16)
  if (!id || !emoji || !REACTIONS.includes(emoji)) {
    return { status: 400, body: { error: 'A valid reaction is required' } }
  }

  const config = storeConfig()
  if (!config) return { status: 503, body: { error: 'Cloud storage is not configured' } }
  const accessToken = accessTokenFrom(req, body)
  try {
    const deviceId = field(body.deviceId, MAX_DEVICE)
    const identity = await resolveIdentity(req, config, deviceId, accessToken)
    if (identity.unauthorized) return { status: 401, body: { error: 'Invalid session' } }
    if (!identity.userId && !identity.deviceId) return { status: 400, body: { error: 'An identity is required' } }
    const thread = await getThreadForIdentity(config, identity)
    if (!thread) return { status: 404, body: { error: 'Conversation not found' } }
    const existing = await getFeedbackMessage(config, id)
    if (!existing || existing.thread_id !== thread.id) {
      return { status: 404, body: { error: 'Message not found' } }
    }
    if (existing.deleted_at) return { status: 400, body: { error: 'This message was deleted' } }
    const current = Array.isArray(existing.reactions) ? existing.reactions : []
    const next = current.includes(emoji) ? current.filter((item) => item !== emoji) : [...current, emoji]
    const updated = await patchFeedbackMessage(config, id, { reactions: next })
    return { status: 200, body: { ok: true, persisted: true, message: updated } }
  } catch (err) {
    console.error('[feedback] could not update reaction:', err instanceof Error ? err.message : err)
    return { status: 500, body: { error: 'Could not update the reaction' } }
  }
}

async function handleSend(req: IncomingMessage, raw: unknown): Promise<{ status: number; body: unknown }> {
  const input = normalizeFeedback(raw)
  if (!input) return { status: 400, body: { error: 'A message is required' } }
  const rawObj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined
  const accessToken = accessTokenFrom(req, rawObj)

  const config = storeConfig()
  const text = formatFeedback(input)
  console.log(text)

  if (!config) {
    console.error(`[feedback] Supabase env vars are missing (${storeEnvIssue()}); message was not stored`)
    const telegramId = await sendTelegramMessage(text)
    return {
      status: 200,
      body: { ok: true, persisted: false, telegramDelivered: telegramId !== null, message: null },
    }
  }

  const identity = await resolveIdentity(req, config, input.deviceId, accessToken)
  if (identity.unauthorized) return { status: 401, body: { error: 'Invalid session' } }
  if (!identity.userId && !identity.deviceId) {
    return { status: 400, body: { error: 'An identity is required' } }
  }

  let savedMessage: FeedbackMessageRow | null = null
  let thread: FeedbackThreadRow | null = null
  let telegramDelivered = false
  try {
    thread = await getOrCreateThread(config, {
      userId: identity.userId,
      deviceId: identity.deviceId,
      displayName: input.userName,
    })
    if (!thread) console.error('[feedback] could not find or create the feedback thread')
    if (thread) {
      savedMessage = await appendFeedbackMessage(config, {
        threadId: thread.id,
        senderRole: 'user',
        body: input.message,
        readByUser: true,
      })
      if (!savedMessage) console.error(`[feedback] could not store the user message in thread ${thread.id}`)
    }
  } catch (err) {
    console.error('[feedback] could not save message:', err instanceof Error ? err.message : err)
  }

  // Forward once (with the thread id when saved), then store the Telegram message id so a Telegram
  // Reply can always map back to this exact thread.
  const telegramText = savedMessage && thread ? formatFeedback(input, new Date(), thread.id) : text
  const telegramId = await sendTelegramMessage(telegramText)
  telegramDelivered = telegramId !== null
  if (savedMessage && config && telegramId !== null) {
    try {
      const updated = await setTelegramMessageId(config, savedMessage.id, telegramId)
      if (!updated) {
        console.error(`[feedback] could not store telegram_message_id=${telegramId} on message ${savedMessage.id}`)
      }
      savedMessage = updated ?? { ...savedMessage, telegram_message_id: telegramId }
    } catch (err) {
      console.error(
        `[feedback] could not store telegram_message_id=${telegramId} on message ${savedMessage.id}:`,
        err instanceof Error ? err.message : err,
      )
      savedMessage = { ...savedMessage, telegram_message_id: telegramId }
    }
  }

  return {
    status: 200,
    body: {
      ok: true,
      persisted: Boolean(savedMessage),
      telegramDelivered,
      message: savedMessage,
      threadId: thread?.id ?? null,
    },
  }
}

/**
 * Handle a feedback request end-to-end — method check, validation, storage and delivery — and
 * return the HTTP status + body the transport should answer with, so both hosts stay in lock-step.
 */
export async function handleFeedbackRequest(req: IncomingMessage): Promise<{ status: number; body: unknown }> {
  if (req.method === 'OPTIONS') return { status: 204, body: null }
  if (req.method === 'GET') return handleLoad(req)
  if (req.method !== 'POST') return { status: 405, body: { error: 'Method not allowed' } }

  const raw = await readJsonBody(req)
  const rawObj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined
  const action = rawObj?.action
  if (action === 'list') return handleLoad(req, rawObj)
  if (action === 'read') return handleMarkRead(req, rawObj as Record<string, unknown>)
  if (action === 'edit') return handleEdit(req, rawObj as Record<string, unknown>)
  if (action === 'delete') return handleDelete(req, rawObj as Record<string, unknown>)
  if (action === 'react') return handleReact(req, rawObj as Record<string, unknown>)
  return handleSend(req, raw)
}

