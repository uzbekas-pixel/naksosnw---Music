/**
 * `GET /api/music/video?id=<videoId>` — metadata for a single video.
 *
 * Mirrors the Vite middleware route so the browser's `backendVideo` (used by `resolveYouTube`)
 * works unchanged on Vercel.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { preflight, requestUrl, sendJson, videoInfo } from './_providers.ts'
import { VIDEO_ID } from '../../src/services/youtubeFilter.ts'

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (preflight(req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed' })
    return
  }

  const id = requestUrl(req).searchParams.get('id') ?? ''
  if (!VIDEO_ID.test(id)) {
    sendJson(res, 400, { error: 'Invalid video id' })
    return
  }

  try {
    const track = await videoInfo(id)
    if (!track) sendJson(res, 502, { error: 'Video not found' })
    else sendJson(res, 200, track)
  } catch {
    sendJson(res, 502, { error: 'Video lookup failed' })
  }
}
