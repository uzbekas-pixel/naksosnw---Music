import { useCallback, useEffect, useMemo, useState, type ComponentType } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { HeartIcon, MicIcon, NoteIcon, PauseIcon, PlayIcon, ShuffleIcon } from '@/components/icons'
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
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { SmartPlaylistCard } from '@/components/playlists/SmartPlaylistCard'
import { Artwork } from '@/components/player/Artwork'
import { MeshAura } from '@/components/player/MeshAura'
import { ProgressBar } from '@/components/player/ProgressBar'
import { SourceBanner } from '@/components/player/SourceBanner'
import { TransportControls } from '@/components/player/TransportControls'
import type { QueueContext, Track } from '@/data/types'
import { useArtistAvatar } from '@/hooks/useArtistAvatar'
import { artistHref, artistKey, parseArtists } from '@/lib/artists'
import { tCount, useT, type TKey } from '@/lib/i18n'
import { SMART_PLAYLIST_IDS } from '@/lib/smartPlaylists'
import { resolveArtwork } from '@/services/defaultCovers'
import { searchOnline } from '@/services/discovery'
import {
  blendByLanguage,
  detectLanguage,
  matchesLanguage,
  trackKey,
  trackMatchesKeywords,
  withLanguageHint,
  type LanguageFilter,
  type TrackLanguage,
} from '@/services/trackLanguage'
import { useArtistOverrides } from '@/store/artistOverrides'
import { useAuth } from '@/store/auth'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useSettings } from '@/store/settings'
import { useStats } from '@/store/stats'
import { useUi } from '@/store/ui'
import { useUserPlaylists } from '@/store/userPlaylists'

const LIBRARY_CONTEXT: QueueContext = { type: 'library' }

/** Stable empty list, so PlaylistCover's store selector keeps a stable reference. */
const NO_TRACK_IDS: string[] = []

/** A quiet uppercase section label with an optional "See all" link, shared by every home shelf. */
function SectionHeading({ title, to }: { title: string; to?: string }) {
  const t = useT()
  const location = useLocation()
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="text-sm font-medium uppercase tracking-wider text-dim">{title}</h2>
      {to && (
        <Link to={to} state={{ from: location.pathname }} className="text-xs text-dim transition-colors hover:text-accent">
          {t('section.seeAll')}
        </Link>
      )}
    </div>
  )
}

// Deterministic pseudo-random heights: the same resting waveform on every render.
const WAVE_HEIGHTS = Array.from(
  { length: 36 },
  (_, i) => 0.3 + 0.7 * Math.abs(Math.sin(i * 0.62) * Math.cos(i * 0.27)),
)

/** Decorative equalizer: pulses while music plays, rests as a soft waveform otherwise. */
function WaveStrip({ active }: { active: boolean }) {
  const mask = 'linear-gradient(to right, transparent, black 12%, black 88%, transparent)'
  return (
    <div aria-hidden="true" className="flex h-12 items-end gap-[2px]" style={{ maskImage: mask, WebkitMaskImage: mask }}>
      {WAVE_HEIGHTS.map((h, i) => (
        <span
          key={i}
          className={`min-w-px flex-1 origin-bottom rounded-full bg-accent/60 motion-reduce:animate-none ${active ? 'animate-eq' : ''}`}
          style={{
            height: `${Math.round(h * 100)}%`,
            animationDelay: `${(i % 12) * 0.08}s`,
            animationDuration: `${0.8 + (i % 5) * 0.14}s`,
          }}
        />
      ))}
    </div>
  )
}

/** The wave is a curated multilingual mix: each language contributes at most this many tracks, so a
 *  large Uzbek library no longer crowds out the Russian / English / other tracks. */
const WAVE_PER_LANGUAGE = 10

/**
 * Trim a library down to a language-balanced mix. Every language keeps its most-played tracks (a
 * language with fewer than the cap keeps them all), so shuffling the result genuinely surfaces
 * non-Uzbek music alongside the Uzbek one — the whole point of the "Smart Wave".
 */
function balancedWave(tracks: Track[]): Track[] {
  const plays = useStats.getState().tracks
  const groups = new Map<TrackLanguage, Track[]>()
  for (const track of tracks) {
    const lang = detectLanguage(track)
    const bucket = groups.get(lang)
    if (bucket) bucket.push(track)
    else groups.set(lang, [track])
  }
  const mix: Track[] = []
  for (const bucket of groups.values()) {
    bucket.sort((a, b) => (plays[b.id]?.plays ?? 0) - (plays[a.id]?.plays ?? 0))
    mix.push(...bucket.slice(0, WAVE_PER_LANGUAGE))
  }
  return mix
}

/** The hero: a Smart Wave player card that doubles as an interactive now-playing panel. */
function SmartWaveCard() {
  const t = useT()
  const current = usePlayer((s) => s.current)
  const status = usePlayer((s) => s.status)
  const tracks = useLibrary((s) => s.tracks)
  const openNowPlaying = useUi((s) => s.openNowPlaying)

  const playing = status === 'playing'
  const startWave = () => {
    if (tracks.length === 0) return
    usePlayer.getState().shufflePlay(balancedWave(tracks), LIBRARY_CONTEXT)
  }

  return (
    <section aria-label={t('home.wave')} className="glass relative overflow-hidden rounded-md p-5">
      <div className={`flex items-center gap-3 ${current ? 'justify-center' : 'justify-start'}`}>
        {current ? (
          /* Source pill mirrors the modal header: same label, same ✕-to-radio dismiss. */
          <SourceBanner className="min-w-0" />
        ) : (
          <div className="flex shrink-0 items-center gap-2.5">
            <ShuffleIcon size={14} className="shrink-0 text-accent" />
            <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-dim">{t('home.wave')}</p>
          </div>
        )}
      </div>

      {current ? (
        <>
          {/* Cover, title and artist are one target: tapping any of them expands the full player. */}
          <button
            type="button"
            onClick={openNowPlaying}
            aria-label={t('player.openNowPlaying')}
            className="mt-4 flex w-full cursor-pointer items-center gap-4 text-left"
          >
            <Artwork track={current} className="h-20 w-20 shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-lg font-semibold text-fg">{current.title}</span>
              <span className="block truncate text-sm text-dim">{current.artist}</span>
            </span>
          </button>
          <div className="mt-4">
            <ProgressBar />
          </div>
          <div className="mt-3 flex justify-center">
            <TransportControls />
          </div>
        </>
      ) : (
        <div className="flex flex-col items-center py-8 text-center">
          <h2 className="text-2xl font-semibold text-fg">{t('home.wave')}</h2>
          <p className="mt-2 max-w-xs text-sm text-dim">{t('home.waveHint')}</p>
          <button
            type="button"
            disabled={tracks.length === 0}
            onClick={startWave}
            className="mt-5 inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-md bg-accent px-5 text-sm font-medium text-on-accent transition-transform duration-100 hover:brightness-110 active:scale-95 disabled:opacity-40"
          >
            <ShuffleIcon size={16} className="shrink-0" />
            <span className="leading-none">{t('home.start')}</span>
          </button>
        </div>
      )}

      <div className="mt-5">
        <WaveStrip active={playing} />
      </div>
    </section>
  )
}

/** Horizontal shelf: "Shuffle all" plus the auto-generated smart playlists. */
function VibeRow() {
  const t = useT()
  const tracks = useLibrary((s) => s.tracks)

  const shuffleAll = () => {
    if (tracks.length === 0) return
    usePlayer.getState().shufflePlay(tracks, LIBRARY_CONTEXT)
  }

  return (
    <section>
      <SectionHeading title={t('home.vibes')} to="/albums" />
      <ul
        data-no-swipe
        className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0"
      >
        <li className="w-36 shrink-0 sm:w-40">
          <button type="button" onClick={shuffleAll} disabled={tracks.length === 0} className="group block w-full text-left disabled:opacity-40">
            <div className="relative grid aspect-square w-full place-items-center overflow-hidden rounded-sm border border-line bg-raised">
              <div
                className="vibe-flow absolute inset-0 opacity-40"
                style={{ backgroundImage: 'linear-gradient(120deg, transparent 22%, var(--color-accent) 50%, transparent 78%)' }}
              />
              <ShuffleIcon size={30} className="relative text-fg transition-transform duration-300 ease-out group-hover:scale-110" />
            </div>
            <p className="mt-2.5 truncate text-sm text-fg transition-colors group-hover:text-accent">{t('home.shuffleAll')}</p>
            <p className="tnum font-mono text-xs text-dim">{tCount('count.track', tracks.length)}</p>
          </button>
        </li>
        {SMART_PLAYLIST_IDS.map((id) => (
          <li key={id} className="w-36 shrink-0 sm:w-40">
            <SmartPlaylistCard id={id} />
          </li>
        ))}
      </ul>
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
      <ul data-no-swipe className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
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
  if (playlists.length === 0) return null

  return (
    <section>
      <SectionHeading title={t('home.playlists')} to="/my-playlists" />
      <ul data-no-swipe className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
        {playlists.slice(0, 12).map((p) => (
          <li key={p.id} className="w-36 shrink-0 sm:w-40">
            <Link to={`/my-playlists/${p.id}`} state={{ from: location.pathname }} className="group block">
              <PlaylistCover trackIds={p.trackIds} name={p.name} artwork={p.artwork} className="aspect-square w-full" />
              <p className="mt-2.5 truncate text-sm text-fg transition-colors group-hover:text-accent">{p.name}</p>
              <p className="tnum font-mono text-xs text-dim">{tCount('count.track', p.trackIds.length)}</p>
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
 * Circular artist portrait: the verified photo when one was found, otherwise a colourful gradient
 * disc bearing the artist's initial (or a music glyph) — so a photo-less artist still looks
 * intentional instead of a flat dark circle.
 */
function ArtistAvatar({ name, imageUrl }: { name: string; imageUrl?: string }) {
  const apiPhoto = useArtistAvatar(name)
  // A manual admin override wins over the Wikipedia / Deezer photo lookup.
  const photo = imageUrl || apiPhoto
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  if (photo && failedSrc !== photo) {
    return (
      <img
        src={photo}
        alt=""
        draggable={false}
        loading="lazy"
        decoding="async"
        onError={() => setFailedSrc(photo)}
        className="h-full w-full object-cover"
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
  /** Library tracks this artist is credited on (a collaboration counts for every name in it). */
  count: number
  /** Total plays the user gave this artist — the primary personalization signal. */
  plays: number
  /** The artist's most-played library track, featured on the pill. */
  track: Track
  /** Plays of `track`, shown as the pill's subtitle. */
  trackPlays: number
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

/**
 * Horizontal shelf of the artists the current user actually listens to most. A featured credit counts
 * for every artist in it, so collaborations surface both names. Ranking is personalized: artists are
 * ordered by the user's own play counts first (then by how many of their tracks they own), and each
 * card's glass pill plays that artist's most-listened track — falling back to their first library
 * track — in one tap, without leaving the page. With no play history the shelf falls back to a
 * language-diverse pick from the user's own library.
 */
function TopArtistsRow() {
  const t = useT()
  const location = useLocation()
  const tracks = useLibrary((s) => s.tracks)
  const overrides = useArtistOverrides((s) => s.artistOverrides)
  const playCounts = useStats((s) => s.tracks)
  const currentId = usePlayer((s) => s.current?.id ?? null)
  const playing = usePlayer((s) => s.status === 'playing')

  const artists = useMemo(() => {
    const byKey = new Map<string, ArtistEntry>()
    for (const track of tracks) {
      const trackPlays = playCounts[track.id]?.plays ?? 0
      for (const name of parseArtists(track.artist)) {
        const key = artistKey(name)
        const entry = byKey.get(key)
        if (!entry) {
          byKey.set(key, { name, count: 1, plays: trackPlays, track, trackPlays })
          continue
        }
        entry.count += 1
        entry.plays += trackPlays
        // The most-listened of the artist's tracks becomes the one featured on the pill.
        if (trackPlays > entry.trackPlays) {
          entry.track = track
          entry.trackPlays = trackPlays
        }
      }
    }
    const list = [...byKey.values()]
    // Rank by the user's own listening first, then by how much of the artist they own — so the
    // shelf reflects each listener's history instead of a fixed order shared by everyone.
    if (list.some((artist) => artist.plays > 0)) {
      return list
        .sort((a, b) => b.plays - a.plays || b.count - a.count || a.name.localeCompare(b.name))
        .slice(0, TOP_ARTISTS)
    }
    return diverseArtists(list).slice(0, TOP_ARTISTS)
  }, [tracks, playCounts])

  if (artists.length === 0) return null

  return (
    <section aria-label={t('home.artists')}>
      <SectionHeading title={t('home.artists')} />
      <ul
        data-no-swipe
        className="-mx-4 flex items-start gap-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0"
      >
        {artists.map((a) => {
          const artistOverride = overrides[artistKey(a.name)]
          const displayName = artistOverride?.displayName ?? a.name
          const showPause = currentId === a.track.id && playing
          const subtitle = a.trackPlays > 0 ? tCount('count.play', a.trackPlays) : t('home.topTrack')
          // Play this exact track: toggle when it is already the current one, otherwise start a
          // one-track artist queue that flows into the rest of the library when it ends.
          const playTrack = () => {
            const player = usePlayer.getState()
            if (player.current?.id === a.track.id) player.togglePlay()
            else player.playQueue([a.track], 0, { type: 'artist', name: a.name })
          }
          return (
            <li key={artistKey(a.name)} className="w-64 shrink-0 sm:w-72">
              <div className="flex flex-col items-center">
                <Link
                  to={artistHref(a.name)}
                  state={{ from: location.pathname }}
                  className="relative block h-44 w-44 overflow-hidden rounded-full border border-line bg-raised transition-shadow duration-300 ease-out hover:shadow-[var(--shadow-float)] sm:h-48 sm:w-48"
                >
                  <ArtistAvatar name={a.name} imageUrl={artistOverride?.imageUrl} />
                  {/* Bottom vignette so the overlaid name always stays legible. */}
                  <span className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
                  <span className="pointer-events-none absolute inset-x-0 bottom-7 truncate px-4 text-center text-base font-bold text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.7)]">
                    {displayName}
                  </span>
                </Link>

                {/* Glass track pill, overlapping the portrait's lower edge. */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation()
                    playTrack()
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      playTrack()
                    }
                  }}
                  className="glass group/pill relative z-10 -mt-5 flex w-full cursor-pointer items-center gap-3 rounded-xl p-2.5 transition-colors hover:border-accent/40"
                >
                  <Artwork track={a.track} className="h-11 w-11 shrink-0 rounded-lg" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-fg">{a.track.title}</p>
                    <p className="truncate text-xs text-dim">{subtitle}</p>
                  </div>
                  <span
                    aria-hidden="true"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition-transform duration-150 group-hover/pill:scale-105"
                  >
                    {showPause ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
                  </span>
                </div>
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
  ],
  genre: [
    { id: 'genre.pop', Icon: HeadphonesIcon, labelKey: 'mood.pop', query: 'pop music hits', keywords: ['pop', 'dance pop', 'synth pop'], lang: 'all', hue: 300 },
    { id: 'genre.rock', Icon: GuitarIcon, labelKey: 'mood.rock', query: 'rock music', keywords: ['rock', 'metal', 'punk', 'indie'], lang: 'all', hue: 0 },
    { id: 'genre.rap', Icon: MicIcon, labelKey: 'mood.rap', query: 'rap hip hop music', keywords: ['rap', 'hip hop', 'hiphop', 'trap'], lang: 'all', hue: 264 },
    { id: 'genre.electronic', Icon: ZapIcon, labelKey: 'genre.electronic', query: 'electronic dance edm', keywords: ['electronic', 'edm', 'house', 'techno'], lang: 'all', hue: 190 },
    { id: 'genre.jazz', Icon: NoteIcon, labelKey: 'genre.jazz', query: 'jazz music', keywords: ['jazz', 'blues', 'soul', 'swing'], lang: 'all', hue: 44 },
  ],
  mood: [
    { id: 'mood.energetic', Icon: ZapIcon, labelKey: 'mood.energetic', query: 'energetic upbeat dance music', keywords: ['energetic', 'upbeat', 'dance', 'party'], lang: 'all', hue: 20 },
    { id: 'mood.night', Icon: MoonIcon, labelKey: 'mood.night', query: 'late night chill music', keywords: ['night', 'late', 'midnight', 'moon'], lang: 'all', hue: 235 },
    { id: 'mood.chill', Icon: CoffeeIcon, labelKey: 'mood.chill', query: 'chill lo-fi music', keywords: ['chill', 'lo-fi', 'lofi', 'relax', 'calm'], lang: 'all', hue: 170 },
    { id: 'mood.romance', Icon: HeartIcon, labelKey: 'mood.romance', query: 'romantic love songs', keywords: ['love', 'romance', 'romantic', 'sevgi', 'muhabbat'], lang: 'all', hue: 340 },
  ],
  activity: [
    { id: 'activity.workout', Icon: FlameIcon, labelKey: 'mood.workout', query: 'workout gym motivation music', keywords: ['workout', 'gym', 'motivation', 'training'], lang: 'all', hue: 12 },
    { id: 'activity.gaming', Icon: GamepadIcon, labelKey: 'mood.gaming', query: 'gaming music beats', keywords: ['gaming', 'game', 'arcade', 'phonk'], lang: 'all', hue: 280 },
    { id: 'activity.study', Icon: CoffeeIcon, labelKey: 'mood.study', query: 'study focus instrumental music', keywords: ['study', 'focus', 'instrumental', 'piano', 'ambient'], lang: 'all', hue: 200 },
    { id: 'activity.party', Icon: HeadphonesIcon, labelKey: 'mood.party', query: 'party dance hits', keywords: ['party', 'dance', 'club', 'remix'], lang: 'all', hue: 48 },
  ],
  language: [
    { id: 'language.uz', Icon: GlobeIcon, labelKey: 'lang.uz', query: 'uzbek songs hits', keywords: [], lang: 'uz', hue: 150 },
    { id: 'language.ru', Icon: GlobeIcon, labelKey: 'lang.ru', query: 'russian songs hits', keywords: [], lang: 'ru', hue: 210 },
    { id: 'language.en', Icon: GlobeIcon, labelKey: 'lang.en', query: 'english songs hits', keywords: [], lang: 'en', hue: 320 },
    { id: 'language.global', Icon: GlobeIcon, labelKey: 'lang.global', query: 'top world hits', keywords: [], lang: 'all', hue: 268 },
  ],
}

/**
 * How many saved library tracks may trail the fresh online hits in a discovery queue. The rest of the
 * queue — and every track at the front — comes from online discovery, so a wave surfaces new music
 * instead of replaying music the user already owns.
 */
const DISCOVERY_LOCAL_TAIL = 5

/**
 * Build a discovery queue for a mood, genre, activity or language wave. Fresh online results lead the
 * queue — the search query is nudged toward the wave's language and the results are filtered to it, so
 * an English wave never plays Russian or Uzbek hits — and only a small, keyword- and language-matched
 * tail of already-saved tracks follows. Everything is deduplicated by normalized `title::artist`, and
 * an "all"-language wave interleaves the online hits so no one language dominates the front.
 */
async function collectMixedTracks(
  query: string,
  keywords: readonly string[],
  filter: LanguageFilter,
): Promise<Track[]> {
  const online = (await searchOnline(withLanguageHint(query, filter))).filter((t) => matchesLanguage(t, filter))

  const plays = useStats.getState().tracks
  const local = useLibrary
    .getState()
    .tracks.filter((t) => trackMatchesKeywords(t, keywords) && matchesLanguage(t, filter))
    .sort((a, b) => (plays[b.id]?.plays ?? 0) - (plays[a.id]?.plays ?? 0))
    .slice(0, DISCOVERY_LOCAL_TAIL)

  const seen = new Set<string>()
  const merged: Track[] = []
  for (const track of [...(filter === 'all' ? blendByLanguage(online) : online), ...local]) {
    const key = trackKey(track)
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(track)
  }
  return merged
}

/**
 * "More discoveries": the category tabs swap the wide wave cards beneath them, and every card is a
 * one-tap gateway. Tapping one builds an online-first, language-matched discovery queue and starts it
 * immediately — a spinner replaces the icon while the lookup runs and the wave currently playing keeps
 * an accent highlight. A quiet toast reports when nothing was found.
 */
function DiscoveriesSection({ onMessage }: { onMessage: (text: string) => void }) {
  const t = useT()
  const [category, setCategory] = useState<DiscoverCategory>('top')
  const [loadingId, setLoadingId] = useState<string | null>(null)
  const [activeId, setActiveId] = useState<string | null>(null)

  const onWaveClick = useCallback(
    async (wave: DiscoveryWave) => {
      if (loadingId) return
      setLoadingId(wave.id)
      setActiveId(wave.id)
      try {
        const tracks = await collectMixedTracks(wave.query, wave.keywords, wave.lang)
        if (tracks.length === 0) {
          setActiveId(null)
          onMessage(t('mood.noResults', { mood: t(wave.labelKey) }))
          return
        }
        usePlayer.getState().playQueue(tracks, 0, { type: 'search', query: withLanguageHint(wave.query, wave.lang) })
      } finally {
        setLoadingId(null)
      }
    },
    [loadingId, t, onMessage],
  )

  return (
    <section aria-label={t('home.discover')}>
      <SectionHeading title={t('home.discover')} />

      <ul
        data-no-swipe
        className="-mx-4 mb-3 flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0"
      >
        {DISCOVER_TABS.map((tab) => {
          const active = tab.id === category
          return (
            <li key={tab.id} className="shrink-0">
              <button
                type="button"
                onClick={() => setCategory(tab.id)}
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

      <ul data-no-swipe className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
        {DISCOVER_WAVES[category].map((wave) => {
          const loading = loadingId === wave.id
          const active = activeId === wave.id
          const Icon = wave.Icon
          return (
            <li key={wave.id} className="w-72 shrink-0 sm:w-80">
              <button
                type="button"
                onClick={() => onWaveClick(wave)}
                disabled={loading}
                aria-busy={loading}
                className={`glass group relative block w-full overflow-hidden rounded-md border p-4 text-left transition-shadow duration-300 hover:shadow-[var(--shadow-float)] ${
                  active ? 'border-accent/60' : 'border-line'
                }`}
              >
                {/* Deterministic hue wash: every wave card reads as its own mood. */}
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-45 transition-opacity duration-300 group-hover:opacity-70"
                  style={{
                    backgroundImage: `linear-gradient(135deg, hsl(${wave.hue} 72% 46% / 0.6), hsl(${(wave.hue + 40) % 360} 60% 18% / 0.12))`,
                  }}
                />
                <span className="relative flex items-center gap-3">
                  <span
                    className="grid h-12 w-12 shrink-0 place-items-center rounded-md bg-black/25 text-fg backdrop-blur-md"
                    style={{ boxShadow: `inset 0 0 0 1px hsl(${wave.hue} 80% 72% / 0.4)` }}
                  >
                    {loading ? (
                      <span className="h-5 w-5 animate-spin rounded-full border-2 border-fg/30 border-t-fg motion-reduce:animate-none" />
                    ) : (
                      <Icon size={22} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-fg">{t(wave.labelKey)}</span>
                    <span className="block truncate text-xs text-dim">{t('discover.blend')}</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition-transform duration-150 group-hover:scale-105 ${
                      active ? 'bg-accent text-on-accent' : 'bg-fg/10 text-fg'
                    }`}
                  >
                    <PlayIcon size={16} />
                  </span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function HomeView() {
  const t = useT()
  const current = usePlayer((s) => s.current)
  const status = usePlayer((s) => s.status)
  const albums = useLibrary((s) => s.albumsById)
  const accountName = useAuth((s) => s.name)
  const accent = useSettings((s) => s.accent)
  const [message, setMessage] = useState<string | null>(null)

  // The whole page is tinted by the cover of whatever is playing right now. A generated cover is
  // re-rendered in the live accent so the aura never keeps the colour it was stored with.
  const artworkSrc = resolveArtwork(
    current?.artwork ?? (current?.albumId ? albums[current.albumId]?.artwork : undefined),
    accent,
  )

  // Auto-dismiss the "no results" toast after a few seconds.
  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(null), 3500)
    return () => window.clearTimeout(timer)
  }, [message])

  return (
    <section className="pt-4 pb-2">
      <div className="pointer-events-none fixed inset-0 -z-10">
        <MeshAura src={artworkSrc} active={status === 'playing'} />
      </div>

      {/* Greeting + page title: desktop only, so mobile opens straight onto interactive content. */}
      <div className="hidden min-w-0 md:block">
        {/* Only greets once the account has a display name, so a signed-out install stays neutral. */}
        {accountName && <p className="text-sm text-dim">{t('auth.welcomeBack', { name: accountName })}</p>}
        <h1 className="min-w-0 text-2xl font-semibold text-fg">{t('home.title')}</h1>
      </div>

      {/* Language-aware discovery waves, right after the artists the user listens to most. */}
      <div className="mt-6 space-y-10">
        <SmartWaveCard />
        <TopArtistsRow />
        <DiscoveriesSection onMessage={setMessage} />
        <PlaylistRow />
        <VibeRow />
        <AlbumRow />
      </div>

      {message && (
        <div
          role="status"
          aria-live="polite"
          className="animate-fade fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+0.75rem)] z-40 md:inset-x-auto md:right-6 md:w-80"
        >
          <div className="hairline rounded-md bg-raised p-3 md:shadow-float">
            <p className="text-sm text-accent">{message}</p>
          </div>
        </div>
      )}
    </section>
  )
}
