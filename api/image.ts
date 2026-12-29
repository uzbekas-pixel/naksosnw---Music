/**
 * `GET /api/image?url=<encoded http(s) image URL>` — same-origin artwork relay with a transparent
 * placeholder on failure.
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import { handleImageRequest } from './_image.ts'

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await handleImageRequest(req, res)
}
