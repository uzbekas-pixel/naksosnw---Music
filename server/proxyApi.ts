/**
 * Local dev / preview middleware for `/api/proxy`.
 *
 * Vercel serves the same route through `api/proxy.ts`; both share the handler in `api/_proxy.ts`,
 * so localhost and production send provider lookups through the same-origin relay.
 */

import type { ServerResponse } from 'node:http'
import type { Connect, Plugin } from 'vite'
import { handleProxyRequest } from '../api/_proxy.ts'

const MOUNT = '/api/proxy'

export function proxyApi(): Plugin {
  const attach = (middlewares: Connect.Server, where: string) => {
    middlewares.use(MOUNT, (req, res: ServerResponse) => {
      // A navigating client can drop the socket mid-request; never let that crash the dev server.
      req.on('error', () => undefined)
      res.on('error', () => undefined)
      void handleProxyRequest(req, res).catch((error) => {
        console.error('[proxy-api] request failed:', error instanceof Error ? error.message : error)
        if (!res.headersSent) {
          res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ error: 'Proxy request failed' }))
        } else {
          res.end()
        }
      })
    })
    console.log(`[proxy-api] mounted at ${MOUNT} (${where})`)
  }
  return {
    name: 'monolith:proxy-api',
    configureServer(server) {
      attach(server.middlewares, 'dev')
    },
    configurePreviewServer(server) {
      attach(server.middlewares, 'preview')
    },
  }
}
