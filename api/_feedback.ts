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
  isAdminUser,
  listAllFeedbackThreads,
  listFeedbackMessages,
  markFeedbackRead,
  patchFeedbackMessage,
  resolveUserId,
  setTelegramMessageId,
  setThreadStatus,
  storeConfig,
  storeEnvIssue,
  telegramConfig,
  telegramEnvIssue,
  type FeedbackMessageRow,
  type FeedbackThreadRow,
} from './_feedbackStore.ts'

const MAX_MESSAGE = 2000
const MAX_EXPECTED = 600
const MAX_PAGE = 300
const MAX_NAME = 120
const MAX_USAGE = 200
const MAX_DEVICE = 128
/** Allows a bounded image attachment (2.5 MB raw image -> ~3.4 MB base64 plus JSON). */
const MAX_BODY_BYTES = 4 * 1024 * 1024
/** Max access token size accepted inside the JSON body (large Supabase JWTs live here, not in headers). */
const MAX_TOKEN = 40 * 1024
const TELEGRAM_TIMEOUT_MS = 15000
/** Raw image limit; base64 plus overhead stays below the serverless request body limit. */
const MAX_IMAGE_BYTES = Math.floor(2.5 * 1024 * 1024)
const IMAGE_DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/
/** Quick reactions the chat offers; the API rejects anything else. */
const REACTIONS = ['👍', '❤️', '😂', '🎉', '🙏']
const MESSAGE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface FeedbackContextTrack {
  title: string
  artist: string
  duration?: number
  currentTime?: number
}

export interface FeedbackContext {
  track?: FeedbackContextTrack | null
  view?: {
    path?: string
    nowPlaying?: boolean
    lyrics?: boolean
  }
  viewport?: {
    width: number
    height: number
  }
}

export interface FeedbackAttachment {
  mime: string
  base64: string
  name: string
  size: number
}

/** A validated feedback report plus the light context and optional image captured client-side. */
export interface FeedbackInput {
  message: string
  /** Optional "what did you expect" answer, formatted as its own report section. */
  expected?: string
  deviceId?: string
  userName?: string
  usage?: string
  lang?: string
  page?: string
  context?: FeedbackContext
  attachment?: FeedbackAttachment
}

/**
 * CORS origin decision for one request. Explicitly configured origins
 * (`FEEDBACK_ALLOWED_ORIGINS`, comma separated) and localhost/127.0.0.1 dev origins are allowed;
 * same-origin / non-browser requests (no Origin header) need no CORS header. Any other origin is
 * rejected instead of being echoed with a wildcard.
 */
function corsOrigin(req: IncomingMessage | undefined): string | null | undefined {
  const origin = req?.headers?.origin
  if (!origin) return undefined
  if (typeof origin === 'string') {
    // Same-origin browser requests (e.g. a POST from the app's own page) send an Origin header.
    try {
      const host = req?.headers?.host
      if (host && new URL(origin).host === host) return origin
    } catch {
      // Malformed Origin header: fall through to the explicit allow lists below.
    }
    const configured = (process.env.FEEDBACK_ALLOWED_ORIGINS ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
    if (configured.includes(origin)) return origin
    if (/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin)) return origin
  }
  return null
}

function corsHeaders(req?: IncomingMessage): Record<string, string> {
  const origin = corsOrigin(req)
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  }
  if (typeof origin === 'string') headers['Access-Control-Allow-Origin'] = origin
  return headers
}

/** True when the request's Origin header is allowed (missing Origin is always allowed). */
export function feedbackOriginAllowed(req: IncomingMessage): boolean {
  return corsOrigin(req) !== null
}

/** Write a JSON body with the shared CORS / no-store headers. */
export function sendFeedbackJson(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded) return
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(req) })
  res.end(JSON.stringify(body))
}

/** Answer a CORS preflight; returns true when the request was an OPTIONS and is already answered. */
export function feedbackPreflight(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.method !== 'OPTIONS') return false
  const headers = corsHeaders(req)
  if (!feedbackOriginAllowed(req)) {
    res.writeHead(403, headers)
    res.end()
    return true
  }
  res.writeHead(204, headers)
  res.end()
  return true
}

/** Simple in-memory per-IP rate limiter (per server instance) for the feedback API. */
const RATE_WINDOW_MS = 60_000
const RATE_LIMITS = {
  GET: { max: 180, windowMs: RATE_WINDOW_MS },
  POST: { max: 60, windowMs: RATE_WINDOW_MS },
} as const
const rateBuckets = new Map<string, number[]>()

function clientIp(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for']
  const first = Array.isArray(forwarded) ? forwarded[0] : forwarded
  const fromHeader = typeof first === 'string' ? first.split(',')[0].trim() : ''
  const ip = fromHeader || req.socket?.remoteAddress || 'unknown'
  return ip.slice(0, 100)
}

/** Returns true when this client has exceeded the limit for its method. */
function isRateLimited(req: IncomingMessage): boolean {
  const method = req.method === 'POST' ? 'POST' : 'GET'
  const limit = RATE_LIMITS[method]
  const key = `${method}:${clientIp(req)}`
  const now = Date.now()
  const cutoff = now - limit.windowMs
  const hits = (rateBuckets.get(key) ?? []).filter((time) => time > cutoff)
  if (hits.length >= limit.max) {
    rateBuckets.set(key, hits)
    return true
  }
  hits.push(now)
  rateBuckets.set(key, hits)
  if (rateBuckets.size > 2000) {
    for (const [bucketKey, stamps] of rateBuckets) {
      if (!stamps.some((time) => time > cutoff)) rateBuckets.delete(bucketKey)
    }
  }
  return false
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

/** Validate an optional boolean field. */
function flag(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined
}

/** Validate an optional non-negative number, clamped to a safe bound. */
function boundedNumber(value: unknown, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  return Math.min(value, max)
}

/** Normalise the optional client context snapshot, dropping unknown or malformed fields. */
function normalizeContext(value: unknown): FeedbackContext | undefined {
  if (!value || typeof value !== 'object') return undefined
  const raw = value as Record<string, unknown>
  const out: FeedbackContext = {}

  if (raw.track === null) out.track = null
  else if (raw.track && typeof raw.track === 'object') {
    const track = raw.track as Record<string, unknown>
    const title = field(track.title, 120)
    const artist = field(track.artist, 120)
    if (title || artist) {
      const duration = boundedNumber(track.duration, 24 * 60 * 60)
      const currentTime = boundedNumber(track.currentTime, 24 * 60 * 60)
      out.track = {
        title: title ?? 'Unknown',
        artist: artist ?? 'Unknown',
        ...(duration !== undefined ? { duration } : {}),
        ...(currentTime !== undefined ? { currentTime } : {}),
      }
    }
  }

  if (raw.view && typeof raw.view === 'object') {
    const view = raw.view as Record<string, unknown>
    const path = field(view.path, 300)
    const nowPlaying = flag(view.nowPlaying)
    const lyrics = flag(view.lyrics)
    if (path || nowPlaying !== undefined || lyrics !== undefined) {
      out.view = {
        ...(path ? { path } : {}),
        ...(nowPlaying !== undefined ? { nowPlaying } : {}),
        ...(lyrics !== undefined ? { lyrics } : {}),
      }
    }
  }

  if (raw.viewport && typeof raw.viewport === 'object') {
    const viewport = raw.viewport as Record<string, unknown>
    const width = boundedNumber(viewport.width, 10000)
    const height = boundedNumber(viewport.height, 10000)
    if (width && height) out.viewport = { width: Math.round(width), height: Math.round(height) }
  }

  return Object.keys(out).length > 0 ? out : undefined
}

type AttachmentParse = { ok: true; value?: FeedbackAttachment } | { ok: false }

/** Validate an optional image data URL (type + decoded size) and extract its bytes for Telegram. */
function parseAttachment(value: unknown): AttachmentParse {
  if (value === undefined || value === null) return { ok: true }
  if (typeof value !== 'object') return { ok: false }
  const raw = value as Record<string, unknown>
  const dataUrl = typeof raw.dataUrl === 'string' ? raw.dataUrl.trim() : ''
  if (!dataUrl || dataUrl.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 100) return { ok: false }
  const match = IMAGE_DATA_URL.exec(dataUrl)
  if (!match) return { ok: false }
  const mime = match[1].toLowerCase()
  const base64 = match[2]
  const bytes = Buffer.from(base64, 'base64')
  if (bytes.length <= 0 || bytes.length > MAX_IMAGE_BYTES) return { ok: false }
  const rawName = field(raw.name, 120) ?? 'screenshot'
  let cleanedName = ''
  for (const ch of rawName) {
    const code = ch.charCodeAt(0)
    if (code >= 32 && code !== 127) cleanedName += ch
  }
  const name = cleanedName.trim() || 'screenshot'
  return { ok: true, value: { mime, base64, name, size: bytes.length } }
}

/** Validate a raw request body into a report, or `null` when the message or attachment is invalid. */
export function normalizeFeedback(body: unknown): FeedbackInput | null {
  if (!body || typeof body !== 'object') return null
  const raw = body as Record<string, unknown>
  const message = field(raw.message, MAX_MESSAGE)
  if (!message) return null
  const attachment = parseAttachment(raw.attachment)
  if (!attachment.ok) return null
  const context = normalizeContext(raw.context)
  return {
    message,
    expected: field(raw.expected, MAX_EXPECTED),
    deviceId: field(raw.deviceId, MAX_DEVICE),
    userName: field(raw.userName, MAX_NAME),
    usage: field(raw.usage, MAX_USAGE),
    lang: field(raw.lang, 8),
    page: field(raw.page, MAX_PAGE),
    ...(context ? { context } : {}),
    ...(attachment.value ? { attachment: attachment.value } : {}),
  }
}

/**
 * Escape the characters Telegram's legacy Markdown reads as entities, so the user's own text is
 * always shown verbatim instead of accidentally unbalancing the message (which the API rejects).
 */
function escapeMarkdown(value: string): string {
  return value.replace(/[_*`[]/g, (ch) => `\\${ch}`)
}

/** Compact clock string for track timing (`m:ss` or `h:mm:ss`). */
function formatClock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${minutes}:${String(secs).padStart(2, '0')}`
}

/** Shorten a long line for the compact photo caption, adding an ellipsis when cut. */
function clip(value: string, max: number): string {
  const single = value.replace(/\s+/g, ' ').trim()
  return single.length > max ? `${single.slice(0, max - 1).trimEnd()}…` : single
}

/** Header lines shared by the full report and the compact photo caption. */
function headerLines(input: FeedbackInput, threadId?: string): string[] {
  const who = escapeMarkdown(input.userName ?? 'Guest')
  const usage = input.usage ? ` · ${escapeMarkdown(input.usage)}` : ''
  const lines = ['📬 *New feedback*', '', `👤 ${who}${usage}`]
  if (threadId) lines.push(`🧵 Thread ${threadId.slice(0, 8)}`)
  return lines
}

/**
 * Optional context block: only meaningful details are included. Empty track / closed player /
 * closed lyrics and the debug viewport are omitted, so the Telegram message stays concise.
 */
function contextLines(context?: FeedbackContext): string[] {
  if (!context) return []
  const lines: string[] = []
  if (context.track) {
    const title = context.track.title?.trim() ?? ''
    const artist = context.track.artist?.trim() ?? ''
    const meaningful =
      Boolean(title && title.toLowerCase() !== 'unknown') ||
      Boolean(artist && artist.toLowerCase() !== 'unknown')
    if (meaningful) {
      const timing: string[] = []
      if (context.track.currentTime !== undefined && context.track.duration !== undefined) {
        timing.push(`${formatClock(context.track.currentTime)} / ${formatClock(context.track.duration)}`)
      } else if (context.track.duration !== undefined) {
        timing.push(formatClock(context.track.duration))
      } else if (context.track.currentTime !== undefined) {
        timing.push(`at ${formatClock(context.track.currentTime)}`)
      }
      const suffix = timing.length > 0 ? ` (${timing.join(' · ')})` : ''
      const label = [title, artist].filter((part) => part && part.toLowerCase() !== 'unknown').join(' — ')
      lines.push(`🎵 Track: ${escapeMarkdown(label)}${escapeMarkdown(suffix)}`)
    }
  }
  if (context.view) {
    const active: string[] = []
    if (context.view.nowPlaying) active.push('player open')
    if (context.view.lyrics) active.push('lyrics open')
    if (active.length > 0) {
      const path = context.view.path && context.view.path !== '/settings' ? ` · ${escapeMarkdown(context.view.path)}` : ''
      lines.push(`🧭 Screen: ${active.join(' · ')}${path}`)
    }
  }
  return lines
}

/** The message body stored in the chat: the original text plus the expected result, if given. */
export function storedMessageBody(input: FeedbackInput): string {
  if (!input.expected) return input.message
  return `${input.message}\n\nWhat I expected: ${input.expected}`
}

/** Compact caption used when a long report must continue in a second Telegram message. */
function formatPhotoCaption(input: FeedbackInput, threadId?: string): string {
  const lines = headerLines(input, threadId)
  lines.push('', `💬 ${escapeMarkdown(clip(input.message, 280))}`)
  const ctx = contextLines(input.context)
  if (ctx.length > 0) lines.push('', ...ctx)
  lines.push(
    '',
    `🖼 ${escapeMarkdown(input.attachment?.name ?? 'Screenshot')}`,
    '',
    '📝 Full report follows in the next message.',
    '↩ Reply to the next message to answer.',
  )
  return lines.join('\n').slice(0, 1024)
}

/**
 * The text the developer receives: short, labelled sections (what happened, what was expected,
 * context, screenshot), so the report is easy to scan in Telegram.
 */
export function formatFeedback(input: FeedbackInput, when = new Date(), threadId?: string): string {
  const lines = headerLines(input, threadId)
  lines.push('', '*What happened*', escapeMarkdown(input.message))
  if (input.expected) lines.push('', '*What they expected*', escapeMarkdown(input.expected))
  const ctx = contextLines(input.context)
  if (ctx.length > 0) lines.push('', ...ctx)
  if (input.attachment) {
    const kb = Math.max(1, Math.round(input.attachment.size / 1024))
    lines.push('', `🖼 Screenshot: ${escapeMarkdown(input.attachment.name)} (${kb} KB)`)
  }
  const meta: string[] = []
  if (input.lang) meta.push(escapeMarkdown(input.lang))
  if (input.page) meta.push(escapeMarkdown(input.page))
  meta.push(when.toISOString())
  lines.push('', `— ${meta.join(' · ')}`, '↩ Reply to this message in Telegram to answer.')
  const text = lines.join('\n')
  return text.length > 4096 ? `${text.slice(0, 4090).trimEnd()}…` : text
}

export type JsonBodyResult =
  | { ok: true; value: unknown }
  | { ok: false; reason: 'too_large' | 'invalid' }

/** Read and JSON-parse the request body (bounded), reporting why an unusable body failed. */
export async function readJsonBodyResult(req: IncomingMessage): Promise<JsonBodyResult> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = chunk as Buffer
    size += buf.length
    if (size > MAX_BODY_BYTES) return { ok: false, reason: 'too_large' }
    chunks.push(buf)
  }
  if (size === 0) return { ok: false, reason: 'invalid' }
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  } catch {
    return { ok: false, reason: 'invalid' }
  }
}

/** Read and JSON-parse the request body (bounded); `undefined` on an empty, oversized or bad body. */
export async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const result = await readJsonBodyResult(req)
  return result.ok ? result.value : undefined
}

interface TelegramApiData {
  ok?: boolean
  result?: { message_id?: number }
  description?: string
}

/** Parse a Telegram Bot API response into the sent message id, logging failures. */
async function telegramMessageId(res: Response, label: string): Promise<number | null> {
  const data = (await res.json().catch(() => null)) as TelegramApiData | null
  if (!res.ok || !data?.ok) {
    console.error(`[feedback] Telegram ${label} responded ${res.status}: ${data?.description ?? 'unknown error'}`)
    return null
  }
  return typeof data.result?.message_id === 'number' ? data.result.message_id : null
}

/** Forward a text message to the developer's Telegram chat and return the sent message id. */
async function sendTelegramMessage(text: string, replyToMessageId?: number): Promise<number | null> {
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
        ...(replyToMessageId !== undefined ? { reply_to_message_id: replyToMessageId } : {}),
      }),
      signal: controller.signal,
    })
    return await telegramMessageId(res, 'sendMessage')
  } catch (error) {
    console.error('[feedback] Telegram forward failed:', error instanceof Error ? error.message : error)
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Upload an image attachment to Telegram with a Markdown caption and return the sent message id. */
async function sendTelegramPhoto(
  attachment: FeedbackAttachment,
  caption: string,
  replyToMessageId?: number,
): Promise<number | null> {
  const { token, adminChatId } = telegramConfig()
  if (!token || !adminChatId) {
    console.error(`[feedback] Telegram env vars are missing (${telegramEnvIssue()}); feedback was not forwarded`)
    return null
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS)
  try {
    const form = new FormData()
    form.append('chat_id', adminChatId)
    form.append('caption', caption.slice(0, 1024))
    form.append('parse_mode', 'Markdown')
    if (replyToMessageId !== undefined) form.append('reply_to_message_id', String(replyToMessageId))
    const bytes = new Uint8Array(Buffer.from(attachment.base64, 'base64'))
    form.append('photo', new Blob([bytes], { type: attachment.mime }), attachment.name)
    const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: 'POST',
      body: form,
      signal: controller.signal,
    })
    return await telegramMessageId(res, 'sendPhoto')
  } catch (error) {
    console.error('[feedback] Telegram photo upload failed:', error instanceof Error ? error.message : error)
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Deliver a report to Telegram. Text-only reports stay one message. With an image, a short report
 * fits in one photo caption; a long report sends the photo with a compact context caption, then
 * the full text as a reply so the stored message id still drives the admin Reply loop.
 */
async function forwardFeedbackToTelegram(
  input: FeedbackInput,
  text: string,
  threadId?: string,
): Promise<number | null> {
  if (!input.attachment) return sendTelegramMessage(text)
  if (text.length <= 1024) {
    const photoId = await sendTelegramPhoto(input.attachment, text)
    return photoId ?? (await sendTelegramMessage(text))
  }
  const photoId = await sendTelegramPhoto(input.attachment, formatPhotoCaption(input, threadId))
  if (photoId === null) return sendTelegramMessage(text)
  const textId = await sendTelegramMessage(text, photoId)
  return textId ?? photoId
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
  const rawObj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined
  const input = normalizeFeedback(raw)
  if (!input) {
    if (rawObj && field(rawObj.message, MAX_MESSAGE) && !parseAttachment(rawObj.attachment).ok) {
      return {
        status: 400,
        body: {
          error: 'Image attachment is invalid or too large (max 2.5 MB, PNG/JPEG/WebP)',
          code: 'ATTACHMENT_INVALID',
        },
      }
    }
    return { status: 400, body: { error: 'A message is required', code: 'MESSAGE_REQUIRED' } }
  }
  const accessToken = accessTokenFrom(req, rawObj)

  const config = storeConfig()
  const text = formatFeedback(input)
  // Log only safe metadata: never the message contents, name, page or any other user text.
  console.info('[feedback] new message', {
    length: input.message.length,
    hasExpected: Boolean(input.expected),
    hasAttachment: Boolean(input.attachment),
    lang: input.lang ?? null,
  })

  if (!config) {
    console.error(`[feedback] Supabase env vars are missing (${storeEnvIssue()}); message was not stored`)
    const telegramId = await forwardFeedbackToTelegram(input, text)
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
  let warning: string | null = null
  try {
    thread = await getOrCreateThread(config, {
      userId: identity.userId,
      deviceId: identity.deviceId,
      displayName: input.userName,
    })
    if (!thread) console.error('[feedback] could not find or create the feedback thread')
    if (thread) {
      const attachmentRow = input.attachment
        ? {
            dataUrl: `data:${input.attachment.mime};base64,${input.attachment.base64}`,
            name: input.attachment.name,
            mime: input.attachment.mime,
            size: input.attachment.size,
          }
        : null
      try {
        savedMessage = await appendFeedbackMessage(config, {
          threadId: thread.id,
          senderRole: 'user',
          body: storedMessageBody(input),
          readByUser: true,
          ...(attachmentRow ? { attachment: attachmentRow } : {}),
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        const missingAttachmentColumn =
          Boolean(attachmentRow) && /attachment/i.test(message) && /PGRST204|schema cache|column/i.test(message)
        if (!missingAttachmentColumn) throw err
        // The `attachment` column is not in the database yet. Keep the message itself by retrying
        // without the image, and tell the client which SQL migration to run.
        console.error(
          '[feedback] feedback_messages.attachment column is missing; run supabase/migrations/20261220000001_feedback_message_attachments.sql. Saving the message without the image.',
        )
        warning = 'attachment_column_missing'
        savedMessage = await appendFeedbackMessage(config, {
          threadId: thread.id,
          senderRole: 'user',
          body: storedMessageBody(input),
          readByUser: true,
        })
      }
      if (!savedMessage) console.error(`[feedback] could not store the user message in thread ${thread.id}`)
    }
  } catch (err) {
    console.error('[feedback] could not save message:', err instanceof Error ? err.message : err)
  }

  // Forward once (with the thread id when saved), then store the Telegram message id so a Telegram
  // Reply can always map back to this exact thread.
  const telegramText = savedMessage && thread ? formatFeedback(input, new Date(), thread.id) : text
  const telegramId = await forwardFeedbackToTelegram(input, telegramText, thread?.id)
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
      ...(warning ? { warning } : {}),
    },
  }
}

/** Verify the request comes from a signed-in admin (`profiles.role = 'admin'`). */
async function authorizeAdmin(
  req: IncomingMessage,
  body: Record<string, unknown>,
): Promise<{ config: ReturnType<typeof storeConfig>; error?: { status: number; body: unknown } }> {
  const config = storeConfig()
  if (!config) return { config, error: { status: 503, body: { error: 'Cloud storage is not configured' } } }
  const accessToken = accessTokenFrom(req, body)
  if (!accessToken) return { config, error: { status: 401, body: { error: 'Admin sign-in is required' } } }
  const userId = await resolveUserId(req, config, accessToken)
  if (!userId) return { config, error: { status: 401, body: { error: 'Invalid session' } } }
  if (!(await isAdminUser(config, userId))) {
    return { config, error: { status: 403, body: { error: 'Admin access required' } } }
  }
  return { config }
}

function normalizeThreadStatus(value: unknown): 'open' | 'closed' {
  return value === 'closed' ? 'closed' : 'open'
}

async function handleAdminList(
  req: IncomingMessage,
  body: Record<string, unknown>,
): Promise<{ status: number; body: unknown }> {
  const auth = await authorizeAdmin(req, body)
  if (auth.error || !auth.config) return auth.error ?? { status: 500, body: { error: 'Could not load feedback' } }
  try {
    const threads = await listAllFeedbackThreads(auth.config)
    const withMessages = await Promise.all(
      threads.map(async (thread) => {
        try {
          const messages = await listFeedbackMessages(auth.config!, thread.id)
          return { ...thread, status: normalizeThreadStatus(thread.status), messages }
        } catch (err) {
          console.error('[feedback] could not load messages for thread:', err instanceof Error ? err.message : err)
          return { ...thread, status: normalizeThreadStatus(thread.status), messages: [] }
        }
      }),
    )
    return { status: 200, body: { ok: true, threads: withMessages } }
  } catch (err) {
    console.error('[feedback] admin list failed:', err instanceof Error ? err.message : err)
    return { status: 500, body: { error: 'Could not load feedback threads' } }
  }
}

async function handleAdminReply(
  req: IncomingMessage,
  body: Record<string, unknown>,
): Promise<{ status: number; body: unknown }> {
  const threadId = messageId(body.threadId)
  const message = field(body.message, MAX_MESSAGE)
  if (!threadId || !message) return { status: 400, body: { error: 'A thread and a message are required' } }
  const auth = await authorizeAdmin(req, body)
  if (auth.error || !auth.config) return auth.error ?? { status: 500, body: { error: 'Could not send reply' } }
  try {
    const saved = await appendFeedbackMessage(auth.config, {
      threadId,
      senderRole: 'developer',
      body: message,
      readByUser: false,
    })
    if (!saved) return { status: 500, body: { error: 'Could not save the reply' } }
    const telegramId = await sendTelegramMessage(`💬 *Reply to feedback*\n\n${escapeMarkdown(message)}`)
    return {
      status: 200,
      body: { ok: true, message: saved, telegramDelivered: telegramId !== null },
    }
  } catch (err) {
    console.error('[feedback] admin reply failed:', err instanceof Error ? err.message : err)
    return { status: 500, body: { error: 'Could not send the reply' } }
  }
}

async function handleAdminStatus(
  req: IncomingMessage,
  body: Record<string, unknown>,
): Promise<{ status: number; body: unknown }> {
  const threadId = messageId(body.threadId)
  const status = body.status === 'closed' ? 'closed' : body.status === 'open' ? 'open' : null
  if (!threadId || !status) return { status: 400, body: { error: 'A thread and a valid status are required' } }
  const auth = await authorizeAdmin(req, body)
  if (auth.error || !auth.config) return auth.error ?? { status: 500, body: { error: 'Could not update the thread' } }
  try {
    const updated = await setThreadStatus(auth.config, threadId, status)
    return { status: 200, body: { ok: true, status: normalizeThreadStatus(updated?.status ?? status) } }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    if (/status/i.test(message) && /PGRST204|schema cache|column|does not exist/i.test(message)) {
      return {
        status: 409,
        body: {
          error: 'Thread status is not available yet. Run supabase/migrations/20261221000000_feedback_admin_inbox.sql.',
          code: 'STATUS_COLUMN_MISSING',
        },
      }
    }
    console.error('[feedback] admin status failed:', message)
    return { status: 500, body: { error: 'Could not update the thread' } }
  }
}

/**
 * Handle a feedback request end-to-end — method check, validation, storage and delivery — and
 * return the HTTP status + body the transport should answer with, so both hosts stay in lock-step.
 */
export async function handleFeedbackRequest(req: IncomingMessage): Promise<{ status: number; body: unknown }> {
  if (req.method === 'OPTIONS') return { status: 204, body: null }
  if (!feedbackOriginAllowed(req)) return { status: 403, body: { error: 'Origin not allowed' } }
  if (req.method !== 'GET' && req.method !== 'POST') {
    return { status: 405, body: { error: 'Method not allowed' } }
  }
  if (isRateLimited(req)) {
    return {
      status: 429,
      body: { error: 'Too many requests. Please wait a moment and try again.', code: 'RATE_LIMITED' },
    }
  }
  if (req.method === 'GET') return handleLoad(req)

  const parsed = await readJsonBodyResult(req)
  if (!parsed.ok) {
    if (parsed.reason === 'too_large') {
      return {
        status: 413,
        body: { error: 'Request body is too large (max 4 MB)', code: 'PAYLOAD_TOO_LARGE' },
      }
    }
    return { status: 400, body: { error: 'A message is required', code: 'MESSAGE_REQUIRED' } }
  }
  const raw = parsed.value
  const rawObj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : undefined
  const action = rawObj?.action
  if (action === 'list') return handleLoad(req, rawObj)
  if (action === 'read') return handleMarkRead(req, rawObj as Record<string, unknown>)
  if (action === 'edit') return handleEdit(req, rawObj as Record<string, unknown>)
  if (action === 'delete') return handleDelete(req, rawObj as Record<string, unknown>)
  if (action === 'react') return handleReact(req, rawObj as Record<string, unknown>)
  if (action === 'adminList') return handleAdminList(req, rawObj as Record<string, unknown>)
  if (action === 'adminReply') return handleAdminReply(req, rawObj as Record<string, unknown>)
  if (action === 'adminStatus') return handleAdminStatus(req, rawObj as Record<string, unknown>)
  return handleSend(req, raw)
}

