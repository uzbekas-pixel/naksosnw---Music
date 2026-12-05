/**
 * `GET /api/music/health` — a cheap liveness probe.
 *
 * Same contract as the Vite middleware (`server/musicApi.ts`), so the client's `backendAvailable()`
 * check works identically on `localhost` and on Vercel.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { preflight, sendJson } from './_providers.ts'

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  if (preflight(req, res)) return
  sendJson(res, 200, { ok: true })
}
