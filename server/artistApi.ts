/**
 * Local dev / preview middleware for the artist endpoints (`/api/artist-image`, `/api/artist-search`).
 *
 * Vercel serves the same routes through `api/artist-image.ts` and `api/artist-search.ts`, and both
 * share the handlers in `api/_artist.ts`, so localhost and production behave the same.
 */

import type { ServerResponse } from 'node:http'
import type { Connect, Plugin } from 'vite'
import { handleArtistImageRequest, handleArtistSearchRequest } from '../api/_artist.ts'

const IMAGE_MOUNT = '/api/artist-image'
const SEARCH_MOUNT = '/api/artist-search'

function mount(
  middlewares: Connect.Server,
  path: string,
  handle: (req: Parameters<typeof handleArtistImageRequest>[0], res: ServerResponse) => Promise<void>,
  where: string,
) {
  middlewares.use(path, (req, res: ServerResponse) => {
    // A navigating client can drop the socket mid-request; never let that crash the dev server.
    req.on('error', () => undefined)
    res.on('error', () => undefined)
    void handle(req, res).catch((error) => {
      console.error('[artist-api] request failed:', error instanceof Error ? error.message : error)
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
        res.end(JSON.stringify({ error: 'Artist lookup failed' }))
      } else {
        res.end()
      }
    })
  })
  console.log(`[artist-api] mounted at ${path} (${where})`)
}

export function artistApi(): Plugin {
  const attach = (middlewares: Connect.Server, where: string) => {
    mount(middlewares, IMAGE_MOUNT, handleArtistImageRequest, where)
    mount(middlewares, SEARCH_MOUNT, handleArtistSearchRequest, where)
  }
  return {
    name: 'monolith:artist-api',
    configureServer(server) {
      attach(server.middlewares, 'dev')
    },
    configurePreviewServer(server) {
      attach(server.middlewares, 'preview')
    },
  }
}
