/**
 * `GET /api/music/resolve?q=<pasted link>` — turn a pasted link into playable tracks.
 *
 * This is the production (Vercel) counterpart of the browser's `resolveImport` fast path: the link
 * is parsed and resolved server-side against the public Invidious / Piped pool, so a `youtube.com`
 * or `youtu.be` import never hits a browser CORS block or a dead instance. Each YouTube track is
 * emitted as a `yt-<videoId>` row whose `src` is the same-origin `/api/music/stream` proxy — the
 * audio element therefore only ever talks to this deployment. A direct audio link is returned as-is.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  DEFAULT_LIMIT,
  MOUNT,
  isDirectAudioUrl,
  linkTitle,
  linkTrackId,
  preflight,
  requestUrl,
  searchYouTube,
  sendJson,
  videoInfo,
  youtubePlaylist,
  type ApiTrack,
  type ResolvedImportPayload,
  type ResolvedTrackPayload,
} from './_providers.ts'
import {
  isYouTubeUrl,
  youtubePlaylistId,
  youtubeSearchQuery,
  youtubeVideoId,
} from '../../src/services/youtubeFilter.ts'

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (preflight(req, res)) return
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendJson(res, 405, { error: 'Method not allowed' })
    return
  }

  const params = requestUrl(req).searchParams
  const input = params.get('q')?.trim()
  if (!input) {
    sendJson(res, 400, { error: 'Missing q' })
    return
  }
  // A pasted link is short; cap the query so a huge value cannot burn resolves or memory.
  if (input.length > 2048) {
    sendJson(res, 400, { error: 'Query is too long' })
    return
  }
  const lang = (params.get('lang') ?? '').toLowerCase().slice(0, 8)

  try {
    const payload = await resolve(input, lang)
    if (!payload || payload.tracks.length === 0) sendJson(res, 404, { error: 'Nothing playable found' })
    else sendJson(res, 200, payload)
  } catch {
    sendJson(res, 502, { error: 'Resolve failed' })
  }
}

/** A resolved backend track -> the wire row, pinned to the same-origin stream proxy. */
function toResolved(track: ApiTrack): ResolvedTrackPayload {
  return {
    id: `yt-${track.videoId}`,
    title: track.title,
    artist: track.artist,
    src: `${MOUNT}/stream?id=${track.videoId}`,
    artwork: track.thumbnail,
    duration: track.duration,
    online: true,
  }
}

/** Localized fallback artist label for a pasted direct audio link. */
const DIRECT_LINK_LABELS: Record<string, string> = {
  en: 'Direct link',
  uz: 'To‘g‘ridan-to‘g‘ri havola',
  ru: 'Прямая ссылка',
}

/** A direct audio link needs no lookup — it is playable exactly as pasted. */
function directAudio(url: string, lang = 'en'): ResolvedImportPayload {
  const title = linkTitle(url)
  const label = DIRECT_LINK_LABELS[lang] ?? DIRECT_LINK_LABELS.en
  return {
    name: title,
    tracks: [{ id: linkTrackId(url), title, artist: label, src: url, online: true }],
  }
}

/**
 * Resolve a pasted link into tracks. A single video id always wins over the playlist / mix it may be
 * attached to; otherwise a `list=` link becomes the playlist, a search-results link is run back
 * through the search, and a direct audio file link is handed back untouched.
 */
async function resolve(input: string, lang = 'en'): Promise<ResolvedImportPayload | null> {
  if (isDirectAudioUrl(input)) return directAudio(input, lang)
  if (!isYouTubeUrl(input)) return null

  const videoId = youtubeVideoId(input)
  if (videoId) {
    const track = await videoInfo(videoId)
    return track ? { name: track.title, tracks: [toResolved(track)] } : null
  }

  const listId = youtubePlaylistId(input)
  if (listId) {
    const playlist = await youtubePlaylist(listId)
    return playlist ? { name: playlist.name, tracks: playlist.tracks.map(toResolved) } : null
  }

  const term = youtubeSearchQuery(input)
  if (!term) return null
  const tracks = (await searchYouTube(term, DEFAULT_LIMIT)).map(toResolved)
  return tracks.length > 0 ? { name: term, tracks } : null
}
