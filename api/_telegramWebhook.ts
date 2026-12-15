/**
 * Telegram webhook for the two-way Developer Chat.
 *
 * When the authorized developer replies in Telegram to a forwarded feedback message, the reply is
 * saved as a `developer` message in the matching Supabase thread. The mapping is the Telegram
 * `message_id` stored on the original user message, so a normal Reply in Telegram is enough.
 */

import type { IncomingMessage } from 'node:http'
import { readJsonBody } from './_feedback.ts'
import {
  appendFeedbackMessage,
  findThreadIdByTelegramMessage,
  readHeader,
  storeConfig,
  telegramConfig,
} from './_feedbackStore.ts'

interface TelegramUpdate {
  message?: {
    message_id?: number
    text?: string
    chat?: { id?: number | string }
    reply_to_message?: { message_id?: number }
  }
}

export async function handleTelegramWebhook(req: IncomingMessage): Promise<{ status: number; body: unknown }> {
  if (req.method !== 'POST') return { status: 405, body: { ok: false, error: 'Method not allowed' } }

  // Optional but recommended: set the same secret when calling setWebhook, then Telegram sends it
  // in this header so only Telegram can post updates to this endpoint.
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim()
  if (secret) {
    const got = readHeader(req.headers, 'x-telegram-bot-api-secret-token')
    if (got !== secret) return { status: 401, body: { ok: false, error: 'Unauthorized' } }
  }

  const update = (await readJsonBody(req)) as TelegramUpdate | undefined
  const message = update?.message
  if (!message || !message.text || !message.chat || message.chat.id === undefined) {
    return { status: 200, body: { ok: true, ignored: true } }
  }

  const { adminChatId } = telegramConfig()
  if (!adminChatId || String(message.chat.id) !== adminChatId) {
    return { status: 200, body: { ok: true, ignored: true } }
  }

  const replyTo = message.reply_to_message?.message_id
  const text = message.text.trim()
  if (!replyTo || !text) return { status: 200, body: { ok: true, ignored: true } }

  const config = storeConfig()
  if (!config) {
    console.warn('[telegram] feedback store is not configured; developer reply was not saved')
    return { status: 200, body: { ok: true, persisted: false } }
  }

  try {
    const threadId = await findThreadIdByTelegramMessage(config, replyTo)
    if (!threadId) return { status: 200, body: { ok: true, ignored: true } }
    const saved = await appendFeedbackMessage(config, {
      threadId,
      senderRole: 'developer',
      body: text.slice(0, 4000),
      readByUser: false,
      telegramMessageId: typeof message.message_id === 'number' ? message.message_id : undefined,
    })
    return { status: 200, body: { ok: true, persisted: true, messageId: saved?.id ?? null } }
  } catch (err) {
    console.error('[telegram] could not save developer reply:', err instanceof Error ? err.message : err)
    return { status: 500, body: { ok: false } }
  }
}
