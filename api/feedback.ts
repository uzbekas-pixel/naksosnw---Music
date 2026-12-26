/**
 * `POST /api/feedback` — receive a user feedback / bug report.
 *
 * Mirrors the Vite middleware (`server/feedbackApi.ts`) through the shared core in `_feedback.ts`:
 * the body is `{ message, userName?, usage?, lang?, page? }` and a valid report answers
 * `{ ok: true }`. Every report is logged and, when the Telegram env vars are set, forwarded to the
 * author as a Markdown message — the bot token stays on the server and never reaches the client.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { feedbackPreflight, handleFeedbackRequest, sendFeedbackJson } from './_feedback.ts'

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (feedbackPreflight(req, res)) return
  const { status, body } = await handleFeedbackRequest(req)
  sendFeedbackJson(req, res, status, body)
}
