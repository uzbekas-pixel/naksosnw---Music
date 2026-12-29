import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'node:path'
import { musicApi } from './server/musicApi.ts'
import { feedbackApi } from './server/feedbackApi.ts'
import { artistApi } from './server/artistApi.ts'
import { proxyApi } from './server/proxyApi.ts'
import { imageApi } from './server/imageApi.ts'
import { telegramWebhookApi } from './server/telegramWebhookApi.ts'


export default defineConfig(({ mode }) => {
  // Vite only forwards VITE_* to the client. Load the whole .env into process.env so the server
  // middleware (server/*.ts) can read server-only secrets like FEEDBACK_TELEGRAM_* on dev/preview.
  // Vercel injects the same vars into process.env natively, so this bridge is local-only; the
  // client still receives only VITE_-prefixed values, so no secret reaches the bundle.
  Object.assign(process.env, loadEnv(mode, import.meta.dirname, ''))

  return {
    resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
    build: {
      // Split the large framework / cloud SDKs into stable vendor chunks so the app entry stays
      // below the 500 kB warning threshold and repeat visits reuse cached chunks.
      rolldownOptions: {
        output: {
          manualChunks(id) {
            // Keep the large three-language dictionary in its own cacheable chunk.
            if (id.includes('/src/lib/i18n')) return 'i18n'
            if (!id.includes('node_modules')) return
            if (id.includes('@supabase')) return 'supabase'
            if (id.includes('react-router')) return 'router'
            if (id.includes('react-dom') || id.includes('/react/') || id.includes('/scheduler/')) return 'react'
            if (id.includes('zustand')) return 'zustand'
            return 'vendor'
          },
        },
      },
    },
    plugins: [
      musicApi(),
      artistApi(),
      proxyApi(),
      imageApi(),
      feedbackApi(),
      telegramWebhookApi(),
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        manifest: {
          id: '/',
          name: 'naksosnw - Music',
          short_name: 'naksosnw - Music',
          description: 'Personal music player',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'any',
          lang: 'en',
          categories: ['music', 'entertainment'],
          // Deep dark app surface, so the Android/iOS launch frame is seamless — no gray box.
          background_color: '#09090b',
          theme_color: '#09090b',
          icons: [
            { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
            { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,woff2,json}'],
          navigateFallback: '/index.html',
          // Cache-busting: a new build's worker activates without waiting for every tab to close,
          // seizes control of open clients, and drops the previous precache — so a redeploy replaces
          // the stale CSS/JS immediately instead of lingering until a manual DevTools "Clear site data".
          skipWaiting: true,
          clientsClaim: true,
          cleanupOutdatedCaches: true,
          // Audio is intentionally NOT precached (large + Range requests).
          // Offline audio gets its own strategy in a later step.
          // app-icon.png is the large master kept only for re-exports; the sized variants ship instead.
          // The Admin Panel chunk is fetched only after /admin access is granted, never precached.
          globIgnores: ['**/audio/**', '**/icons/app-icon.png', '**/assets/AdminView-*.js'],
          runtimeCaching: [
            {
              urlPattern: ({ request }) => request.destination === 'image',
              handler: 'CacheFirst',
              options: { cacheName: 'artwork', expiration: { maxEntries: 200 } },
            },
          ],
        },
      }),
    ],
  }
})