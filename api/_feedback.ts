/**
 * Shared core for the feedback endpoint (`POST /api/feedback`).
 *
 * Two transports consume it: the Vercel function `api/feedback.ts` in production and the Vite
 * middleware `server/feedbackApi.ts` on `npm run dev` / `npm run preview` — so a report follows the
 * exact same validation and delivery path on every host. The file is prefixed with `_` so Vercel
 * does not expose it as a route of its own (same convention as `api/music/_providers.ts`).
 *
 * Every report is logged to the host's console. When `FEEDBACK_TELEGRAM_BOT_TOKEN` and
 * `FEEDBACK_TELEGRAM_CHAT_ID` are set it is also forwarded to the author's Telegram chat, so no
 * database is required to review reports. Both env vars are optional — without them the endpoint
 * still accepts and logs the report.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'

const MAX_MESSAGE = 2000
const MAX_PAGE = 300
const MAX_NAME = 120
const MAX_USAGE = 80
const MAX_BODY_BYTES = 32 * 1024
const TELEGRAM_TIMEOUT_MS = 6000

/** A validated feedback report plus the light context captured client-side. */
export interface FeedbackInput {
  message: string
  userName?: string
  usage?: string
  lang?: string
  page?: string
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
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

/** Validate a raw request body into a report, or `null` when the message is missing / blank. */
export function normalizeFeedback(body: unknown): FeedbackInput | null {
  if (!body || typeof body !== 'object') return null
  const raw = body as Record<string, unknown>
  const message = field(raw.message, MAX_MESSAGE)
  if (!message) return null
  return {
    message,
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

/** The text the author receives, with a little context so the report is actionable. */
export function formatFeedback(input: FeedbackInput, when = new Date()): string {
  const lines = [
    '📬 *Yangi shikoyat / taklif:*',
    '',
    `👤 Kimdan: ${escapeMarkdown(input.userName ?? 'Nomaʼlum foydalanuvchi')}`,
  ]
  if (input.usage) lines.push(`⏱ Tajribasi: ${escapeMarkdown(input.usage)}`)
  lines.push('', '📝 Xabar:', escapeMarkdown(input.message))
  const meta: string[] = []
  if (input.lang) meta.push(`lang: ${input.lang}`)
  if (input.page) meta.push(`page: ${input.page}`)
  meta.push(`at: ${when.toISOString()}`)
  lines.push('', `— ${meta.join(' · ')}`)
  return lines.join('\n')
}

/** Read and JSON-parse the request body (bounded); `undefined` on an empty, oversized or bad body. */
async function readJsonBody(req: IncomingMessage): Promise<unknown> {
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

/** Forward the report to Telegram when the bot env vars are present; a no-op otherwise. */
async function forwardToTelegram(text: string): Promise<void> {
  const token = process.env.FEEDBACK_TELEGRAM_BOT_TOKEN?.trim()
  const chatId = process.env.FEEDBACK_TELEGRAM_CHAT_ID?.trim()
  if (!token || !chatId) return
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS)
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'Markdown', disable_web_page_preview: true }),
      signal: controller.signal,
    })
    if (!res.ok) console.error(`[feedback] Telegram responded ${res.status}`)
  } catch (error) {
    console.error('[feedback] Telegram forward failed:', error instanceof Error ? error.message : error)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Handle a feedback POST end-to-end — method check, validation, logging and delivery — and return
 * the HTTP status + body the transport should answer with, so both hosts stay in lock-step.
 */
export async function handleFeedbackRequest(req: IncomingMessage): Promise<{ status: number; body: unknown }> {
  if (req.method !== 'POST') return { status: 405, body: { error: 'Method not allowed' } }
  const input = normalizeFeedback(await readJsonBody(req))
  if (!input) return { status: 400, body: { error: 'A message is required' } }
  const text = formatFeedback(input)
  console.log(text)
  await forwardToTelegram(text)
  return { status: 200, body: { ok: true } }
}
