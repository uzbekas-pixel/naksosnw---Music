import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import '@/styles/index.css'
import { initAudio } from '@/audio/init'
import { isPlaybackWanted } from '@/audio/playbackIntent'
import { startCloudSync } from '@/services/cloudSync'
import { startGlobalOverrides } from '@/services/globalOverrides'
import { startPromosSync } from '@/store/promos'
import { useAuth } from '@/store/auth'
import { useLibrary } from '@/store/library'
import { startOverridePropagation } from '@/store/overridePropagation'
import { isPlaybackActive, usePlayer } from '@/store/player'
import '@/store/settings' // hydrate + apply the saved theme/accent before first paint
import { ErrorBoundary } from '@/components/shell/ErrorBoundary'
import App from './App'

// Audio layer first, completely outside React: nothing here can be
// duplicated or torn down by StrictMode, re-renders or route changes.
// Dev only: a service worker left over from an earlier preview/build on the same origin can
// serve stale CSS/JS on localhost:5173. Remove it so every reload shows the current source.
if (import.meta.env.DEV && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((reg) => void reg.unregister()))
  if ('caches' in window) void caches.keys().then((keys) => keys.forEach((key) => void caches.delete(key)))
}

initAudio()
startOverridePropagation()
void useLibrary.getState().load()

// Restore the cloud session (if any) and begin syncing the library to it. Guest data stays in its
// own storage scope and is never merged into a signed-in account.
useAuth.getState().init()
startCloudSync()
startGlobalOverrides()
startPromosSync()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

// Keep returning visitors on the latest build without cutting off active playback. When a new
// service worker is ready, the reload is deferred while audio is playing and applied as soon as
// playback stops (the restored queue snapshot resumes at the same track and position).
let pendingUpdate = false
let updateSW: ((reloadPage?: boolean) => Promise<void>) | undefined

const applyUpdateWhenSafe = () => {
  if (!pendingUpdate || !updateSW) return
  // Never reload while any source is playing or playback is armed (including a temporary OS pause
  // in the background): a reload would stop the music. Only apply the update after a deliberate stop.
  if (isPlaybackActive() || isPlaybackWanted()) return
  pendingUpdate = false
  void updateSW(true)
}

updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    pendingUpdate = true
    applyUpdateWhenSafe()
  },
})

usePlayer.subscribe((state, prev) => {
  if (!pendingUpdate) return
  if (state.status !== prev.status || state.loading !== prev.loading) applyUpdateWhenSafe()
})
