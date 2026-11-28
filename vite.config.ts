import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'node:path'

export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
  id: '/',
  name: 'Monolith',
  short_name: 'Monolith',
  description: 'Personal music player',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  background_color: '#0E0E10',
  theme_color: '#0E0E10',
  icons: [
    { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
},
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,json}'],
        navigateFallback: '/index.html',
        // Audio is intentionally NOT precached (large + Range requests).
        // Offline audio gets its own strategy in a later step.
        globIgnores: ['**/audio/**'],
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