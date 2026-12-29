/**
 * `GET /api/artist-search?q=<query>` — server-side Deezer + iTunes artist search for the picker.
 *
 * Same-origin replacement for the browser's cross-origin provider fetches / JSONP scripts.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { handleArtistSearchRequest } from './_artist.ts'

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleArtistSearchRequest(req, res)
}
