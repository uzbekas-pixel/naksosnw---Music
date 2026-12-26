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
  storeEnvIssue,
  telegramConfig,
  telegramEnvIssue,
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

  // Set the same secret when calling setWebhook; Telegram then sends it in this header so only
  // Telegram can post updates to this endpoint. Production fails closed when it is missing.
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim()
  const isProduction = process.env.VERCEL_ENV === 'production' || process.env.NODE_ENV === 'production'
  if (!secret) {
    if (isProduction) {
      console.error('[telegram] TELEGRAM_WEBHOOK_SECRET is not configured; webhook rejected')
      return { status: 503, body: { ok: false, error: 'Webhook secret is not configured' } }
    }
  } else {
    const got = readHeader(req.headers, 'x-telegram-bot-api-secret-token')
    if (got !== secret) return { status: 401, body: { ok: false, error: 'Unauthorized' } }
  }

  const update = (await readJsonBody(req)) as TelegramUpdate | undefined
  const message = update?.message
  if (!message || !message.text || !message.chat || message.chat.id === undefined) {
    return { status: 200, body: { ok: true, ignored: true } }
  }

  const { adminChatId } = telegramConfig()
  if (!adminChatId) {
    console.error(`[telegram] Telegram admin chat id is missing (${telegramEnvIssue(false)}); update ignored`)
    return { status: 200, body: { ok: true, ignored: true } }
  }
  if (String(message.chat.id) !== adminChatId) {
    return { status: 200, body: { ok: true, ignored: true } }
  }

  const replyTo = message.reply_to_message?.message_id
  const text = message.text.trim().slice(0, 4000)
  if (!replyTo || !text) return { status: 200, body: { ok: true, ignored: true } }

  const config = storeConfig()
  if (!config) {
    console.error(`[telegram] Supabase env vars are missing (${storeEnvIssue()}); developer reply was not saved`)
    return { status: 200, body: { ok: true, persisted: false } }
  }

  try {
    const threadId = await findThreadIdByTelegramMessage(config, replyTo)
    if (!threadId) {
      console.warn(
        `[telegram] no feedback thread matched reply_to_message.message_id=${replyTo}; developer reply was not saved`,
      )
      return { status: 200, body: { ok: true, ignored: true } }
    }
    const saved = await appendFeedbackMessage(config, {
      threadId,
      senderRole: 'developer',
      body: text.slice(0, 4000),
      readByUser: false,
      telegramMessageId: typeof message.message_id === 'number' ? message.message_id : undefined,
    })
    if (!saved) {
      console.error(`[telegram] Supabase did not return the saved developer reply for thread ${threadId}`)
      return { status: 500, body: { ok: false } }
    }
    console.info(`[telegram] saved developer reply ${saved.id} to thread ${threadId}`)
    return { status: 200, body: { ok: true, persisted: true, messageId: saved.id } }
  } catch (err) {
    console.error('[telegram] could not save developer reply:', err instanceof Error ? err.message : err)
    return { status: 500, body: { ok: false } }
  }
}
