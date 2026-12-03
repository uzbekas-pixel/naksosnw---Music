export interface Track {
  id: string
  title: string
  artist: string
  albumId?: string        // references Album.id
  trackNumber?: number    // order inside the album
  duration?: number       // seconds, optional hint; the engine reports the real value
  src: string             // "/audio/x.mp3" or "https://<bucket>.r2.dev/x.mp3"
  artwork?: string        // falls back to the album artwork

  // Local-only fields (not in the library JSON)
  local?: boolean
  addedAt?: number
  /** Discovered track streamed from a public metadata API (its `src` is a remote preview URL). */
  online?: boolean
}

// An album does NOT list its tracks. Tracks point to the album (single source of truth).
export interface Album {
  id: string
  title: string
  artist: string
  year?: number
  artwork?: string
}

// A playlist is hand-curated and ordered, so it does list track ids.
export interface Playlist {
  id: string
  name: string
  description?: string
  artwork?: string
  trackIds: string[]
}

export interface Library {
  version: 2
  tracks: Track[]
  albums: Album[]
  playlists: Playlist[]
}

export type RepeatMode = 'off' | 'all' | 'one'
export type PlayStatus = 'idle' | 'playing' | 'paused' | 'error'

// Where the current queue came from (for highlighting / "playing from ...")
export type QueueContext =
  | { type: 'library' }
  | { type: 'liked' }
  | { type: 'saved' }
  | { type: 'search'; query: string }
  | { type: 'album'; id: string }
  | { type: 'playlist'; id: string }
  | { type: 'smart'; id: string }
  | { type: 'artist'; name: string }
  // A subset (liked / album / playlist / smart / search / artist) that ran out and flowed into the rest of
  // the library. Set automatically by the player store, never by a view.
  | { type: 'autoplay' }