/**
 * `GET /api/music/search?q=…&limit=…` — relevance-ranked YouTube search.
 *
 * Mirrors the Vite middleware route so the browser's `backendSearch` works unchanged: it returns
 * `{ tracks: [{ videoId, title, artist, duration, thumbnail }] }`.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { DEFAULT_LIMIT, preflight, requestUrl, searchYouTube, sendJson } from './_providers.ts'

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (preflight(req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed' })
    return
  }

  const url = requestUrl(req)
  const query = url.searchParams.get('q')?.trim()
  if (!query) {
    sendJson(res, 400, { error: 'Missing q' })
    return
  }

  const requested = Number(url.searchParams.get('limit'))
  const limit = Math.min(Math.max(Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_LIMIT, 1), 60)
  const wantedDuration = Number(url.searchParams.get('duration'))
  const targetDuration = Number.isFinite(wantedDuration) && wantedDuration > 0 ? wantedDuration : 0
  const category = url.searchParams.get('category') === '1'
  const hub = url.searchParams.get('hub') === '1'
  try {
    sendJson(res, 200, { tracks: await searchYouTube(query, limit, targetDuration, category, hub) })
  } catch (error) {
    const message = error instanceof Error ? error.message.split('\n')[0] || 'Search failed' : 'Search failed'
    console.error('[music-api] search failed:', message)
    sendJson(res, 503, { error: 'Search temporarily unavailable' })
  }
}
