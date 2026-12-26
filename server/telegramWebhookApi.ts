/**
 * Local Telegram webhook endpoint for the dev / preview server
 * (`POST /api/telegram-webhook`). Vercel serves the same route through
 * `api/telegram-webhook.ts`; both share `api/_telegramWebhook.ts`.
 */

import type { ServerResponse } from 'node:http'
import type { Connect, Plugin } from 'vite'
import { sendFeedbackJson } from '../api/_feedback.ts'
import { handleTelegramWebhook } from '../api/_telegramWebhook.ts'

const MOUNT = '/api/telegram-webhook'

export function telegramWebhookApi(): Plugin {
  const attach = (middlewares: Connect.Server, where: string) => {
    middlewares.use(MOUNT, (req, res: ServerResponse) => {
      req.on('error', () => undefined)
      res.on('error', () => undefined)
      void (async () => {
        try {
          const { status, body } = await handleTelegramWebhook(req)
          sendFeedbackJson(req, res, status, body)
        } catch (error) {
          console.error('[telegram] unhandled webhook error:', error instanceof Error ? error.message : error)
          if (!res.headersSent) sendFeedbackJson(req, res, 500, { ok: false })
          else res.end()
        }
      })()
    })
    console.log(`[telegram] webhook mounted at ${MOUNT} (${where}) — webhook ready`)
  }
  return {
    name: 'monolith:telegram-webhook-api',
    configureServer(server) {
      attach(server.middlewares, 'dev')
    },
    configurePreviewServer(server) {
      attach(server.middlewares, 'preview')
    },
  }
}
