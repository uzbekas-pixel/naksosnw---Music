import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { BackdropLayer } from '@/components/shell/BackdropLayer'
import { SplashScreen } from '@/components/shell/SplashScreen'
import { AuthGate } from '@/components/auth/AuthGate'
import { NameOnboarding } from '@/components/auth/NameOnboarding'
import { useAuth } from '@/store/auth'
import { useIsAdmin } from '@/hooks/useIsAdmin'
import { HomeView } from '@/views/HomeView'
import { LikedView } from '@/views/LikedView'
import { AlbumsView } from '@/views/AlbumsView'
import { AlbumDetailView } from '@/views/AlbumDetailView'
import { ArtistView } from '@/views/ArtistView'
import { PlaylistDetailView } from '@/views/PlaylistDetailView'
import { MyPlaylistsView } from '@/views/MyPlaylistsView'
import { MyPlaylistView } from '@/views/MyPlaylistView'
import { SavedTracksView } from '@/views/SavedTracksView'
import { SmartPlaylistView } from '@/views/SmartPlaylistView'
import { SettingsView } from '@/views/SettingsView'
import { StatsView } from '@/views/StatsView'
import { AdminView } from '@/views/AdminView'

/**
 * Gate for `/admin`: the panel renders only for an authorised visitor (a local development host, or
 * an opted-in deployment whose account matches the admin allowlist). Everyone else is bounced to the
 * home view immediately, so a public user never even mounts the admin UI.
 */
function AdminRoute() {
  return useIsAdmin() ? <AdminView /> : <Navigate to="/" replace />
}

export default function App() {
  const available = useAuth((s) => s.available)
  const ready = useAuth((s) => s.ready)
  const userId = useAuth((s) => s.userId)
  const guest = useAuth((s) => s.guest)
  const needsName = useAuth((s) => s.needsName)

  // Until the initial session lookup resolves, hold the branded splash so neither the sign-in gate
  // nor the player flashes for the wrong audience. Once resolved, a configured cloud with no
  // session and no explicit "continue locally" choice locks the app behind the gate; local-only
  // mode (no Supabase) and guest mode both skip the gate.
  const gated = available && !userId && !guest

  return (
    <>
      <BackdropLayer />
      <SplashScreen hold={available && !ready} />
      {!ready ? null : gated ? (
        <AuthGate />
      ) : (
        <>
          <BrowserRouter>
            <Routes>
              <Route element={<AppShell />}>
                <Route index element={<HomeView />} />
                <Route path="albums" element={<AlbumsView />} />
                <Route path="albums/:id" element={<AlbumDetailView />} />
                <Route path="artists/:name" element={<ArtistView />} />
                <Route path="playlists/:id" element={<PlaylistDetailView />} />
                <Route path="liked" element={<LikedView />} />
                <Route path="*" element={<Navigate to="/" replace />} />
                <Route path="my-playlists" element={<MyPlaylistsView />} />
                <Route path="my-playlists/:id" element={<MyPlaylistView />} />
                <Route path="saved" element={<SavedTracksView />} />
                <Route path="smart/:id" element={<SmartPlaylistView />} />
                <Route path="settings" element={<SettingsView />} />
                <Route path="stats" element={<StatsView />} />
                {/* Host/account-guarded; unauthorised visitors are silently redirected home. */}
                <Route path="admin" element={<AdminRoute />} />
              </Route>
            </Routes>
          </BrowserRouter>
          {/* First-run prompt: shown over the app until the signed-in user picks a name. */}
          {needsName && <NameOnboarding />}
        </>
      )}
    </>
  )
}