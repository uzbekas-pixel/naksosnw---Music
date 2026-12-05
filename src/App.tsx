import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { SplashScreen } from '@/components/shell/SplashScreen'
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

export default function App() {
  return (
    <>
      <SplashScreen />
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
          </Route>
        </Routes>
      </BrowserRouter>
    </>
  )
}