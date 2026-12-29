/**
 * `GET /api/proxy?url=<encoded https URL>` — same-origin relay for allowlisted public metadata
 * providers (Deezer, iTunes, Audius, Invidious / Piped mirrors, LRCLIB).
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { handleProxyRequest } from './_proxy.ts'

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleProxyRequest(req, res)
}
