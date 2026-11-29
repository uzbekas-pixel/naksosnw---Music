import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@/styles/index.css'
import { initAudio } from '@/audio/init'
import { useLibrary } from '@/store/library'
import '@/store/settings' // hydrate + apply the saved theme/accent before first paint
import App from './App'

// Audio layer first, completely outside React: nothing here can be
// duplicated or torn down by StrictMode, re-renders or route changes.
initAudio()
void useLibrary.getState().load()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)