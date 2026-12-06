import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@/styles/index.css'
import { initAudio } from '@/audio/init'
import { startCloudSync } from '@/services/cloudSync'
import { startLocalMigration } from '@/services/migrateLocalData'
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

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)