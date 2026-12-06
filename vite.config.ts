import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'node:path'
import { musicApi } from './server/musicApi.ts'
import { feedbackApi } from './server/feedbackApi.ts'


export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  plugins: [
    musicApi(),
    feedbackApi(),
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
        globIgnores: ['**/audio/**', '**/icons/app-icon.png'],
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
})