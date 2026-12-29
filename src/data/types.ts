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
  /** Provider artist identity (`deezer:…`, `itunes:…`) used to separate same-name artists. */
  artistId?: string
  /** Provider release timestamp (epoch ms) when the catalogue supplies one; never invented. */
  releaseDate?: number
  /**
   * Set on tracks queued deliberately as 30-second previews (the "30s Hits" mix). Only such a track
   * plays its `previewUrl` as-is; every other context resolves the full-length stream first (see
   * `services/discovery.resolveFullLength` and `store/player.ts`).
   */
  isShortPreview?: boolean
  /** Show / series name parsed from the raw upload title (Hub multi-part grouping). */
  series?: string
  /** Episode / part number parsed from the raw upload title (Hub multi-part grouping). */
  episode?: number
  /** Episode title with the series prefix and number removed (Hub display). */
  episodeTitle?: string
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
  // `wave` marks the queue that My Wave itself started; any other source is not the wave.
  | { type: 'library'; wave?: boolean }
  | { type: 'liked' }
  | { type: 'saved' }
  | { type: 'imported' }
  // `mixId` tags a queue started from a discovery/mood mix card: a stable, language-independent key
  // (e.g. `top.global`) that lets the card recognise its *own* queue regardless of the localized
  // title or the language hint baked into `query`. Two mixes can share a query, so the id — not the
  // display string — is what the card compares.
  | {
      type: 'search'
      query: string
      mixId?: string
      /** Language the curated section is pinned to, kept when Smart Autoplay extends the queue. */
      lang?: 'all' | 'uz' | 'ru' | 'en' | 'other'
      /** Theme keywords of the curated section, kept when Smart Autoplay extends the queue. */
      keywords?: string[]
      /** True when the queue came from a discovery/category card: continuation uses category search. */
      category?: boolean
    }
  | { type: 'album'; id: string }
  | { type: 'playlist'; id: string }
  | { type: 'smart'; id: string }
  | { type: 'artist'; name: string }
  // A queue started from the media hub (podcasts, audiobooks, cartoon songs). `category` names the
  // active tab so the source banner can show it in the current language.
  | { type: 'hub'; category: 'all' | 'podcasts' | 'audiobooks' | 'cartoons' }
  // A subset (liked / album / playlist / smart / search / artist) that ran out and flowed into the rest of
  // the library. Set automatically by the player store, never by a view.
  | { type: 'autoplay' }