import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import '@/styles/index.css'
import { initAudio } from '@/audio/init'
import { startArtistOverridesSync } from '@/services/artistOverrides'
import { startCloudSync } from '@/services/cloudSync'
import { startLocalMigration } from '@/services/migrateLocalData'
import { startTrackOverridesSync } from '@/services/trackOverrides'
import { useAuth } from '@/store/auth'
import { useLibrary } from '@/store/library'
import '@/store/settings' // hydrate + apply the saved theme/accent before first paint
import App from './App'

// Audio layer first, completely outside React: nothing here can be
// duplicated or torn down by StrictMode, re-renders or route changes.
initAudio()
void useLibrary.getState().load()

// Restore the cloud session (if any) and begin syncing the library to it. The migration runs after
// sync so a first sign-in attaches any pre-account local library to the new user.
useAuth.getState().init()
startCloudSync()
startLocalMigration()
// Load the admin's shared artist edits (portrait / name / bio) so every user sees them.
startArtistOverridesSync()
// Load the admin's shared track edits (title / artist / cover / hidden / featured) for every user.
startTrackOverridesSync()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Keep returning visitors on the latest build: when a deploy lands, the freshly built worker skips
// the waiting phase and claims open clients, and this registration reloads the page so the new
// hashed CSS/JS is picked up at once — no manual "Clear site data" in DevTools.
registerSW({ immediate: true })