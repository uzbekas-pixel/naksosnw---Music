import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { BackdropLayer } from '@/components/shell/BackdropLayer'
import { SplashScreen } from '@/components/shell/SplashScreen'
import { AdminRoute } from '@/components/admin/AdminRoute'
import { ChatGate } from '@/components/chat/ChatGate'
import { ChatSyncBridge } from '@/components/chat/ChatSyncBridge'
import { TextInputContextMenu } from '@/components/ui/TextInputContextMenu'
import { AuthGate } from '@/components/auth/AuthGate'
import { NameOnboarding } from '@/components/auth/NameOnboarding'
import { useAuth } from '@/store/auth'
import { LikedView } from '@/views/LikedView'
import { HistoryView } from '@/views/HistoryView'
import { AlbumsView } from '@/views/AlbumsView'
import { AlbumDetailView } from '@/views/AlbumDetailView'
import { ArtistView } from '@/views/ArtistView'
import { PlaylistDetailView } from '@/views/PlaylistDetailView'
import { MyPlaylistsView } from '@/views/MyPlaylistsView'
import { MyPlaylistView } from '@/views/MyPlaylistView'
import { ImportedView } from '@/views/ImportedView'
import { SavedTracksView } from '@/views/SavedTracksView'
import { SmartPlaylistView } from '@/views/SmartPlaylistView'
// Views load on demand, keeping the entry chunk below the 500 kB build limit.
const HomeView = lazy(() => import('@/views/HomeView').then((m) => ({ default: m.HomeView })))
const SettingsView = lazy(() => import('@/views/SettingsView').then((m) => ({ default: m.SettingsView })))
const StatsView = lazy(() => import('@/views/StatsView').then((m) => ({ default: m.StatsView })))
const HubView = lazy(() => import('@/views/HubView').then((m) => ({ default: m.HubView })))
const ProfileView = lazy(() => import('@/views/ProfileView').then((m) => ({ default: m.ProfileView })))
const PremiumView = lazy(() => import('@/views/PremiumView').then((m) => ({ default: m.PremiumView })))
const SearchView = lazy(() => import('@/views/SearchView').then((m) => ({ default: m.SearchView })))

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
      <TextInputContextMenu />
      <SplashScreen hold={available && !ready} />
      {!ready ? null : gated ? (
        <AuthGate />
      ) : (
        <>
          <ChatSyncBridge />
          <BrowserRouter>
            <Suspense fallback={null}>
              <Routes>
              <Route element={<AppShell />}>
                <Route index element={<HomeView />} />
                <Route path="search" element={<SearchView />} />
                <Route path="albums" element={<AlbumsView />} />
                <Route path="albums/:id" element={<AlbumDetailView />} />
                <Route path="artists/:name" element={<ArtistView />} />
                <Route path="playlists/:id" element={<PlaylistDetailView />} />
                <Route path="liked" element={<LikedView />} />
                <Route path="history" element={<HistoryView />} />
                <Route path="*" element={<Navigate to="/" replace />} />
                <Route path="my-playlists" element={<MyPlaylistsView />} />
                <Route path="my-playlists/:id" element={<MyPlaylistView />} />
                <Route path="imported" element={<ImportedView />} />
                <Route path="saved" element={<SavedTracksView />} />
                <Route path="smart/:id" element={<SmartPlaylistView />} />
                <Route path="settings" element={<SettingsView />} />
                <Route path="stats" element={<StatsView />} />
                <Route path="hub" element={<HubView />} />
                <Route path="profile" element={<ProfileView />} />
                <Route path="premium" element={<PremiumView />} />
                <Route path="chat" element={<ChatGate />} />
                <Route path="admin" element={<AdminRoute />} />
              </Route>
              </Routes>
            </Suspense>
          </BrowserRouter>
          {/* First-run prompt: shown over the app until the signed-in user picks a name. */}
          {needsName && <NameOnboarding />}
        </>
      )}
    </>
  )
}