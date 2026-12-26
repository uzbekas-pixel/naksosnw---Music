/**
 * Local feedback endpoint for the dev / preview server (`POST /api/feedback`).
 *
 * Vercel serves the same route through `api/feedback.ts`; both share the core in
 * `api/_feedback.ts`, so a report is validated, logged and delivered identically on `npm run dev`,
 * `npm run preview` and in production. Mounted as early middleware so it is answered before Vite's
 * transform / SPA fallback middlewares ever see it.
 */

import type { ServerResponse } from 'node:http'
import type { Connect, Plugin } from 'vite'
import { feedbackPreflight, handleFeedbackRequest, sendFeedbackJson } from '../api/_feedback.ts'

/** Must match the client endpoint in `src/services/feedback.ts`. */
const MOUNT = '/api/feedback'

export function feedbackApi(): Plugin {
  const attach = (middlewares: Connect.Server, where: string) => {
    middlewares.use(MOUNT, (req, res: ServerResponse) => {
      // A client that navigates away mid-request aborts the socket; without a listener that would
      // surface as an uncaught error and take the dev server down (same guard as the music API).
      req.on('error', () => undefined)
      res.on('error', () => undefined)
      void (async () => {
        try {
          if (feedbackPreflight(req, res)) return
          const { status, body } = await handleFeedbackRequest(req)
          sendFeedbackJson(req, res, status, body)
        } catch (error) {
          console.error('[feedback] unhandled request error:', error instanceof Error ? error.message : error)
          if (!res.headersSent) sendFeedbackJson(req, res, 500, { error: 'Feedback failed' })
          else res.end()
        }
      })()
    })
    console.log(`[feedback] mounted at ${MOUNT} (${where}) — feedback endpoint ready`)
  }
  return {
    name: 'monolith:feedback-api',
    configureServer(server) {
      attach(server.middlewares, 'dev')
    },
    configurePreviewServer(server) {
      attach(server.middlewares, 'preview')
    },
  }
}
