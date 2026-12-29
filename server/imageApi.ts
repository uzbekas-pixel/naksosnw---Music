/**
 * Local dev / preview middleware for `/api/image`.
 *
 * Vercel serves the same route through `api/image.ts`; both share the handler in `api/_image.ts`,
 * so localhost and production load artwork through the same-origin relay.
 */

import type { ServerResponse } from 'node:http'
import type { Connect, Plugin } from 'vite'
import { handleImageRequest } from '../api/_image.ts'

const MOUNT = '/api/image'

export function imageApi(): Plugin {
  const attach = (middlewares: Connect.Server, where: string) => {
    middlewares.use(MOUNT, (req, res: ServerResponse) => {
      req.on('error', () => undefined)
      res.on('error', () => undefined)
      void handleImageRequest(req, res).catch(() => {
        if (!res.headersSent) {
          res.writeHead(200, { 'Content-Type': 'image/gif' })
          res.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64'))
        } else {
          res.end()
        }
      })
    })
    console.log(`[image-api] mounted at ${MOUNT} (${where})`)
  }
  return {
    name: 'monolith:image-api',
    configureServer(server) {
      attach(server.middlewares, 'dev')
    },
    configurePreviewServer(server) {
      attach(server.middlewares, 'preview')
    },
  }
}
