import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { LibraryView } from '@/views/LibraryView'
import { LikedView } from '@/views/LikedView'
import { AlbumsView } from '@/views/AlbumsView'
import { AlbumDetailView } from '@/views/AlbumDetailView'
import { PlaylistDetailView } from '@/views/PlaylistDetailView'

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<LibraryView />} />
          <Route path="albums" element={<AlbumsView />} />
          <Route path="albums/:id" element={<AlbumDetailView />} />
          <Route path="playlists/:id" element={<PlaylistDetailView />} />
          <Route path="liked" element={<LikedView />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}