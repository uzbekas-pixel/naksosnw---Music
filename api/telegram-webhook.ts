/**
 * `POST /api/telegram-webhook` — receive Telegram bot updates.
 *
 * Point the SardorAssistant bot webhook here (see `supabase/FEEDBACK_CHAT_SETUP.md`). Replies from
 * the authorized developer chat to a forwarded feedback message are stored as developer messages
 * in the matching Supabase thread.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { sendFeedbackJson } from './_feedback.ts'
import { handleTelegramWebhook } from './_telegramWebhook.ts'

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const { status, body } = await handleTelegramWebhook(req)
  sendFeedbackJson(req, res, status, body)
}
