/**
 * `GET /api/artist-image?name=<artist>` — server-side Deezer artist portrait lookup.
 *
 * Same-origin replacement for the browser's cross-origin Deezer fetch / JSONP script. Works with the
 * Vite middleware in development and as a Vercel Serverless Function in production.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { handleArtistImageRequest } from './_artist.ts'

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleArtistImageRequest(req, res)
}
