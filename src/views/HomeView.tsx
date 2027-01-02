import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { CloseIcon, HeartIcon, ListIcon, MicIcon, NoteIcon, PauseIcon, PlayIcon, ShuffleIcon } from '@/components/icons'
import {
  CoffeeIcon,
  FlameIcon,
  GamepadIcon,
  GlobeIcon,
  GuitarIcon,
  HeadphonesIcon,
  MoonIcon,
  UserIcon,
  ZapIcon,
} from '@/components/icons-extra'
import { onScopeChange, readScopedRaw, writeScopedRaw } from '@/lib/accountScope'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { Toast, ToastViewport } from '@/components/ui/Toast'
import { Artwork } from '@/components/player/Artwork'
import { ArtistLikeButton } from '@/components/artist/ArtistLikeButton'
import { MeshAura } from '@/components/player/MeshAura'
import type { Track } from '@/data/types'
import { useArtistImage } from '@/hooks/useArtistImage'
import { useArtistMusicVideos } from '@/hooks/useMusicVideos'
import { MusicVideoRow } from '@/components/video/MusicVideoRow'
import { STARTER_ARTISTS } from '@/data/starterArtists'
import { useArtworkPalette } from '@/hooks/useArtworkPalette'
import { useNearViewport } from '@/hooks/useNearViewport'
import { useWaveScene } from '@/hooks/useWaveScene'
import { hueOfColor } from '@/lib/dominantColors'
import { artistHref, artistKey, parseArtists } from '@/lib/artists'
import { tCount, useT, type TKey } from '@/lib/i18n'
import { presentTrackIds } from '@/lib/playlists'
import { isCuratedTrack, curateTracks } from '@/services/curation'
import { resolveArtwork } from '@/services/defaultCovers'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'
import { usableArtwork } from '@/services/trackArtwork'
import { searchNewReleases, searchOnline, searchPreviews } from '@/services/discovery'
import {
  fetchRecommendations,
  peekRecommendations,
  recommendationSeedArtists,
  recommendationSeedKey,
} from '@/services/recommendations'
import { startMyWave } from '@/services/myWave'
import { clipsDeferredUntilTap, subscribeDataSaver } from '@/services/dataSaver'
import { resolveDiscoverySection, type DiscoverySectionPlan } from '@/services/discoverySections'
import { normalizeArtist, trackIdentityKey } from '@/services/trackMetadata'
import {
  blendByLanguage,
  detectLanguage,
  matchesLanguage,
  trackKey,
  trackMatchesKeywords,
  type LanguageFilter,
  type TrackLanguage,
} from '@/services/trackLanguage'
import { useArtistOnboarding } from '@/store/artistOnboarding'
import { useArtistOverrides } from '@/store/artistOverrides'
import { useHistory } from '@/store/history'
import { useIsLiked, useLikedTracks, useLikes } from '@/store/likes'
import { useLikedArtists } from '@/store/artistLikes'
import { useSearchHistory } from '@/store/searchHistory'
import { useLibrary } from '@/store/library'
import { useLocalTracks } from '@/store/localTracks'
import { useOnlineTracks } from '@/store/onlineTracks'
import { usePlayer } from '@/store/player'
import { useSettings } from '@/store/settings'
import { useStats } from '@/store/stats'
import { useTrackWave } from '@/store/trackWave'
import { useUi } from '@/store/ui'
import { useUserPlaylists } from '@/store/userPlaylists'

/** Stable empty list, so PlaylistCover's store selector keeps a stable reference. */
const NO_TRACK_IDS: string[] = []

/**
 * Strict cross-shelf dedupe: a track (by id or canonical artist+title family) can appear in only
 * one Home shelf at a time. Each shelf claims its tracks in render order; lower shelves skip any
 * key already claimed by another shelf, and duplicates inside one shelf are dropped too.
 */
type ShelfClaim = (shelf: string, tracks: Track[]) => Track[]
const ShelfDedupeContext = createContext<ShelfClaim>((_, tracks) => {
  const seenIds = new Set<string>()
  const seenSongs = new Set<string>()
  const out: Track[] = []
  for (const track of tracks) {
    const song = trackIdentityKey(track.artist, track.title)
    if (seenIds.has(track.id) || seenSongs.has(song)) continue
    seenIds.add(track.id)
    seenSongs.add(song)
    out.push(track)
  }
  return out
})

function useShelfTracks(shelf: string, tracks: Track[]): Track[] {
  const claim = useContext(ShelfDedupeContext)
  return useMemo(() => claim(shelf, tracks), [claim, shelf, tracks])
}

/** A quiet uppercase section label with an optional subtitle and "See all" link, shared by home shelves. */
function SectionHeading({ title, to, hint }: { title: string; to?: string; hint?: string }) {
  const t = useT()
  const location = useLocation()
  return (
    <div className="mb-3 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-sm font-medium uppercase tracking-wider text-dim">{title}</h2>
        {hint && <p className="mt-0.5 truncate text-xs text-dim/80">{hint}</p>}
      </div>
      {to && (
        <Link to={to} state={{ from: location.pathname }} className="shrink-0 text-xs text-dim transition-colors hover:text-accent">
          {t('section.seeAll')}
        </Link>
      )}
    </div>
  )
}

/**
 * Angles light rays fanned out from the bottom centre of the Smart Wave hero. Each ray uses its
 * own angle, hue offset and stretch gain, so a beat spreads the fan unevenly like stage light.
 */
const WAVE_BEAMS = [
  { left: '22%', angle: '-40deg', hue: -30, gain: 0.82, width: '9%', delay: '0s' },
  { left: '35%', angle: '-24deg', hue: -8, gain: 0.96, width: '11%', delay: '-3s' },
  { left: '50%', angle: '-6deg', hue: 22, gain: 1.1, width: '13%', delay: '-6s' },
  { left: '64%', angle: '10deg', hue: 52, gain: 1.02, width: '12%', delay: '-9s' },
  { left: '78%', angle: '26deg', hue: 24, gain: 0.94, width: '10%', delay: '-5s' },
  { left: '90%', angle: '42deg', hue: -22, gain: 0.84, width: '8%', delay: '-8s' },
] as const

/** The hero: a Smart Wave player card that doubles as an interactive now-playing panel. */
function SmartWaveCard({ onMessage }: { onMessage: (text: string) => void }) {
  const t = useT()
  const current = usePlayer((s) => s.current)
  const status = usePlayer((s) => s.status)
  const context = usePlayer((s) => s.context)
  const tracks = useLibrary((s) => s.tracks)
  const selectedArtists = useArtistOnboarding((s) => s.selected)
  const likedTracks = useLikedTracks()
  const historyCount = useHistory((s) => s.entries.length)
  const searchCount = useSearchHistory((s) => s.entries.length)
  const openNowPlaying = useUi((s) => s.openNowPlaying)
  const waveActive = useTrackWave((s) => s.active)
  const [starting, setStarting] = useState(false)

  const playing = status === 'playing'
  const albums = useLibrary((s) => s.albumsById)
  const accent = useSettings((s) => s.accent)
  // The hero light scene follows the current cover's dominant hue, falling back to a stable
  // track-specific palette when the cover cannot be read, so it never sits on one static tint.
  const artworkSrc = resolveArtwork(
    current?.artwork ?? (current?.albumId ? albums[current.albumId]?.artwork : undefined),
    accent,
  )
  const seed = current ? `${current.albumId ?? current.title}|${current.artist}` : 'monolith'
  const palette = useArtworkPalette(artworkSrc, seed, accent)
  const heroHue = hueOfColor(palette[0])
  const heroRef = useWaveScene(playing, heroHue)
  // Next to Play/Pause: a search query shows a clean × that exits the search context back to the
  // user's wave; the short hits mix and the wave keep their own pill label.
  const searchQuery = context?.type === 'search' ? context.query.trim() : ''
  const shortMixActive = context?.type === 'search' && context.mixId === SHORT_HITS_MIX_ID
  const searchContextActive = searchQuery.length > 0 && !shortMixActive
  const pillLabel = shortMixActive ? t('home.shortHits') : t('home.wavePill')
  const PillIcon = shortMixActive ? ZapIcon : ShuffleIcon
  // Both the search clear button and the My Wave pill re-anchor playback to the user's own wave.
  const exitSearch = () => {
    void startWave()
  }
  const startWave = async () => {
    if (starting) return
    const hasCandidates = tracks.length > 0 || likedTracks.length > 0 || historyCount > 0 || searchCount > 0
    // Empty library, no history and no picks yet: open Artist Onboarding instead of failing silently.
    if (!hasCandidates && selectedArtists.length === 0) {
      useArtistOnboarding.getState().openOnboarding({ launch: true })
      return
    }
    setStarting(true)
    try {
      const result = await startMyWave()
      if (result === 'aborted') return
      if (result === 'empty') {
        if (selectedArtists.length > 0) onMessage(t('onboarding.seedError'))
        else if (tracks.length === 0) useArtistOnboarding.getState().openOnboarding({ launch: true })
      }
    } finally {
      setStarting(false)
    }
  }

  return (
    <section
      ref={heroRef}
      aria-label={t('home.wave')}
      className="wave-hero group/hero relative overflow-visible px-1 py-6 sm:px-2 sm:py-8"
    >
      {/* Reactive light scene: hue-shifting plumes and a fan of light rays that stretch with the
          music energy. `useWaveScene` writes the --wave-* variables; CSS renders the light. All
          decorative and non-interactive. */}
      <div aria-hidden="true" className="wave-scene pointer-events-none absolute -inset-x-16 -inset-y-16 sm:-inset-x-24 sm:-inset-y-20">
        <div className="wave-plume wave-plume-1" />
        <div className="wave-plume wave-plume-2" />
        <div className="wave-plume wave-plume-3" />
        {WAVE_BEAMS.map((beam, index) => (
          <div
            key={index}
            className="wave-beam-wrap"
            style={
              {
                '--beam-left': beam.left,
                '--beam-angle': beam.angle,
                '--beam-hue': String((heroHue + (beam.hue - 196) + 360) % 360),
                '--beam-gain': String(beam.gain),
                '--beam-width': beam.width,
                animationDelay: beam.delay,
              } as CSSProperties
            }
          >
            <div className="wave-beam" />
          </div>
        ))}
        <div className="wave-ring absolute right-[8%] top-[18%] h-56 w-56 sm:h-72 sm:w-72" />
        <div className="wave-ring absolute bottom-[10%] left-[10%] h-40 w-40 [animation-delay:-6s] sm:h-52 sm:w-52" />
      </div>

      <div className="relative">
        {current ? (
          <>
            {/* Cover, title and artist are one target: tapping any of them expands the full player. */}
            <button
              type="button"
              onClick={openNowPlaying}
              aria-label={t('player.openNowPlaying')}
              className="group/track mt-5 flex w-full cursor-pointer items-center gap-4 rounded-xl p-2 text-left transition-colors duration-200 hover:bg-fg/[0.05]"
            >
              <Artwork
                track={current}
                className="h-20 w-20 shrink-0 rounded-lg shadow-[0_14px_34px_-10px_rgba(0,0,0,0.8)] ring-1 ring-white/15 sm:h-24 sm:w-24"
              />
              <span className="min-w-0 flex-1">
                <span className="block font-mono text-[10px] uppercase tracking-[0.2em] text-dim">
                  {t('home.nowPlaying')}
                </span>
                <span className="mt-1 block truncate text-lg font-semibold tracking-tight text-fg sm:text-xl">
                  {current.title}
                </span>
                <span className="block truncate text-sm text-dim">{current.artist}</span>
              </span>
            </button>
            {/* Clean hero controls: the wave / search-query pill beside one Play/Pause button.
                Progress and skip controls stay in the persistent player bar. */}
            <div className="mt-5 flex min-w-0 items-center justify-center gap-2.5">
              {searchContextActive ? (
                <button
                  type="button"
                  onClick={exitSearch}
                  aria-label={t('home.clearSearch')}
                  title={t('home.clearSearch')}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line/70 bg-fg/[0.05] text-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-sm transition-colors duration-150 hover:border-accent/50 hover:bg-fg/[0.09] hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transition-none"
                >
                  <CloseIcon size={18} />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void startWave()}
                  disabled={starting}
                  aria-label={t('home.wavePill')}
                  title={t('home.wavePill')}
                  className={`inline-flex h-11 min-w-0 max-w-[calc(100vw-9rem)] items-center gap-2 rounded-full border px-4 text-xs font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-sm transition-colors duration-150 hover:border-accent/50 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:opacity-60 motion-reduce:transition-none ${
                    waveActive
                      ? 'border-accent/50 bg-accent/12 text-accent'
                      : 'border-line/70 bg-fg/[0.05] text-fg'
                  }`}
                >
                  <PillIcon size={14} className="shrink-0 text-accent" />
                  <span className="truncate">{pillLabel}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => usePlayer.getState().togglePlay()}
                aria-label={playing ? t('action.pause') : t('action.play')}
                title={playing ? t('action.pause') : t('action.play')}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-on-accent shadow-[0_8px_22px_-10px_color-mix(in_srgb,var(--color-accent)_70%,transparent)] transition-transform duration-100 hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transition-none"
              >
                {playing ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center px-1 py-4 text-center sm:py-6">
            <h2 className="text-balance text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
              {t('home.wave')}
            </h2>
            <p className="mt-2.5 max-w-sm text-sm leading-relaxed text-dim">
              {tracks.length === 0
                ? selectedArtists.length > 0
                  ? t('onboarding.waveSeedHint', { names: selectedArtists.slice(0, 3).join(', ') })
                  : t('onboarding.waveEmptyHint')
                : t('home.waveHint')}
            </p>
            <button
              type="button"
              disabled={starting}
              aria-busy={starting}
              onClick={() => void startWave()}
              className="wave-cta mt-6 inline-flex h-12 shrink-0 items-center gap-2 rounded-full bg-accent px-6 text-sm font-semibold text-on-accent transition-transform duration-100 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:opacity-60 motion-reduce:transition-none"
            >
              {starting ? (
                <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-on-accent/30 border-t-on-accent motion-reduce:animate-none" />
              ) : (
                <ShuffleIcon size={16} className="shrink-0" />
              )}
              <span className="leading-none">{starting ? t('onboarding.preparing') : t('home.start')}</span>
            </button>
            {selectedArtists.length > 0 && (
              <button
                type="button"
                onClick={() => useArtistOnboarding.getState().openOnboarding({ launch: false })}
                className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-line/70 bg-fg/[0.04] px-3.5 py-1.5 text-xs text-dim backdrop-blur-sm transition-colors duration-200 hover:border-accent/40 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transition-none"
              >
                {t('onboarding.editArtists')}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

/** Horizontal shelf of albums, so the home screen still works for discovery. */
function AlbumRow() {
  const t = useT()
  const location = useLocation()
  const albums = useLibrary((s) => s.albums)
  if (albums.length === 0) return null

  return (
    <section>
      <SectionHeading title={t('home.albums')} to="/albums" />
      <ul data-no-swipe className="flex gap-3 overflow-x-auto pb-3">
        {albums.map((album) => (
          <li key={album.id} className="w-36 shrink-0 sm:w-40">
            <Link to={`/albums/${album.id}`} state={{ from: location.pathname }} className="group block">
              <PlaylistCover trackIds={NO_TRACK_IDS} name={album.title} artwork={album.artwork} className="aspect-square w-full" />
              <p className="mt-2.5 truncate text-sm text-fg transition-colors group-hover:text-accent">{album.title}</p>
              <p className="truncate text-xs text-dim">{album.artist}</p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Horizontal shelf of the user's own playlists — a direct entry point to the music they saved. */
function PlaylistRow() {
  const t = useT()
  const location = useLocation()
  const playlists = useUserPlaylists((s) => s.playlists)
  const tracksById = useLibrary((s) => s.tracksById)
  if (playlists.length === 0) return null

  return (
    <section>
      <SectionHeading title={t('home.playlists')} to="/my-playlists" />
      <ul data-no-swipe className="flex gap-3 overflow-x-auto pb-3">
        {playlists.slice(0, 12).map((p) => (
          <li key={p.id} className="w-36 shrink-0 sm:w-40">
            <Link to={`/my-playlists/${p.id}`} state={{ from: location.pathname }} className="group block">
              <PlaylistCover trackIds={p.trackIds} name={p.name} artwork={p.artwork} className="aspect-square w-full" />
              <p className="mt-2.5 truncate text-sm text-fg transition-colors group-hover:text-accent">{p.name}</p>
              <p className="tnum font-mono text-xs text-dim">{tCount('count.track', presentTrackIds(p.trackIds, tracksById).length)}</p>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Deterministic 0–359 hue per artist, so photo-less covers stay colourful yet stable across renders. */
function hueFrom(name: string): number {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0
  return h % 360
}

/**
 * Circular artist portrait: a manual / shared photo first, then an automatically fetched free-catalog
 * portrait, otherwise a colourful gradient disc bearing the artist's initial (or a music glyph).
 */
function ArtistAvatar({ name }: { name: string }) {
  const { src: photo, onError } = useArtistImage(name)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  if (photo && failedSrc !== photo) {
    return (
      <img
        src={photo}
        alt=""
        draggable={false}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => {
          setFailedSrc(photo)
          onError()
        }}
        className="h-full w-full object-cover object-[center_20%]"
      />
    )
  }

  const hue = hueFrom(name)
  const initial = name.trim().charAt(0).toLocaleUpperCase()
  return (
    <span
      aria-hidden="true"
      className="grid h-full w-full place-items-center text-xl font-semibold text-white/90"
      style={{
        backgroundImage: `linear-gradient(135deg, hsl(${hue} 48% 34%), hsl(${(hue + 48) % 360} 42% 16%))`,
      }}
    >
      {initial || <UserIcon size={20} />}
    </span>
  )
}

/** How many artist cards the shelf shows. */
const TOP_ARTISTS = 4

/** One artist aggregated across the library: how many tracks they credit, how much the user has
 *  actually played them, and the single track shown on the pill. */
interface ArtistEntry {
  name: string
  /** Known tracks this artist is credited on (a collaboration counts for every name in it). */
  count: number
  /** Total plays across every known track by this artist, from all sources. */
  plays: number
  /** The artist's most-played track, featured on the pill. */
  track: Track
  /** Plays of `track`, shown as the pill's subtitle. */
  trackPlays: number
  /** When the artist or featured track was last played, used as a tie-breaker. */
  lastPlayedAt: number
  trackLastPlayedAt: number
}

/**
 * Ordering used when the user has no listening history yet. Rather than every listener seeing the
 * same fixed names, artists are round-robined across languages (so Uzbek, Russian, English and other
 * acts all surface) and, within a language, the most-credited act leads — a diverse, library-derived
 * shelf instead of one static global list.
 */
function diverseArtists(artists: ArtistEntry[]): ArtistEntry[] {
  const groups = new Map<TrackLanguage, ArtistEntry[]>()
  for (const artist of artists) {
    const lang = detectLanguage(artist.track)
    const bucket = groups.get(lang)
    if (bucket) bucket.push(artist)
    else groups.set(lang, [artist])
  }
  const buckets = [...groups.values()]
  for (const bucket of buckets) bucket.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  const ordered: ArtistEntry[] = []
  for (let i = 0; ordered.length < artists.length; i++) {
    for (const bucket of buckets) if (i < bucket.length) ordered.push(bucket[i])
  }
  return ordered
}

/** Small square cover for the quick-access cards; a broken image falls back to the icon chip. */
function QuickCover({ src, stacked = false }: { src: string; stacked?: boolean }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  if (failedSrc === src) return null
  return (
    <span aria-hidden="true" className="relative block h-9 w-9 shrink-0">
      {stacked && (
        <>
          <span className="absolute inset-0 translate-x-1 translate-y-0.5 rotate-3 rounded-lg border border-line bg-raised-2 shadow-[0_4px_10px_-6px_rgba(0,0,0,0.8)]" />
          <span className="absolute inset-0 translate-x-0.5 rotate-1 rounded-lg border border-line/80 bg-raised-2/80" />
        </>
      )}
      <span className="relative block h-9 w-9 overflow-hidden rounded-lg border border-line bg-raised">
        <img
          src={imageSrc(src)}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover object-center"
          onLoad={(event) => {
            if (isProxyFailure(event.currentTarget, src)) setFailedSrc(src)
          }}
          onError={() => setFailedSrc(src)}
        />
      </span>
    </span>
  )
}

/**
 * Two compact quick-access cards (Liked and History) placed just before New Releases. They use the
 * app's own obsidian/charcoal surface, subtle border and accent icon chip; a two-column grid keeps
 * both labels readable on 360–430 px phones without truncating the titles. When the list has a real
 * cover, the chip shows it instead of the icon: the newest liked track for Liked, and the newest
 * played track with a small stacked-card layer behind it for History. Empty lists keep the icons.
 */
function QuickAccessRow() {
  const t = useT()
  const location = useLocation()
  const liked = useLikedTracks()
  const likedArtists = useLikedArtists()
  const historyEntries = useHistory((s) => s.entries)
  const likedHint = `${tCount('count.track', liked.length)} · ${tCount('count.artist', likedArtists.length)}`
  const historyHint = t('home.historyHint')
  const likedCover = usableArtwork(liked[0]?.artwork)
  const latestHistoryTrack = historyEntries.length > 0 ? historyEntries[historyEntries.length - 1]?.track : undefined
  const historyCover = usableArtwork(latestHistoryTrack?.artwork)
  const cardClass =
    'group flex min-h-[4.5rem] min-w-0 items-center gap-3 rounded-xl border border-line/80 bg-raised/65 p-3 text-left text-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-sm transition-[border-color,background-color] duration-200 hover:border-accent/45 hover:bg-raised-2/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transition-none'
  const iconClass =
    'grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-accent/20 bg-accent/10 text-accent transition-colors duration-200 group-hover:border-accent/40 motion-reduce:transition-none'
  const text = (label: string, sub: string) => (
    <span className="min-w-0 flex-1">
      <span className="block text-xs font-semibold leading-tight text-fg">{label}</span>
      <span className="mt-1 block text-[11px] leading-snug text-dim">{sub}</span>
    </span>
  )

  return (
    <section aria-label={t('home.quickAccess')}>
      <ul className="grid max-w-md grid-cols-2 gap-3">
        <li className="min-w-0">
          <Link
            to="/liked"
            state={{ from: location.pathname }}
            aria-label={`${t('home.liked')} — ${likedHint}`}
            title={`${t('home.liked')} — ${likedHint}`}
            className={`${cardClass} h-full w-full`}
          >
            {likedCover ? (
              <QuickCover src={likedCover} />
            ) : (
              <span aria-hidden="true" className={iconClass}>
                <HeartIcon size={17} />
              </span>
            )}
            {text(t('home.liked'), likedHint)}
          </Link>
        </li>
        <li className="min-w-0">
          <Link
            to="/history"
            state={{ from: location.pathname }}
            aria-label={`${t('home.history')} — ${historyHint}`}
            title={`${t('home.history')} — ${historyHint}`}
            className={`${cardClass} h-full w-full`}
          >
            {historyCover ? (
              <QuickCover src={historyCover} stacked />
            ) : (
              <span aria-hidden="true" className={iconClass}>
                <ListIcon size={17} />
              </span>
            )}
            {text(t('home.history'), historyHint)}
          </Link>
        </li>
      </ul>
    </section>
  )
}

/** One recommendation card: tap to play the row, quick-like saves + likes the track. */
function RecommendationCard({
  track,
  index,
  queue,
  onToggleLike,
}: {
  track: Track
  index: number
  queue: Track[]
  onToggleLike: (track: Track) => void
}) {
  const t = useT()
  const currentId = usePlayer((s) => s.current?.id ?? null)
  const playing = usePlayer((s) => s.status === 'playing')
  const liked = useIsLiked(track.id)
  const isCurrent = currentId === track.id
  const showPause = isCurrent && playing
  const actionLabel = showPause ? t('action.pause') : t('action.play')

  const play = () => {
    const player = usePlayer.getState()
    if (player.current?.id === track.id) player.togglePlay()
    else player.playQueue(queue, index, { type: 'search', query: 'for you', mixId: 'home.recommended' })
  }

  return (
    <li className="w-36 shrink-0 snap-start sm:w-40">
      <div
        className={`group relative flex h-full flex-col overflow-hidden rounded-2xl border bg-raised/75 transition-[border-color,background-color] duration-200 hover:bg-raised-2/85 ${
          isCurrent ? 'border-accent/50' : 'border-line/60'
        }`}
      >
        <div className="relative aspect-square w-full overflow-hidden bg-raised">
          <Artwork track={track} className="h-full w-full rounded-none" />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/70 to-transparent"
          />
          <button
            type="button"
            onClick={play}
            aria-label={`${actionLabel}: ${track.title} — ${track.artist}`}
            aria-pressed={showPause}
            title={`${actionLabel}: ${track.title} — ${track.artist}`}
            className="absolute bottom-2 right-2 grid h-9 w-9 place-items-center rounded-full bg-accent/90 text-on-accent shadow-[0_6px_16px_-6px_rgba(0,0,0,0.65)] ring-1 ring-line transition duration-150 hover:scale-[1.04] hover:bg-accent active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 motion-reduce:transition-none motion-reduce:hover:scale-100"
          >
            {showPause ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation()
              onToggleLike(track)
            }}
            aria-label={liked ? t('action.unlike') : t('action.like')}
            aria-pressed={liked}
            title={liked ? t('action.unlike') : t('action.like')}
            className={`absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full border border-line bg-black/45 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
              liked ? 'text-accent' : 'text-white/85 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100'
            }`}
          >
            <HeartIcon size={15} filled={liked} />
          </button>
        </div>
        <div className="min-w-0 flex-1 px-3 pb-3 pt-2.5">
          <p className={`truncate text-[13px] font-semibold ${isCurrent ? 'text-accent' : 'text-fg'}`}>
            {track.title}
          </p>
          <p className="truncate text-[11px] text-dim">{track.artist}</p>
        </div>
      </div>
    </li>
  )
}

/**
 * Personalized shelf below New Releases: seeds come from likes, recent history and top artists;
 * the lookup only starts when the shelf nears the viewport, shows light skeletons while loading,
 * and reuses the cached pool on later visits.
 */
function RecommendationsSection() {
  const t = useT()
  const liked = useLikedTracks()
  const historyEntries = useHistory((s) => s.entries)
  const artistPlays = useStats((s) => s.artists)
  const libraryTracks = useLibrary((s) => s.tracks)
  const { ref, near } = useNearViewport<HTMLDivElement>('420px 0px')
  const [result, setResult] = useState<{ key: string; tracks: Track[] } | null>(null)

  const seeds = useMemo(() => {
    const recent = historyEntries
      .slice(-16)
      .reverse()
      .map((entry) => entry.track)
    const topArtists = Object.entries(artistPlays)
      .map(([name, plays]) => ({ name, plays }))
      .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name))
      .slice(0, 8)
    return recommendationSeedArtists({ liked, recent, topArtists, library: libraryTracks })
  }, [liked, historyEntries, artistPlays, libraryTracks])

  const seedKey = useMemo(() => recommendationSeedKey(seeds), [seeds])
  const cached = useMemo(() => (seedKey ? peekRecommendations(seedKey) : null), [seedKey])
  const exclude = useMemo(() => {
    const list: Track[] = [...libraryTracks, ...liked]
    for (const entry of historyEntries) list.push(entry.track)
    return list
  }, [libraryTracks, liked, historyEntries])

  useEffect(() => {
    if (!near || !seedKey) return
    if (cached || result?.key === seedKey) return
    const controller = new AbortController()
    let alive = true
    void fetchRecommendations(seeds, exclude, controller.signal)
      .then((tracks) => {
        if (alive && !controller.signal.aborted) setResult({ key: seedKey, tracks })
      })
      .catch(() => {
        if (alive && !controller.signal.aborted) setResult({ key: seedKey, tracks: [] })
      })
    return () => {
      alive = false
      controller.abort()
    }
  }, [near, seedKey, seeds, exclude, cached, result])

  const tracks = cached ?? (result?.key === seedKey ? result.tracks : null)
  // Strict cross-shelf dedupe: never show a track another Home shelf already shows.
  const visibleTracks = useShelfTracks('recommendations', tracks ?? [])

  if (seeds.length === 0) return null
  if (!near) return <div ref={ref} aria-hidden="true" className="h-px" />

  if (tracks === null) {
    // While the lookup runs, the shelf claims no tracks yet.
    return (
      <section ref={ref} aria-label={t('home.recommended')} aria-busy="true">
        <SectionHeading title={t('home.recommended')} />
        <ul
          data-no-swipe
          aria-hidden="true"
          className="flex gap-3 overflow-x-auto pb-3"
        >
          {[0, 1, 2, 3, 4, 5].map((key) => (
            <li key={key} className="w-36 shrink-0 sm:w-40">
              <span className="block aspect-square w-full animate-pulse rounded-2xl bg-raised motion-reduce:animate-none" />
              <span className="mt-2.5 block h-3 w-3/4 animate-pulse rounded-full bg-raised motion-reduce:animate-none" />
              <span className="mt-1.5 block h-2.5 w-1/2 animate-pulse rounded-full bg-raised motion-reduce:animate-none" />
            </li>
          ))}
        </ul>
        <span className="sr-only">{t('common.loading')}</span>
      </section>
    )
  }

  if (visibleTracks.length === 0) return null

  const toggleLike = (track: Track) => {
    const likes = useLikes.getState()
    if (track.id in likes.likedAt) {
      likes.toggle(track.id)
      return
    }
    if (!useLibrary.getState().tracksById[track.id]) useOnlineTracks.getState().add([track])
    likes.toggle(track.id)
  }

  return (
    <section ref={ref} aria-label={t('home.recommended')}>
      <SectionHeading title={t('home.recommended')} />
      <ul
        data-no-swipe
        className="flex snap-x gap-3 overflow-x-auto pb-3"
      >
        {visibleTracks.map((track, index) => (
          <RecommendationCard
            key={track.id}
            track={track}
            index={index}
            queue={visibleTracks}
            onToggleLike={toggleLike}
          />
        ))}
      </ul>
    </section>
  )
}

/**
 * New Releases shelf: real iTunes Search rows ordered by their actual `releaseDate`, preferring the
 * user's selected / most-played / liked / recently played artists and falling back to other recent
 * catalogue releases only when no preferred artist has dated tracks. Defers its lookup until the
 * shelf nears the viewport, and hides itself when no dated tracks are available.
 */
function NewReleasesSection() {
  const t = useT()
  const liked = useLikedTracks()
  const historyEntries = useHistory((s) => s.entries)
  const libraryTracks = useLibrary((s) => s.tracks)
  const selected = useArtistOnboarding((s) => s.selected)
  const artistPlays = useStats((s) => s.artists)
  const currentId = usePlayer((s) => s.current?.id ?? null)
  const playing = usePlayer((s) => s.status === 'playing')
  const { ref: nearRef, near } = useNearViewport<HTMLDivElement>('400px 0px')
  const [releases, setReleases] = useState<Track[] | null>(null)
  // Periodic + visibility refresh keeps the shelf current as new releases appear during a
  // long-lived session, instead of freezing on the first fetched list.
  const [releaseTick, setReleaseTick] = useState(0)
  useEffect(() => {
    const bump = () => setReleaseTick((value) => value + 1)
    const timer = window.setInterval(bump, 30 * 60 * 1000)
    const onVisible = () => {
      if (document.visibilityState === 'visible') bump()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const preferredArtists = useMemo(() => {
    const scores = new Map<string, { name: string; score: number }>()
    const add = (raw: string, weight: number) => {
      if (weight <= 0) return
      for (const name of parseArtists(raw)) {
        const key = artistKey(name)
        if (!key) continue
        const current = scores.get(key)
        if (current) current.score += weight
        else scores.set(key, { name, score: weight })
      }
    }
    selected.forEach((name, index) => add(name, 12 - index))
    for (const [name, plays] of Object.entries(artistPlays)) add(name, Math.min(10, plays))
    liked.slice(0, 8).forEach((track) => add(track.artist, 3))
    for (const entry of historyEntries.slice(-12)) add(entry.track.artist, 2)
    if (scores.size === 0) {
      const counts = new Map<string, { name: string; count: number }>()
      for (const track of libraryTracks) {
        for (const name of parseArtists(track.artist)) {
          const key = artistKey(name)
          const existing = counts.get(key)
          if (existing) existing.count += 1
          else counts.set(key, { name, count: 1 })
        }
      }
      for (const entry of [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 4)) {
        add(entry.name, entry.count)
      }
    }
    return [...scores.values()]
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
      .slice(0, 4)
      .map((entry) => entry.name)
  }, [selected, artistPlays, liked, historyEntries, libraryTracks])

  useEffect(() => {
    if (!near) return
    const controller = new AbortController()
    let active = true
    searchNewReleases(preferredArtists, 10, controller.signal)
      .then((result) => {
        if (active) setReleases(result)
      })
      .catch(() => {
        if (active) setReleases([])
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [near, preferredArtists, releaseTick])

  // Only deduplicate inside the shelf itself. Library/history matches must not empty New Releases.
  const freshReleases = useMemo(() => {
    if (!releases) return []
    const seenIds = new Set<string>()
    const seenSongs = new Set<string>()
    return releases.filter((track) => {
      const song = trackIdentityKey(track.artist, track.title)
      if (seenIds.has(track.id) || seenSongs.has(song)) return false
      seenIds.add(track.id)
      seenSongs.add(song)
      return true
    })
  }, [releases])
  // Strict cross-shelf dedupe; also clears this shelf's claim while loading or empty.
  const visibleReleases = useShelfTracks('new-releases', freshReleases)

  if (!near) return <div ref={nearRef} aria-hidden="true" className="h-px" />
  if (visibleReleases.length === 0) return null

  return (
    <section aria-label={t('home.newReleases')}>
      <SectionHeading title={t('home.newReleases')} hint={t('home.newReleasesHint')} />
      <ul
        data-no-swipe
        className="flex gap-3 overflow-x-auto pb-2"
      >
        {visibleReleases.map((track, index) => {
          const isCurrent = currentId === track.id
          const showPause = isCurrent && playing
          const releaseLabel =
            typeof track.releaseDate === 'number' && Number.isFinite(track.releaseDate)
              ? new Date(track.releaseDate).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })
              : null
          const subtitle = releaseLabel ? `${track.artist} · ${releaseLabel}` : track.artist
          const actionLabel = showPause ? t('action.pause') : t('action.play')
          const playTrack = () => {
            const player = usePlayer.getState()
            if (player.current?.id === track.id) player.togglePlay()
            else player.playQueue(visibleReleases, index, { type: 'search', query: 'new music releases', mixId: 'home.new-releases' })
          }
          const eqActive = isCurrent && playing
          return (
            <li key={track.id} className="w-40 shrink-0 sm:w-44">
              <div
                title={`${track.title} — ${subtitle}`}
                className={`group relative flex h-full flex-col overflow-hidden rounded-[1.3rem] border bg-raised/55 shadow-[0_12px_30px_-22px_rgba(0,0,0,0.9)] backdrop-blur-md transition-[border-color,background-color,box-shadow,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:border-accent/25 hover:bg-raised-2/70 hover:shadow-[0_18px_36px_-24px_rgba(0,0,0,0.95)] motion-reduce:transform-none motion-reduce:transition-none ${
                  isCurrent
                    ? 'border-accent/35 bg-raised-2/75 shadow-[0_16px_34px_-24px_rgba(0,0,0,0.95),0_0_0_1px_rgba(255,255,255,0.04)]'
                    : 'border-line/50'
                }`}
              >
                <div className="p-1.5 pb-0">
                  <div className="relative aspect-square w-full overflow-hidden rounded-[0.95rem] bg-raised">
                    <Artwork
                      track={track}
                      className="h-full w-full rounded-none transition-transform duration-[520ms] ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.03] motion-reduce:transform-none motion-reduce:transition-none"
                    />
                    {/* Soft top sheen and bottom scrim so controls and badges blend with the cover. */}
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-0 h-2/5 bg-gradient-to-b from-white/[0.06] via-white/[0.015] to-transparent opacity-0 transition-opacity duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:opacity-100 motion-reduce:transition-none"
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-black/75 via-black/25 to-transparent"
                    />
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-2.5 left-2.5 flex h-7 items-end gap-[2px] rounded-full border border-line bg-black/40 px-2 py-1.5 shadow-[0_2px_8px_rgba(0,0,0,0.25)] backdrop-blur-md"
                    >
                      {[5, 9, 4, 11, 7].map((height, bar) => (
                        <span
                          key={bar}
                          className={`w-[2px] origin-bottom rounded-full ${eqActive ? 'animate-eq-soft bg-accent/90 motion-reduce:animate-none' : 'bg-accent/55'}`}
                          style={{
                            height,
                            ...(eqActive
                              ? {
                                  animationDelay: `${bar * 120}ms`,
                                  animationDuration: `${850 + (bar % 3) * 170}ms`,
                                }
                              : {}),
                          }}
                        />
                      ))}
                    </span>
                    <button
                      type="button"
                      onClick={playTrack}
                      aria-label={`${actionLabel}: ${track.title} — ${track.artist}`}
                      aria-pressed={showPause}
                      title={`${actionLabel}: ${track.title} — ${track.artist}`}
                      className={`absolute bottom-2.5 right-2.5 grid h-9 w-9 place-items-center rounded-full text-on-accent shadow-[0_4px_12px_-5px_rgba(0,0,0,0.65)] ring-1 ring-line transition-[transform,filter,box-shadow,background-color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:scale-[1.04] hover:brightness-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 focus-visible:ring-offset-2 focus-visible:ring-offset-raised motion-reduce:transition-none motion-reduce:hover:scale-100 motion-reduce:active:scale-100 ${
                        isCurrent ? 'bg-accent' : 'bg-accent/85 hover:bg-accent'
                      }`}
                    >
                      {showPause ? <PauseIcon size={15} /> : <PlayIcon size={15} />}
                    </button>
                  </div>
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-1 px-3 pb-3 pt-2.5">
                  <p
                    className={`line-clamp-2 text-[13px] font-semibold leading-snug tracking-[-0.01em] transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                      isCurrent ? 'text-accent' : 'text-fg group-hover:text-accent'
                    }`}
                  >
                    {track.title}
                  </p>
                  <p className="line-clamp-2 text-[11px] leading-relaxed text-dim/90">{subtitle}</p>
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/**
 * Horizontal shelf of the artists the current user listens to most. Engagement is aggregated across
 * every known track regardless of source: the library (local files, saved online tracks, catalogue),
 * the persisted listening stats, and the session/search history. A featured credit counts for every
 * artist in it, so collaborations surface both names. Each card's glass pill shows and plays that
 * artist's most-listened track, with a language-diverse library fallback when no play data exists.
 */
function TopArtistsRow() {
  const t = useT()
  const location = useLocation()
  const tracks = useLibrary((s) => s.tracks)
  const overrides = useArtistOverrides((s) => s.artistOverrides)
  const playCounts = useStats((s) => s.tracks)
  const historyEntries = useHistory((s) => s.entries)
  const searchHistory = useSearchHistory((s) => s.entries)
  const currentId = usePlayer((s) => s.current?.id ?? null)
  const playing = usePlayer((s) => s.status === 'playing')

  const artists = useMemo(() => {
    // Resolve playable track objects from every known source, so streamed online tracks that were
    // never saved into the library still appear in the artist shelf.
    const candidates = new Map<string, Track>()
    for (const track of tracks) candidates.set(track.id, track)
    for (const entry of historyEntries) {
      if (!candidates.has(entry.track.id)) candidates.set(entry.track.id, entry.track)
    }
    for (const track of searchHistory) {
      if (!candidates.has(track.id)) candidates.set(track.id, track)
    }

    // Session play weight and last-played time, used when persisted stats are missing or partial.
    const sessionPlays = new Map<string, number>()
    const sessionLast = new Map<string, number>()
    for (const entry of historyEntries) {
      const id = entry.track.id
      sessionPlays.set(id, (sessionPlays.get(id) ?? 0) + 1)
      const previous = sessionLast.get(id) ?? 0
      if (entry.playedAt > previous) sessionLast.set(id, entry.playedAt)
    }

    const byKey = new Map<string, ArtistEntry>()
    for (const track of candidates.values()) {
      const stat = playCounts[track.id]
      const persistedPlays = stat?.plays ?? 0
      const trackPlays = persistedPlays > 0 ? persistedPlays : (sessionPlays.get(track.id) ?? 0)
      const lastPlayedAt = Math.max(stat?.lastPlayedAt ?? 0, sessionLast.get(track.id) ?? 0)
      for (const name of parseArtists(track.artist)) {
        const key = artistKey(name)
        const entry = byKey.get(key)
        if (!entry) {
          byKey.set(key, {
            name,
            count: 1,
            plays: trackPlays,
            track,
            trackPlays,
            lastPlayedAt,
            trackLastPlayedAt: lastPlayedAt,
          })
          continue
        }
        entry.count += 1
        entry.plays += trackPlays
        if (lastPlayedAt > entry.lastPlayedAt) entry.lastPlayedAt = lastPlayedAt
        // Feature the artist's most-listened track; ties go to the most recently played one.
        const morePlayed = trackPlays > entry.trackPlays
        const tieBreak =
          trackPlays === entry.trackPlays && trackPlays > 0 && lastPlayedAt > entry.trackLastPlayedAt
        if (morePlayed || tieBreak) {
          entry.track = track
          entry.trackPlays = trackPlays
          entry.trackLastPlayedAt = lastPlayedAt
        }
      }
    }
    const list = [...byKey.values()]
    if (list.some((artist) => artist.plays > 0)) {
      return list
        .sort((a, b) => b.plays - a.plays || b.count - a.count || a.name.localeCompare(b.name))
        .slice(0, TOP_ARTISTS)
    }
    return diverseArtists(list).slice(0, TOP_ARTISTS)
  }, [tracks, playCounts, historyEntries, searchHistory])

  if (artists.length === 0) return null

  return (
    <section aria-label={t('home.artists')}>
      <SectionHeading title={t('home.artists')} />
      <ul
        data-no-swipe
        className="flex snap-x items-start gap-4 overflow-x-auto pb-3"
      >
        {artists.map((a) => {
          const artistOverride = overrides[artistKey(a.name)]
          const displayName = artistOverride?.displayName ?? a.name
          const isCurrent = currentId === a.track.id
          const showPause = isCurrent && playing
          const actionLabel = showPause ? t('action.pause') : t('action.play')
          const subtitle = a.trackPlays > 0 ? tCount('count.play', a.trackPlays) : t('home.topTrack')
          // Play this exact track: toggle when it is already the current one, otherwise start a
          // one-track artist queue that flows into the rest of the library when it ends.
          const playTrack = () => {
            const player = usePlayer.getState()
            if (player.current?.id === a.track.id) player.togglePlay()
            else player.playQueue([a.track], 0, { type: 'artist', name: a.name })
          }
          return (
            <li key={artistKey(a.name)} className="w-60 shrink-0 sm:w-72">
              <div className="relative flex flex-col items-center">
                <Link
                  to={artistHref(a.name)}
                  state={{ from: location.pathname }}
                  aria-label={displayName}
                  title={displayName}
                  className="relative block h-44 w-44 overflow-hidden rounded-full border border-line bg-raised shadow-[0_18px_36px_-24px_rgba(0,0,0,0.9)] transition-[border-color,box-shadow,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-[var(--shadow-float)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transform-none motion-reduce:transition-none sm:h-48 sm:w-48"
                >
                  <ArtistAvatar name={a.name} />
                  {/* Bottom vignette so the overlaid name always stays legible. */}
                  <span className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
                  <span className="pointer-events-none absolute inset-x-0 bottom-7 truncate px-4 text-center text-base font-bold text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.7)]">
                    {displayName}
                  </span>
                </Link>

                <ArtistLikeButton
                  name={a.name}
                  tone="surface"
                  compact
                  size={14}
                  className="absolute right-0 top-2 z-20"
                />

                {/* Glass track pill, overlapping the portrait's lower edge. */}
                <button
                  type="button"
                  onClick={playTrack}
                  aria-label={`${actionLabel}: ${a.track.title} — ${displayName}`}
                  aria-pressed={showPause}
                  title={`${actionLabel}: ${a.track.title} — ${displayName}`}
                  className={`glass group/pill relative z-10 -mt-5 flex w-full min-w-0 items-center gap-3 rounded-xl p-2.5 text-left transition-[border-color,background-color,box-shadow,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] hover:border-accent/40 hover:bg-raised-2/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transition-none ${
                    isCurrent ? 'border-accent/45' : ''
                  }`}
                >
                  <Artwork track={a.track} className="h-11 w-11 shrink-0 rounded-lg" />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-sm font-semibold ${isCurrent ? 'text-accent' : 'text-fg'}`}>
                      {a.track.title}
                    </span>
                    <span className="block truncate text-xs text-dim">{subtitle}</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent text-on-accent shadow-[0_6px_16px_-6px_rgba(0,0,0,0.6)] transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/pill:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
                  >
                    {showPause ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
                  </span>
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/* -------------------------------- Mood & Genre quick chips --------------------------------- */

/** Props shared by every icon component used inside the mood / mix shelves. */
type ChipIcon = ComponentType<{ size?: number; className?: string; strokeWidth?: number }>

/* ---------------------------------------- Discovery waves -------------------------------------- */

/** The categories behind the "More discoveries" filter tabs. */
type DiscoverCategory = 'top' | 'genre' | 'mood' | 'activity' | 'language'

interface DiscoverTab {
  id: DiscoverCategory
  labelKey: TKey
}

/** The category tabs above the wide wave cards in the "More discoveries" section. */
const DISCOVER_TABS: readonly DiscoverTab[] = [
  { id: 'top', labelKey: 'discover.tab.top' },
  { id: 'genre', labelKey: 'discover.tab.genre' },
  { id: 'mood', labelKey: 'discover.tab.mood' },
  { id: 'activity', labelKey: 'discover.tab.activity' },
  { id: 'language', labelKey: 'discover.tab.language' },
]

/**
 * One discovery impulse: the icon and gradient hue that dress its card, the localized label, the
 * online search query and the library keywords that feed it, and the language it is pinned to.
 * "all" blends every language; the rest narrow the wave to Uzbek, Russian or English.
 */
interface DiscoveryWave {
  id: string
  Icon: ChipIcon
  labelKey: TKey
  query: string
  keywords: string[]
  lang: LanguageFilter
  /** Deterministic gradient hue, so every wave card reads as its own mood. */
  hue: number
}

/** The wide horizontal wave cards swapped in by the category tabs. */
const DISCOVER_WAVES: Record<DiscoverCategory, readonly DiscoveryWave[]> = {
  top: [
    { id: 'top.global', Icon: GlobeIcon, labelKey: 'discover.globalTop', query: 'top world hits', keywords: [], lang: 'all', hue: 32 },
    { id: 'top.uz', Icon: FlameIcon, labelKey: 'discover.uzTop', query: 'uzbek pop hits', keywords: [], lang: 'uz', hue: 150 },
    { id: 'top.ru', Icon: FlameIcon, labelKey: 'discover.ruTop', query: 'russian pop hits', keywords: [], lang: 'ru', hue: 210 },
    { id: 'top.en', Icon: FlameIcon, labelKey: 'discover.enTop', query: 'top english songs', keywords: [], lang: 'en', hue: 320 },
    { id: 'top.editorial', Icon: NoteIcon, labelKey: 'discover.editorial', query: 'editor picks new music', keywords: ['editorial', 'new music', 'fresh'], lang: 'all', hue: 44 },
    { id: 'top.trending', Icon: FlameIcon, labelKey: 'discover.trending', query: 'trending songs right now', keywords: ['trending', 'viral'], lang: 'all', hue: 345 },
    { id: 'top.seasonal', Icon: MoonIcon, labelKey: 'discover.seasonal', query: 'seasonal hits', keywords: ['seasonal', 'holiday'], lang: 'all', hue: 175 },
    { id: 'top.hiphopPop', Icon: MicIcon, labelKey: 'discover.hiphopPop', query: 'world hip hop pop hits', keywords: ['hip hop', 'pop'], lang: 'all', hue: 264 },
  ],
  genre: [
    { id: 'genre.pop', Icon: HeadphonesIcon, labelKey: 'mood.pop', query: 'pop music hits', keywords: ['pop', 'dance pop', 'synth pop'], lang: 'all', hue: 300 },
    { id: 'genre.rock', Icon: GuitarIcon, labelKey: 'mood.rock', query: 'rock music', keywords: ['rock', 'metal', 'punk', 'indie'], lang: 'all', hue: 0 },
    { id: 'genre.rap', Icon: MicIcon, labelKey: 'mood.rap', query: 'rap hip hop music', keywords: ['rap', 'hip hop', 'hiphop', 'trap'], lang: 'all', hue: 264 },
    { id: 'genre.acoustic', Icon: GuitarIcon, labelKey: 'discover.acoustic', query: 'acoustic indie folk songs', keywords: ['acoustic', 'indie', 'folk'], lang: 'all', hue: 95 },
    { id: 'genre.electronic', Icon: ZapIcon, labelKey: 'discover.electronicBeats', query: 'electronic dance edm beats', keywords: ['electronic', 'edm', 'house', 'techno'], lang: 'all', hue: 190 },
    { id: 'genre.classics', Icon: NoteIcon, labelKey: 'discover.classics', query: 'classic retro hits', keywords: ['classic', 'retro', 'oldies'], lang: 'all', hue: 40 },
    { id: 'genre.jazz', Icon: NoteIcon, labelKey: 'genre.jazz', query: 'jazz music', keywords: ['jazz', 'blues', 'soul', 'swing'], lang: 'all', hue: 44 },
  ],
  mood: [
    { id: 'mood.romance', Icon: HeartIcon, labelKey: 'mood.romance', query: 'romantic love songs', keywords: ['love', 'romance', 'romantic', 'sevgi', 'muhabbat'], lang: 'all', hue: 340 },
    { id: 'mood.soul', Icon: CoffeeIcon, labelKey: 'discover.soul', query: 'soul r&b songs', keywords: ['soul', 'r&b', 'rnb'], lang: 'all', hue: 270 },
  ],
  activity: [
    { id: 'activity.gaming', Icon: GamepadIcon, labelKey: 'mood.gaming', query: 'gaming music beats', keywords: ['gaming', 'game', 'arcade', 'phonk'], lang: 'all', hue: 280 },
    { id: 'activity.party', Icon: HeadphonesIcon, labelKey: 'mood.party', query: 'party dance hits', keywords: ['party', 'dance', 'club', 'remix'], lang: 'all', hue: 48 },
  ],
  language: [
    { id: 'language.uz', Icon: GlobeIcon, labelKey: 'lang.uz', query: 'uzbek songs hits', keywords: [], lang: 'uz', hue: 150 },
    { id: 'language.ru', Icon: GlobeIcon, labelKey: 'lang.ru', query: 'russian songs hits', keywords: [], lang: 'ru', hue: 210 },
    { id: 'language.en', Icon: GlobeIcon, labelKey: 'lang.en', query: 'english songs hits', keywords: [], lang: 'en', hue: 320 },
  ],
}

/**
 * Waves used only by the "Picks for the moment" cards, so those six cards never duplicate a
 * "More discoveries" card. Every card id here must exist in this list (or DISCOVER_WAVES),
 * otherwise the card is skipped and the shelf would render only one leftover card.
 */
const MOMENT_ONLY_WAVES: readonly DiscoveryWave[] = [
  { id: 'activity.study', Icon: CoffeeIcon, labelKey: 'home.moments.focus', query: 'study focus instrumental music', keywords: ['study', 'focus', 'instrumental', 'piano', 'ambient'], lang: 'all', hue: 200 },
  { id: 'mood.night', Icon: MoonIcon, labelKey: 'home.moments.evening', query: 'late night chill music', keywords: ['night', 'late', 'midnight', 'moon'], lang: 'all', hue: 235 },
  { id: 'activity.road', Icon: GlobeIcon, labelKey: 'home.moments.road', query: 'road trip driving songs', keywords: ['road', 'drive', 'trip', 'travel'], lang: 'all', hue: 200 },
  { id: 'activity.workout', Icon: FlameIcon, labelKey: 'home.moments.workout', query: 'workout gym motivation music', keywords: ['workout', 'gym', 'motivation', 'training'], lang: 'all', hue: 12 },
  { id: 'mood.chill', Icon: HeadphonesIcon, labelKey: 'home.moments.chill', query: 'chill lo-fi music', keywords: ['chill', 'lo-fi', 'lofi', 'relax', 'calm'], lang: 'all', hue: 170 },
  { id: 'mood.energetic', Icon: ZapIcon, labelKey: 'home.moments.energy', query: 'energetic upbeat dance music', keywords: ['energetic', 'upbeat', 'dance', 'party'], lang: 'all', hue: 20 },
]

/** Flat lookup so quick-launch cards can address any discovery wave by its stable id. */
const WAVE_BY_ID = new Map<string, DiscoveryWave>(
  [...Object.values(DISCOVER_WAVES).flat(), ...MOMENT_ONLY_WAVES].map((wave) => [wave.id, wave]),
)

/** Six quick-launch "picks for the moment" cards, each wired to a real discovery wave. */
const MOMENT_CARDS: readonly {
  id: string
  waveId: string
  labelKey: TKey
  hintKey: TKey
  Icon: ChipIcon
}[] = [
  { id: 'focus', waveId: 'activity.study', labelKey: 'home.moments.focus', hintKey: 'home.moments.focusHint', Icon: CoffeeIcon },
  { id: 'evening', waveId: 'mood.night', labelKey: 'home.moments.evening', hintKey: 'home.moments.eveningHint', Icon: MoonIcon },
  { id: 'road', waveId: 'activity.road', labelKey: 'home.moments.road', hintKey: 'home.moments.roadHint', Icon: GlobeIcon },
  { id: 'workout', waveId: 'activity.workout', labelKey: 'home.moments.workout', hintKey: 'home.moments.workoutHint', Icon: FlameIcon },
  { id: 'chill', waveId: 'mood.chill', labelKey: 'home.moments.chill', hintKey: 'home.moments.chillHint', Icon: HeadphonesIcon },
  { id: 'energy', waveId: 'mood.energetic', labelKey: 'home.moments.energy', hintKey: 'home.moments.energyHint', Icon: ZapIcon },
]

/**
 * How many tracks a discovery wave pulls from. Deliberately well beyond the ~20 the queue keeps, so
 * each open can rotate within a wide pool of already popularity-ranked hits instead of replaying a
 * fixed list. `searchOnline` caches the pool per query (SWR), so widening it costs one lookup, not
 * one per open.
 */
const MIX_POOL_LIMIT = 45

/** Below this many fresh online hits a wave tops itself up with saved tracks; at or above it, no tail. */
const MIX_MIN_ONLINE = 10

/**
 * How many saved library tracks may trail a wave, and only when online discovery came up thin — the
 * rest of the queue (and everything at the front) is fresh online music, so a wave surfaces new hits
 * instead of replaying music the user already owns.
 */
const DISCOVERY_LOCAL_TAIL = 3

/**
 * Query suffixes rotated per wave open. The same cached query returned the same fixed pool for the
 * whole cache TTL, so repeated opens looked static; stepping to a neighbouring query pulls a fresh
 * pool while keeping the same category intent.
 */
// One clean query per wave: "mix" / "playlist" suffixes pulled in compilations instead of hits.
const WAVE_QUERY_SUFFIXES = [''] as const
const WAVE_ROTATION_KEY = 'monolith:wave-rotation'

let waveRotation: Record<string, number> = {}

function loadWaveRotation(): void {
  try {
    const raw = readScopedRaw(WAVE_ROTATION_KEY, () => sessionStorage)
    const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : null
    waveRotation = parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    waveRotation = {}
  }
}

loadWaveRotation()
// Wave rotation is per account: reload it from the new account's own scope on a switch.
onScopeChange(() => loadWaveRotation())

function persistWaveRotation(): void {
  try {
    writeScopedRaw(WAVE_ROTATION_KEY, JSON.stringify(waveRotation), () => sessionStorage)
  } catch {
    /* disabled storage: the in-memory rotation still varies within the session */
  }
}

/** Current query variant for a wave; `advance` moves to the next variant after reading it. */
function waveQuery(wave: DiscoveryWave, advance = false): string {
  const step = Math.abs(Math.trunc(waveRotation[wave.id] ?? 0)) % WAVE_QUERY_SUFFIXES.length
  if (advance) {
    waveRotation[wave.id] = (step + 1) % WAVE_QUERY_SUFFIXES.length
    persistWaveRotation()
  }
  return `${wave.query}${WAVE_QUERY_SUFFIXES[step]}`
}

/**
 * Re-order a pool into a wave without losing its popularity order: tracks heard earlier this
 * session move to the back, and the provider's own ranked order is kept everywhere else so the
 * section always leads with its most relevant / popular hits instead of a random shuffle.
 */
function rotateMix(pool: Track[]): Track[] {
  const recent = new Set(useHistory.getState().entries.map((entry) => trackKey(entry.track)))
  const fresh: Track[] = []
  const heard: Track[] = []
  for (const track of pool) (recent.has(trackKey(track)) ? heard : fresh).push(track)
  return [...fresh, ...heard]
}

/** Short-lived cache of a section's curated online pool, so reopening a card is instant. */
const sectionPoolCache = new Map<string, { tracks: Track[]; at: number }>()
const SECTION_POOL_TTL_MS = 5 * 60_000

/**
 * Fetch and curate one discovery section. The resolver's primary query runs first; when it leaves
 * fewer than `MIX_MIN_ONLINE` clean tracks, each fallback query runs in order until the pool is
 * solid. Category mode means results only need to fit the section's meaning (language, genre, mood,
 * chart) — never the literal label words — while noisy / non-song uploads are filtered out. The
 * curated pool is cached briefly per card, so switching tabs/cards never shows an empty flash.
 */
async function fetchSectionOnline(
  plan: DiscoverySectionPlan,
  sectionId: string,
  signal?: AbortSignal,
): Promise<Track[]> {
  const cached = sectionPoolCache.get(sectionId)
  if (cached && Date.now() - cached.at < SECTION_POOL_TTL_MS) return cached.tracks

  const collected: Track[] = []
  const seenKeys = new Set<string>()
  const seenFamilies = new Set<string>()
  for (const query of plan.queries) {
    if (signal?.aborted || collected.length >= MIX_MIN_ONLINE) break
    let raw: Track[]
    try {
      raw = await searchOnline(query, MIX_POOL_LIMIT, signal, 0, { skipOracles: true, category: true })
    } catch {
      continue
    }
    if (signal?.aborted) return []
    for (const track of curateTracks(raw, { lang: plan.lang, query })) {
      const key = trackKey(track)
      const family = trackIdentityKey(track.artist, track.title)
      if (seenKeys.has(key) || seenFamilies.has(family)) continue
      seenKeys.add(key)
      seenFamilies.add(family)
      collected.push(track)
    }
  }
  if (collected.length > 0) sectionPoolCache.set(sectionId, { tracks: collected, at: Date.now() })
  return collected
}

/**
 * Build a discovery queue for a mood, genre, activity, chart or language wave. Primary + fallback
 * queries lead with a wide pool of fresh online tracks, language-filtered and cleaned. When online
 * discovery is thin, the user's own keyword- and language-matched library tops it up. Every row is
 * deduplicated by `title::artist` and canonical song family, then rotated so each open stays fresh;
 * an "all"-language wave interleaves languages so none dominates the front.
 */
async function collectMixedTracks(
  wave: DiscoveryWave,
  plan: DiscoverySectionPlan,
  signal?: AbortSignal,
): Promise<Track[]> {
  const online = await fetchSectionOnline(plan, wave.id, signal)
  if (signal?.aborted) return []
  const fresh = rotateMix(plan.lang === 'all' ? blendByLanguage(online) : online)

  // Enough fresh hits already: serve online music rather than trailing the user's own library.
  if (fresh.length >= MIX_MIN_ONLINE) return fresh

  const plays = useStats.getState().tracks
  const local = useLibrary
    .getState()
    .tracks.filter(
      (t) =>
        trackMatchesKeywords(t, plan.keywords) &&
        matchesLanguage(t, plan.lang) &&
        isCuratedTrack(t, { lang: plan.lang, query: '' }),
    )
    .sort((a, b) => (plays[b.id]?.plays ?? 0) - (plays[a.id]?.plays ?? 0))
    .slice(0, DISCOVERY_LOCAL_TAIL)

  const seen = new Set<string>()
  const families = new Set<string>()
  const merged: Track[] = []
  for (const track of [...fresh, ...local]) {
    const key = trackKey(track)
    const family = trackIdentityKey(track.artist, track.title)
    if (seen.has(key) || families.has(family)) continue
    seen.add(key)
    families.add(family)
    merged.push(track)
  }
  return merged
}

/** Resolve a card's localized label + definition into its ordered section search plan. */
function sectionPlanFor(wave: DiscoveryWave, label: string, advance = false): DiscoverySectionPlan {
  return resolveDiscoverySection({
    id: wave.id,
    label,
    query: waveQuery(wave, advance),
    keywords: wave.keywords,
    lang: wave.lang,
  })
}

/**
 * "More discoveries": the category tabs swap the wide wave cards beneath them, and every card is a
 * one-tap gateway. Tapping one builds an online-first, language-matched discovery queue and starts it
 * immediately — a spinner replaces the icon while the lookup runs and the wave currently playing keeps
 * an accent highlight. A quiet toast reports when nothing was found.
 */
// Kept across view remounts, so returning from an artist or album lands on the same discovery tab.
let lastDiscoverCategory: DiscoverCategory = 'top'

// One shared in-flight wave request for every discovery card, so a quick second tap always
// supersedes the first one instead of letting two queue lookups race.
let activeWaveRequest: AbortController | null = null

/**
 * Shared launcher for every discovery, chart and mood/activity card: builds the same curated,
 * deduplicated queue, tracks which mix is playing by its stable id, and aborts a superseded tap.
 */
function useWaveLauncher(onMessage: (text: string) => void) {
  const t = useT()
  // The queue's origin and play state, so a card reflects what the player is *actually* doing. A
  // card is "active" only when the queue it started is the one playing — matched by the canonical
  // mix id, never by a localized title or the language-hinted query (two mixes can share a query).
  const context = usePlayer((s) => s.context)
  const status = usePlayer((s) => s.status)
  const activeMixId = context?.type === 'search' ? context.mixId : undefined
  const [loadingId, setLoadingId] = useState<string | null>(null)

  useEffect(() => () => activeWaveRequest?.abort(), [])

  const launch = useCallback(
    async (wave: DiscoveryWave) => {
      const player = usePlayer.getState()
      if (activeMixId === wave.id) {
        player.togglePlay()
        return
      }
      activeWaveRequest?.abort()
      const controller = new AbortController()
      activeWaveRequest = controller
      setLoadingId(wave.id)
      try {
        const plan = sectionPlanFor(wave, t(wave.labelKey), true)
        const tracks = await collectMixedTracks(wave, plan, controller.signal)
        if (controller.signal.aborted) return
        if (tracks.length === 0) {
          onMessage(t('mood.noResults', { mood: t(wave.labelKey) }))
          return
        }
        player.playQueue(tracks, 0, {
          type: 'search',
          query: plan.queries[0] ?? wave.query,
          mixId: wave.id,
          lang: plan.lang,
          keywords: plan.keywords.length > 0 ? plan.keywords : undefined,
          category: true,
        })
        // Warm the next look-up while this mix plays on desktop; phones skip the extra request.
        if (typeof window === 'undefined' || window.matchMedia('(min-width: 768px)').matches) {
          const nextPlan = sectionPlanFor(wave, t(wave.labelKey))
          window.setTimeout(() => {
            void searchOnline(nextPlan.queries[0] ?? wave.query, MIX_POOL_LIMIT, undefined, 0, {
              skipOracles: true,
              category: true,
            }).catch(() => undefined)
          }, 1500)
        }
      } finally {
        if (activeWaveRequest === controller) {
          activeWaveRequest = null
          setLoadingId(null)
        }
      }
    },
    [t, onMessage, activeMixId],
  )

  return { activeMixId, status, loadingId, launch }
}

function DiscoveriesSection({ onMessage }: { onMessage: (text: string) => void }) {
  const t = useT()
  const [category, setCategory] = useState<DiscoverCategory>(lastDiscoverCategory)
  const { activeMixId, status, loadingId, launch } = useWaveLauncher(onMessage)
  const prefetchTimer = useRef<number | undefined>(undefined)

  // Warm a wave's online pool while the pointer / focus rests on it, so the tap is served from
  // cache at 0 ms. Uses the same query *and* limit the click does, so the prefetch actually fills the
  // entry the click reads. Debounced, so sliding across the row doesn't fire a search per card.
  const prefetchWave = useCallback(
    (wave: DiscoveryWave) => {
      // Only hover-capable desktop pointers warm pools ahead of a click; touch taps start the click
      // itself, so no extra network lookups compete with rendering/scrolling on phones.
      if (typeof window !== 'undefined' && !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return
      if (prefetchTimer.current !== undefined) window.clearTimeout(prefetchTimer.current)
      prefetchTimer.current = window.setTimeout(() => {
        prefetchTimer.current = undefined
        const plan = sectionPlanFor(wave, t(wave.labelKey))
        void searchOnline(plan.queries[0] ?? wave.query, MIX_POOL_LIMIT, undefined, 0, {
          skipOracles: true,
          category: true,
        }).catch(() => undefined)
      }, 140)
    },
    [t],
  )

  // Warm the visible category's pools shortly after it appears, so a tap on a touch device (where
  // there is no hover) starts from cache instead of waiting for a cold search.
  useEffect(() => {
    // Phones do not warm every wave's online pool on mount; that burst of requests caused the Home
    // view to stutter while scrolling. The tap itself still fetches the chosen wave.
    if (typeof window !== 'undefined' && !window.matchMedia('(min-width: 768px)').matches) return
    const timers = DISCOVER_WAVES[category].map((wave, index) =>
      window.setTimeout(() => {
        const plan = sectionPlanFor(wave, t(wave.labelKey))
        void searchOnline(plan.queries[0] ?? wave.query, MIX_POOL_LIMIT, undefined, 0, {
          skipOracles: true,
          category: true,
        }).catch(() => undefined)
      }, 250 + index * 350),
    )
    return () => {
      for (const timer of timers) window.clearTimeout(timer)
    }
  }, [category, t])

  useEffect(
    () => () => {
      if (prefetchTimer.current !== undefined) window.clearTimeout(prefetchTimer.current)
    },
    [],
  )

  return (
    <section aria-label={t('home.discover')}>
      <SectionHeading title={t('home.discover')} />

      <ul
        data-no-swipe
        className="mb-3 flex items-center gap-2 overflow-x-auto pb-1"
      >
        {DISCOVER_TABS.map((tab) => {
          const active = tab.id === category
          return (
            <li key={tab.id} className="shrink-0">
              <button
                type="button"
                onClick={() => {
                  lastDiscoverCategory = tab.id
                  setCategory(tab.id)
                }}
                aria-pressed={active}
                className={`rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-accent/60 bg-accent/15 text-accent'
                    : 'border-line bg-raised/60 text-dim hover:border-accent/40 hover:text-accent'
                }`}
              >
                {t(tab.labelKey)}
              </button>
            </li>
          )
        })}
      </ul>

      <ul data-no-swipe className="flex gap-3 overflow-x-auto pb-3">
        {DISCOVER_WAVES[category].map((wave) => {
          const loading = loadingId === wave.id
          // Active = this mix owns the current queue; playing = it is also actually playing (not
          // paused), so the icon flips to Pause only while sound is coming out of it.
          const active = activeMixId === wave.id
          const playing = active && status === 'playing'
          const Icon = wave.Icon
          return (
            <li key={wave.id} className="flex w-[17.5rem] shrink-0 sm:w-[19rem]">
              <button
                type="button"
                onClick={() => void launch(wave)}
                onPointerEnter={() => prefetchWave(wave)}
                onFocus={() => prefetchWave(wave)}
                disabled={loading}
                aria-busy={loading}
                aria-label={`${t(wave.labelKey)} — ${t('discover.blend')}`}
                title={`${t(wave.labelKey)} — ${t('discover.blend')}`}
                className={`group relative flex h-full w-full items-center gap-3 overflow-hidden rounded-2xl border bg-raised/70 p-3 text-left transition-[border-color,background-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:bg-raised-2/80 hover:shadow-[var(--shadow-float)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transform-none motion-reduce:transition-none ${
                  active ? 'border-accent/60 bg-raised-2/80' : 'border-line/60 hover:border-accent/35'
                }`}
              >
                {/* Deterministic hue wash: every wave card reads as its own mood. */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-40 transition-opacity duration-300 group-hover:opacity-60 motion-reduce:transition-none"
                  style={{
                    backgroundImage: `linear-gradient(135deg, hsl(${wave.hue} 72% 46% / 0.42), hsl(${(wave.hue + 40) % 360} 60% 18% / 0.08) 62%, transparent)`,
                  }}
                />
                <span
                  aria-hidden="true"
                  className="relative grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-fg/[0.06] text-fg"
                  style={{ boxShadow: `inset 0 0 0 1px hsl(${wave.hue} 80% 72% / 0.4)` }}
                >
                  {loading ? (
                    <span className="h-5 w-5 animate-spin rounded-full border-2 border-fg/30 border-t-fg motion-reduce:animate-none" />
                  ) : (
                    <Icon size={22} />
                  )}
                </span>
                <span className="relative min-w-0 flex-1">
                  <span className={`block truncate text-sm font-semibold ${active ? 'text-accent' : 'text-fg'}`}>
                    {t(wave.labelKey)}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] leading-snug text-dim">
                    {t('discover.blend')}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className={`relative grid h-9 w-9 shrink-0 place-items-center rounded-full transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100 ${
                    active ? 'bg-accent text-on-accent' : 'bg-fg/10 text-fg group-hover:bg-fg/15'
                  }`}
                >
                  {playing ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/**
 * "Picks for the moment": six curated quick-launch cards on Home, each wired to the same
 * discovery-wave launcher as the mood / activity / chart cards in "More discoveries".
 */
function MomentsSection({ onMessage }: { onMessage: (text: string) => void }) {
  const t = useT()
  const { activeMixId, status, loadingId, launch } = useWaveLauncher(onMessage)

  return (
    <section aria-label={t('home.momentsTitle')}>
      <SectionHeading title={t('home.momentsTitle')} />
      <ul
        data-no-swipe
        className="flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1 sm:grid sm:grid-cols-2 sm:gap-2.5 sm:overflow-visible sm:pb-0"
      >
        {MOMENT_CARDS.map((card) => {
          const wave = WAVE_BY_ID.get(card.waveId)
          if (!wave) return null
          const Icon = card.Icon
          const loading = loadingId === wave.id
          const active = activeMixId === wave.id
          const playing = active && status === 'playing'
          return (
            <li key={card.id} className="flex w-[82vw] max-w-[310px] min-w-0 shrink-0 snap-start sm:w-auto sm:max-w-none">
              <button
                type="button"
                onClick={() => void launch(wave)}
                disabled={loading}
                aria-busy={loading}
                aria-label={`${t(card.labelKey)} — ${t(card.hintKey)}`}
                title={`${t(card.labelKey)} — ${t(card.hintKey)}`}
                className={`group relative flex h-full min-h-[4.5rem] w-full items-center gap-3 overflow-hidden rounded-2xl border bg-raised/75 p-3 text-left transition-[border-color,background-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:bg-raised-2/80 hover:shadow-[0_12px_28px_-20px_rgba(0,0,0,0.9)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transform-none motion-reduce:transition-none ${
                  active ? 'border-accent/60 bg-raised-2/85' : 'border-line/60 hover:border-accent/35'
                }`}
              >
                {/* Tinted wash per moment, so each card has its own mood without heavy blur. */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-40 transition-opacity duration-200 group-hover:opacity-60 motion-reduce:transition-none"
                  style={{
                    backgroundImage: `linear-gradient(135deg, hsl(${wave.hue} 72% 46% / 0.42), hsl(${(wave.hue + 40) % 360} 60% 18% / 0.08) 62%, transparent)`,
                  }}
                />
                <span
                  aria-hidden="true"
                  className="relative grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-fg/[0.06] text-fg"
                  style={{ boxShadow: `inset 0 0 0 1px hsl(${wave.hue} 80% 72% / 0.4)` }}
                >
                  {loading ? (
                    <span className="h-5 w-5 animate-spin rounded-full border-2 border-fg/30 border-t-fg motion-reduce:animate-none" />
                  ) : (
                    <Icon size={22} />
                  )}
                </span>
                <span className="relative min-w-0 flex-1">
                  <span className={`block truncate text-sm font-semibold ${active ? 'text-accent' : 'text-fg'}`}>
                    {t(card.labelKey)}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] leading-snug text-dim">
                    {t(card.hintKey)}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className={`relative grid h-9 w-9 shrink-0 place-items-center rounded-full transition-transform duration-200 group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100 ${
                    active ? 'bg-accent text-on-accent' : 'bg-fg/10 text-fg group-hover:bg-fg/15'
                  }`}
                >
                  {playing ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/* ------------------------------------- "30s Hits" preview mix ----------------------------------- */

/** The stable queue id the "30s Hits" card matches, so it recognises its own queue (never by title). */
const SHORT_HITS_MIX_ID = 'mix.short'

/**
 * The three preview pools the "30s Hits" mix draws from, in round-robin order: Uzbek, Russian, then
 * global. Keeping them separate (rather than one blended query) is what lets the mix interleave by
 * *language* rather than by whatever the detector happens to guess for a given title.
 */
const PREVIEW_POOLS: readonly { query: string; lang: LanguageFilter }[] = [
  { query: 'uzbek pop hits', lang: 'uz' },
  { query: 'russian pop hits', lang: 'ru' },
  { query: 'top world hits', lang: 'all' },
]

/** How many previews each language pool contributes, so no one language crowds out the others. */
const PREVIEW_PER_POOL = 12

/** Total size of the "30s Hits" mix. */
const PREVIEW_MIX_LIMIT = 30

/** The generic artist placeholder — never treated as a real identity to dedupe on. */
const UNKNOWN_ARTIST_KEY = 'unknown artist'

/**
 * Build the dedicated "30s Hits" mix. Three separate pools — Uzbek, Russian and global — are fetched
 * from Deezer & iTunes (`searchPreviews`) and each rotated within its popularity bands (`rotateMix`),
 * so every open differs while staying hit-heavy. The pools are then woven together in a strict
 * round-robin (`uz → ru → global → uz → …`) under two hard diversity rules: a song appears at most
 * once (deduped by `title::artist`), and **no artist appears twice anywhere in the mix**, so a single
 * popular singer can never dominate or repeat back-to-back. Every row is `isShortPreview`, so the
 * player streams its instant 30-second `previewUrl` and hops straight on to the next hit.
 */
async function collectPreviewTracks(signal?: AbortSignal): Promise<Track[]> {
  const pools = (
    await Promise.all(
      PREVIEW_POOLS.map(({ query, lang }) =>
        searchPreviews(query, PREVIEW_PER_POOL, signal)
          .then((list) => curateTracks(list, { lang, query }))
          .catch(() => [] as Track[]),
      ),
    )
  ).map((pool) => rotateMix(pool))

  const seenSongs = new Set<string>()
  const seenArtists = new Set<string>()
  const mix: Track[] = []

  // One pass = one track from each language in turn; repeat until the mix is full or every pool is dry.
  let progressed = true
  while (progressed && mix.length < PREVIEW_MIX_LIMIT) {
    progressed = false
    for (const pool of pools) {
      if (mix.length >= PREVIEW_MIX_LIMIT) break
      // Advance the pool past songs / artists already used, taking its next *new* track this round.
      while (pool.length > 0) {
        const candidate = pool.shift()
        if (!candidate) break
        const song = trackKey(candidate)
        const artist = normalizeArtist(candidate.artist)
        const realArtist = artist !== '' && artist !== UNKNOWN_ARTIST_KEY
        if (seenSongs.has(song) || (realArtist && seenArtists.has(artist))) continue
        seenSongs.add(song)
        if (realArtist) seenArtists.add(artist)
        mix.push(candidate)
        progressed = true
        break
      }
    }
  }
  return mix
}

/**
 * The one-tap "30s Hits" card: it starts a rotated mix of instant 30-second previews from Deezer and
 * iTunes, each marked `isShortPreview` so the player streams its `previewUrl` directly and hops from
 * hit to hit. It is the *only* place previews are heard as-is — every other shelf (search, playlists,
 * library, the Top / Mix cards) plays full-length songs (see `store/player.ts`).
 */
function ShortHitsCard({ onMessage }: { onMessage: (text: string) => void }) {
  const t = useT()
  const context = usePlayer((s) => s.context)
  const status = usePlayer((s) => s.status)
  const totalTracks = useLibrary((s) => s.tracks.length)
  const [loading, setLoading] = useState(false)
  const controller = useRef<AbortController | null>(null)

  // Its own mix owns the queue → the card is a pause/resume toggle; matched by the canonical mix id,
  // never by a localized title.
  const active = context?.type === 'search' && context.mixId === SHORT_HITS_MIX_ID
  const playing = active && status === 'playing'

  useEffect(() => () => controller.current?.abort(), [])

  const onClick = useCallback(async () => {
    const player = usePlayer.getState()
    if (active) {
      player.togglePlay()
      return
    }
    // A second tap aborts the in-flight lookup instead of letting it resolve into a queue the user has
    // already moved past.
    controller.current?.abort()
    const c = new AbortController()
    controller.current = c
    setLoading(true)
    try {
      const tracks = await collectPreviewTracks(c.signal)
      if (c.signal.aborted) return
      if (tracks.length === 0) {
        onMessage(t('mood.noResults', { mood: t('home.shortHits') }))
        return
      }
      player.playQueue(tracks, 0, { type: 'search', query: '30s hits', mixId: SHORT_HITS_MIX_ID })
    } finally {
      if (controller.current === c) setLoading(false)
    }
  }, [active, onMessage, t])

  const openGame = () => {
    if (totalTracks < 4) {
      useLocalTracks.getState().notify('warn', t('game.needTracks'))
      return
    }
    useUi.getState().openGame()
  }

  return (
    <section aria-label={t('home.shortHits')} className="grid grid-cols-[minmax(0,1fr)_auto] items-stretch gap-3">
      <button
        type="button"
        onClick={() => void onClick()}
        disabled={loading}
        aria-busy={loading}
        className={`glass group relative block h-full w-full min-w-0 overflow-hidden rounded-xl border p-4 text-left transition-shadow duration-300 hover:shadow-[var(--shadow-float)] ${
          active ? 'border-accent/60' : 'border-line'
        }`}
      >
        {/* Deterministic hue wash, so the card reads as its own channel. */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-45 transition-opacity duration-300 group-hover:opacity-70"
          style={{
            backgroundImage: 'linear-gradient(135deg, hsl(278 72% 46% / 0.6), hsl(318 60% 18% / 0.12))',
          }}
        />
        <span className="relative flex items-center gap-3">
          <span
            className="grid h-12 w-12 shrink-0 place-items-center rounded-md bg-fg/[0.06] text-fg backdrop-blur-md"
            style={{ boxShadow: 'inset 0 0 0 1px hsl(278 80% 72% / 0.4)' }}
          >
            {loading ? (
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-fg/30 border-t-fg motion-reduce:animate-none" />
            ) : (
              <ZapIcon size={22} />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-fg">{t('home.shortHits')}</span>
            <span className="block truncate text-xs text-dim">{t('home.shortHitsHint')}</span>
          </span>
          <span
            aria-hidden="true"
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition-transform duration-150 group-hover:scale-105 ${
              active ? 'bg-accent text-on-accent' : 'bg-fg/10 text-fg'
            }`}
          >
            {playing ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
          </span>
        </span>
      </button>

      {/* Game mode sits beside the short tracks card: subtle surface, crisp icon, clear focus ring. */}
      <button
        type="button"
        onClick={openGame}
        aria-label={t('game.open')}
        title={t('game.open')}
        className="hairline inline-flex min-w-[4.75rem] shrink-0 touch-manipulation select-none flex-col items-center justify-center gap-1.5 rounded-xl border border-line bg-raised/70 px-3 py-3 text-dim shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-colors duration-150 hover:border-accent/50 hover:bg-raised-2 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transition-none"
      >
        <span
          aria-hidden="true"
          className="grid h-9 w-9 place-items-center rounded-full border border-line/80 bg-fg/[0.04]"
        >
          <GamepadIcon size={17} />
        </span>
        <span className="text-[11px] font-medium leading-none">{t('game.label')}</span>
      </button>
    </section>
  )
}

/**
 * Lazy "Music Videos" shelf: derives the user's most-listened artists from play counts, history and
 * likes (strict canonical artist keys, no substring matches), with a clean fallback to selected and
 * catalog artists when the history is still light. Fetches only when the shelf nears the viewport.
 */
function MusicVideosSection() {
  const t = useT()
  const { ref, near } = useNearViewport<HTMLDivElement>('420px 0px')
  const [, setSaverTick] = useState(0)
  useEffect(() => subscribeDataSaver(() => setSaverTick((value) => value + 1)), [])
  const deferred = clipsDeferredUntilTap()
  const [unlocked, setUnlocked] = useState(false)
  const tracks = useLibrary((s) => s.tracks)
  const historyEntries = useHistory((s) => s.entries)
  const likedTracks = useLikedTracks()
  const playCounts = useStats((s) => s.tracks)
  const selectedArtists = useArtistOnboarding((s) => s.selected)

  const artists = useMemo(() => {
    const scores = new Map<string, { name: string; weight: number }>()
    const add = (raw: string, weight: number) => {
      if (!raw || weight <= 0) return
      for (const name of parseArtists(raw)) {
        const clean = name.trim()
        if (!clean) continue
        const key = artistKey(clean)
        if (!key) continue
        const existing = scores.get(key)
        if (existing) existing.weight += weight
        else scores.set(key, { name: clean, weight })
      }
    }
    const knownTracks = new Map<string, Track>()
    for (const track of tracks) knownTracks.set(track.id, track)
    for (const entry of historyEntries) {
      if (!knownTracks.has(entry.track.id)) knownTracks.set(entry.track.id, entry.track)
    }
    for (const track of likedTracks) {
      if (!knownTracks.has(track.id)) knownTracks.set(track.id, track)
    }
    for (const track of likedTracks) add(track.artist, 2)
    for (const entry of historyEntries) add(entry.track.artist, 1)
    for (const [id, stat] of Object.entries(playCounts)) {
      const track = knownTracks.get(id)
      if (!track || !stat || stat.plays <= 0) continue
      add(track.artist, Math.min(20, stat.plays * 1.5))
    }
    const ranked = [...scores.values()]
      .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name))
      .map((entry) => entry.name)

    const out: string[] = []
    const seen = new Set<string>()
    const push = (raw: string) => {
      const clean = raw.trim()
      const key = artistKey(clean)
      if (!key || seen.has(key)) return
      seen.add(key)
      out.push(clean)
    }
    ranked.forEach(push)
    if (out.length < 5) selectedArtists.forEach(push)
    if (out.length < 5) {
      const counts = new Map<string, { name: string; count: number }>()
      for (const track of tracks) {
        for (const name of parseArtists(track.artist)) {
          const key = artistKey(name)
          if (!key) continue
          const existing = counts.get(key)
          if (existing) existing.count += 1
          else counts.set(key, { name, count: 1 })
        }
      }
      ;[...counts.values()]
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
        .forEach((entry) => push(entry.name))
    }
    if (out.length < 5) for (const starter of STARTER_ARTISTS) push(starter.name)
    return out.slice(0, 8)
  }, [tracks, historyEntries, likedTracks, playCounts, selectedArtists])

  const videos = useArtistMusicVideos(artists, near && (!deferred || unlocked))
  if (deferred && !unlocked) {
    return (
      <section ref={ref} aria-label={t('home.videos')}>
        <SectionHeading title={t('home.videos')} hint={t('home.videosHint')} />
        <button
          type="button"
          onClick={() => setUnlocked(true)}
          className="w-full max-w-md rounded-xl border border-line bg-raised/60 px-3 py-2.5 text-left text-xs text-dim transition-colors hover:border-accent/45 hover:text-fg"
        >
          {t('saver.clipsPrompt')}
        </button>
      </section>
    )
  }
  if (videos.length === 0) return <div ref={ref} aria-hidden="true" className="h-px" />

  return (
    <section ref={ref} aria-label={t('home.videos')}>
      <SectionHeading title={t('home.videos')} hint={t('home.videosHint')} />
      <MusicVideoRow videos={videos} />
    </section>
  )
}

export function HomeView() {
  const current = usePlayer((s) => s.current)
  const status = usePlayer((s) => s.status)
  const albums = useLibrary((s) => s.albumsById)
  const accent = useSettings((s) => s.accent)
  const [message, setMessage] = useState<{ id: number; text: string } | null>(null)
  const messageSeq = useRef(0)
  const showMessage = useCallback((text: string) => {
    messageSeq.current += 1
    setMessage({ id: messageSeq.current, text })
  }, [])

  // Per-mount registry that lets each Home shelf claim its tracks so no track repeats across
  // shelves. Shelves replace their own claim on every data change, so isolated re-renders work.
  const shelfRegistry = useRef<Map<string, Set<string>>>(new Map())
  const claimShelf = useCallback<ShelfClaim>((shelf, tracks) => {
    // New Releases always has priority: cross-shelf claims can never hide or empty the shelf.
    const claimed = new Set<string>()
    if (shelf !== 'new-releases') {
      for (const [key, owned] of shelfRegistry.current) {
        if (key === shelf) continue
        for (const item of owned) claimed.add(item)
      }
    }
    const own = new Set<string>()
    const out: Track[] = []
    for (const track of tracks) {
      const family = trackIdentityKey(track.artist, track.title)
      const idKey = `id:${track.id}`
      const songKey = `song:${family}`
      if (claimed.has(idKey) || claimed.has(songKey) || own.has(idKey) || own.has(songKey)) continue
      own.add(idKey)
      own.add(songKey)
      out.push(track)
    }
    shelfRegistry.current.set(shelf, own)
    return out
  }, [])

  // The whole page is tinted by the cover of whatever is playing right now. A generated cover is
  // re-rendered in the live accent so the aura never keeps the colour it was stored with.
  const artworkSrc = resolveArtwork(
    current?.artwork ?? (current?.albumId ? albums[current.albumId]?.artwork : undefined),
    accent,
  )

  return (
    <section className="overflow-x-hidden pt-4 pb-8">
      <div className="pointer-events-none fixed inset-0 -z-10">
        <MeshAura
          src={artworkSrc}
          seed={current ? `${current.albumId ?? current.title}|${current.artist}` : 'monolith'}
          active={status === 'playing'}
        />
      </div>

      {/* Fresh discovery shelves only: played tracks are never echoed back as a Home shelf. */}
      <ShelfDedupeContext.Provider value={claimShelf}>
        <div className="mt-6 space-y-10">
          <SmartWaveCard onMessage={showMessage} />
          <QuickAccessRow />
          <NewReleasesSection />
          <RecommendationsSection />
          <MomentsSection onMessage={showMessage} />
          <TopArtistsRow />
          <DiscoveriesSection onMessage={showMessage} />
          <ShortHitsCard onMessage={showMessage} />
          <PlaylistRow />
          <AlbumRow />
          <MusicVideosSection />
        </div>
      </ShelfDedupeContext.Provider>

      {message && (
        <ToastViewport>
          <Toast key={message.id} tone="info" duration={3500} onDismiss={() => setMessage(null)}>
            {message.text}
          </Toast>
        </ToastViewport>
      )}
    </section>
  )
}
