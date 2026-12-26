import { useCallback, useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { prefetchTrack } from '@/audio/prefetch'
import { NoteIcon, PauseIcon, PlayIcon } from '@/components/icons'
import { BackIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import { EmptyState, LibraryPending } from '@/components/tracklist/EmptyState'
import { TrackMenu } from '@/components/tracklist/TrackMenu'
import { artistKey, decodeArtistParam, parseArtists } from '@/lib/artists'
import { useArtistImage } from '@/hooks/useArtistImage'
import { formatTime } from '@/lib/format'
import { tCount, useT } from '@/lib/i18n'
import { navigateBack } from '@/lib/nav'
import { peekArtistOnline, searchArtistOnline } from '@/services/discovery'
import { isSameTrack } from '@/services/trackMetadata'
import { useDurations, useTrackDuration } from '@/store/durations'
import { useLibrary } from '@/store/library'
import { useArtistOverrides } from '@/store/artistOverrides'
import { usePlayer } from '@/store/player'
import { useUi } from '@/store/ui'
import type { QueueContext, Track } from '@/data/types'

/**
 * Clean placeholder for an artist with no photo: the page surface with a faint accent glow and a
 * subtle music glyph, so the empty hero still feels considered instead of dissolving into scattered
 * shapes or a bare letter.
 */
function HeroFallback() {
  return (
    <div className="relative grid h-full w-full place-items-center overflow-hidden bg-base">
      <div className="absolute inset-0 bg-[radial-gradient(120%_100%_at_50%_10%,color-mix(in_srgb,var(--color-accent)_22%,transparent),transparent_62%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(90%_70%_at_50%_115%,var(--color-raised-2),transparent_72%)]" />
      <NoteIcon size={44} className="relative text-fg/15" />
    </div>
  )
}

/**
 * Hero image: a manually set / shared artist portrait when one exists, otherwise an automatically
 * fetched free-catalog portrait, otherwise the clean dark surface.
 */
function HeroArt({ name }: { name: string }) {
  const { src: photo, onError } = useArtistImage(name)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  if (photo && failedSrc !== photo) {
    return (
      <img
        src={photo}
        alt=""
        draggable={false}
        decoding="async"
        onError={() => {
          setFailedSrc(photo)
          onError()
        }}
        className="h-full w-full object-cover object-[center_20%]"
      />
    )
  }
  return <HeroFallback />
}

/** Stable empty list, so the merge memo keeps a stable dependency while a lookup is in flight. */
const NO_TRACKS: Track[] = []

/** Uploader / channel filler words that do not change which artist a name refers to. */
const CHANNEL_FILLER = /\b(?:official|music|topic|vevo|records|recordings|channel|tv)\b/g

/** Strip channel filler from a normalised artist key, so "Artist Official" still matches "Artist". */
function bareArtistKey(value: string): string {
  return artistKey(value).replace(CHANNEL_FILLER, ' ').replace(/\s+/g, ' ').trim()
}

/** Whether a credit (or uploader name) resolves to the opened artist after channel filler is removed. */
function matchesArtist(name: string, key: string): boolean {
  if (!key) return false
  if (artistKey(name) === key) return true
  const bare = bareArtistKey(name)
  return Boolean(bare) && bare === bareArtistKey(key)
}

/** Whether an online result is credited to the opened artist by a parsed name match. */
function creditsArtist(track: Track, key: string): boolean {
  if (!key) return false
  if (parseArtists(track.artist).some((name) => matchesArtist(name, key))) return true
  return matchesArtist(track.artist, key)
}

/**
 * Saved library tracks first, then online results not already shown. Deduplication uses the shared
 * canonical identity (artist + core title, durations within ~10s), so the same song never appears
 * twice under two noisy uploads — and a remix / cover of a saved original is dropped, not listed
 * beside it.
 */
function mergeTracks(local: Track[], online: Track[]): Track[] {
  const merged = [...local]
  for (const track of online) {
    if (merged.some((kept) => kept.id === track.id || isSameTrack(kept, track))) continue
    merged.push(track)
  }
  return merged
}

/**
 * One compact tile for the artist grid: a small cover that doubles as an instant play/pause trigger,
 * the title, a duration/source line, and the per-track ⋯ menu.
 */
function ArtistTrackCard({
  track,
  index,
  isCurrent,
  onOpen,
  onToggle,
}: {
  track: Track
  index: number
  isCurrent: boolean
  onOpen: (index: number) => void
  onToggle: (index: number) => void
}) {
  const t = useT()
  // Only the active tile reacts to play/pause, so the rest stay inert.
  const isPlaying = usePlayer((s) => isCurrent && s.status === 'playing')
  const seconds = useTrackDuration(track)

  return (
    <li className="snap-start">
      <div
        role="button"
        tabIndex={0}
        aria-current={isCurrent || undefined}
        onClick={() => onOpen(index)}
        // Warm the stream while the pointer / focus rests here, so a click starts without a resolve.
        onPointerEnter={() => {
          if (track.online) prefetchTrack(track)
        }}
        onFocus={() => {
          if (track.online) prefetchTrack(track)
        }}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault()
            onOpen(index)
          }
        }}
        className={`hairline group flex cursor-pointer items-center gap-3 rounded-md p-2.5 transition-colors duration-200 hover:bg-raised-2 focus-visible:bg-raised-2 ${
          isCurrent ? 'bg-accent/[0.06]' : 'bg-raised/40'
        }`}
      >
        <span className="relative h-12 w-12 shrink-0">
          <Artwork track={track} className="h-12 w-12" />
          <button
            type="button"
            aria-label={isCurrent && isPlaying ? t('action.pause') : t('action.play')}
            onClick={(e) => {
              e.stopPropagation()
              onToggle(index)
            }}
            className={`absolute inset-0 grid place-items-center rounded-sm bg-black/55 transition-opacity duration-200 hover:bg-black/70 focus-visible:opacity-100 ${
              isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            }`}
          >
            {isCurrent && isPlaying ? (
              <PauseIcon size={16} className="text-accent" />
            ) : (
              <PlayIcon size={16} className={isCurrent ? 'text-accent' : 'text-white'} />
            )}
          </button>
        </span>

        <span className="min-w-0 flex-1">
          <span className={`block truncate text-sm ${isCurrent ? 'text-accent' : 'text-fg'}`}>{track.title}</span>
          <span className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-dim">
            <span className="tnum">{seconds ? formatTime(seconds) : '–:––'}</span>
          </span>
        </span>

        <TrackMenu track={track} />
      </div>
    </li>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="font-mono text-[11px] uppercase tracking-wider text-dim">{label}</dt>
      <dd className="tnum mt-1 text-lg font-semibold text-fg">{value}</dd>
    </div>
  )
}

/** "2 h 14 min" / "48 min" — a friendly total length for the stats panel. */
function formatLength(seconds: number): string {
  const mins = Math.round(seconds / 60)
  const hours = Math.floor(mins / 60)
  const rest = mins % 60
  return hours > 0 ? `${hours} h ${rest} min` : `${rest} min`
}

/**
 * Clean artist stats panel: track count and total length, without splitting tracks by source.
 */
function ArtistStats({ tracks }: { tracks: Track[] }) {
  const t = useT()
  const durations = useDurations((s) => s.bySrc)

  const stats = useMemo(() => {
    let total = 0
    for (const track of tracks) {
      total += durations[track.src] ?? track.duration ?? 0
    }
    return { count: tracks.length, total }
  }, [tracks, durations])

  return (
    <section className="mt-10" aria-label={t('artist.stats.title')}>
      <h2 className="mb-3 text-sm font-medium uppercase tracking-wider text-dim">{t('artist.stats.title')}</h2>
      <div className="hairline rounded-md bg-raised/40 p-5">
        <dl className="grid grid-cols-2 gap-x-4 gap-y-5">
          <Stat label={t('artist.stats.tracks')} value={String(stats.count)} />
          <Stat label={t('artist.stats.length')} value={stats.total > 0 ? formatLength(stats.total) : '–'} />
        </dl>
      </div>
    </section>
  )
}

export function ArtistView() {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const { name = '' } = useParams<{ name: string }>()
  const status = useLibrary((s) => s.status)
  const tracks = useLibrary((s) => s.tracks)

  const artistName = decodeArtistParam(name)
  const key = artistKey(artistName)

  // Manual overrides (photo / bio / display name) win over the API-lookup values. The selector must
  // not return `?? {}` — that allocates a fresh object every render and sends Zustand into an
  // infinite re-render loop. `undefined` (a stable primitive) is handled with optional chaining.
  const override = useArtistOverrides((s) => s.artistOverrides[key])
  // Saved tracks credited to this artist. A credit like "Каспийский Груз feat. Гио Пика" surfaces
  // under both artists: a track matches when any of its parsed names resolves to the same key.
  const localTracks = useMemo(
    () => tracks.filter((track) => parseArtists(track.artist).some((a) => artistKey(a) === key)),
    [tracks, key],
  )

  // Opening a profile also searches the online catalogue — the same public API the search bar uses —
  // so an artist page shows everything available, not only what was saved locally.
  const [online, setOnline] = useState<{ for: string; tracks: Track[] } | null>(null)

  // A cached lookup for this artist is read during render, so opening a profile paints its online
  // tracks at 0 ms while the search below still runs and revalidates them. Reading the cache here
  // (rather than via a synchronous `setState` in the effect) keeps the first render already complete.
  const cachedOnline = useMemo(() => {
    const hit = peekArtistOnline(artistName)
    return hit ? hit.filter((track) => creditsArtist(track, key)) : null
  }, [artistName, key])

  useEffect(() => {
    // Switching artist aborts the previous lookup, so the abandoned network request stops instead of
    // resolving into a page the user has already left.
    const controller = new AbortController()
    void searchArtistOnline(artistName, controller.signal)
      .then((results) => {
        if (controller.signal.aborted) return
        // The search is deliberately broad, so keep only results actually credited to this artist.
        setOnline({ for: artistName, tracks: results.filter((track) => creditsArtist(track, key)) })
      })
      .catch(() => {
        // A failed online search (offline / CORS) is non-fatal: the page still shows saved tracks.
        if (controller.signal.aborted) return
        setOnline({ for: artistName, tracks: [] })
      })
    return () => controller.abort()
  }, [artistName, key])

  // Results are tagged with the artist they belong to, so switching profiles reads as "loading"
  // until the new lookup lands instead of showing the previous artist's tracks for a frame. Until
  // then the freshly read cache stands in, so a revisited profile never shows that gap at all.
  const onlineReady = online?.for === artistName
  const onlineTracks = onlineReady ? (online?.tracks ?? NO_TRACKS) : (cachedOnline ?? NO_TRACKS)

  // Saved library tracks first, then any online track not already shown (deduped by id and by song).
  const artistTracks = useMemo(() => mergeTracks(localTracks, onlineTracks), [localTracks, onlineTracks])

  const context = useMemo<QueueContext>(() => ({ type: 'artist', name: artistName }), [artistName])

  const currentTrack = usePlayer((s) => s.current)
  const currentId = currentTrack?.id ?? null
  const isPlaying = usePlayer((s) => s.status === 'playing')

  // The main artist button reflects this artist's own playback, not only any song playing app-wide.
  const currentMatchesArtist = currentTrack
    ? artistTracks.some((track) => track.id === currentTrack.id) || creditsArtist(currentTrack, key)
    : false
  const playingArtist = isPlaying && currentMatchesArtist

  // Tile body: select the track (if needed) and open the full-screen player.
  const openTrack = useCallback(
    (index: number) => {
      const player = usePlayer.getState()
      if (player.current?.id !== artistTracks[index]?.id) player.playQueue(artistTracks, index, context)
      useUi.getState().openNowPlaying()
    },
    [artistTracks, context],
  )

  // Cover-art overlay: instant play/pause without leaving the grid.
  const toggleTrack = useCallback(
    (index: number) => {
      const player = usePlayer.getState()
      if (player.current?.id === artistTracks[index]?.id) player.togglePlay()
      else player.playQueue(artistTracks, index, context)
    },
    [artistTracks, context],
  )

  // An empty match is either "still loading" or genuinely no such artist. The two look nothing
  // alike, so the pending case gets a spinner: the not-found copy (and its "not found" body) must
  // never appear for a frame while the library or the online lookup is still in flight.
  if (artistTracks.length === 0) {
    if (status !== 'ready' || !onlineReady) {
      return (
        <section className="pt-5">
          <LibraryPending status={status} />
        </section>
      )
    }
    return (
      <section className="pt-5">
        <EmptyState title={t('artist.notFound')} body={t('artist.notFound.body')} />
        <button
          type="button"
          onClick={() => navigateBack(navigate, location, '/')}
          className="text-sm text-accent"
        >
          {t('action.back')}
        </button>
      </section>
    )
  }

  const play = () => {
    const player = usePlayer.getState()
    if (playingArtist && player.current) {
      player.pause()
      return
    }
    // If this artist's track is active but paused/stopped/errored, resume it cleanly.
    const activeIndex = player.current
      ? artistTracks.findIndex((track) => track.id === player.current?.id)
      : -1
    if (activeIndex >= 0 && player.status !== 'playing') {
      player.play()
      return
    }
    // Otherwise start this artist's catalogue in order from the first track.
    usePlayer.setState({ shuffle: false })
    player.playQueue(artistTracks, 0, context)
  }

  // Prefer the origin the linking view recorded in `location.state` — a deep arrival (search → artist
  // A → artist B) then returns to the artist the user was just looking at instead of Home. Falling
  // back to the history stack covers links that carry no state; `navigateBack` handles both.
  const goBack = () => navigateBack(navigate, location, '/')

  return (
    <section className="pb-6">
      {/* Immersive hero: an ambient, blurred copy of the portrait washes colour across the header,
          the portrait itself floats above it, and edge vignettes dissolve the whole thing into the
          page — no boxed frame, no hard borders. It breaks out of the gutter on phones. */}
      <div className="-mx-4 sm:-mx-6 lg:mx-0">
        <header className="relative overflow-hidden">
          <div aria-hidden="true" className="hero-wash absolute inset-0">
            <div className="absolute inset-0 scale-125 blur-3xl saturate-150">
              <HeroArt name={artistName} />
            </div>
            <div className="absolute inset-0 bg-base/70" />
            <div className="absolute inset-0 bg-gradient-to-r from-base via-transparent to-base" />
            <div className="absolute inset-0 bg-gradient-to-t from-base via-base/20 to-transparent" />
          </div>

          {/* Steps back to wherever the user came from (the sheet, a list, another artist page);
              the not-found branch below keeps its plain link for a directly-opened URL. */}
          <button
            type="button"
            onClick={goBack}
            aria-label={t('action.back')}
            className="absolute left-4 top-[max(1rem,env(safe-area-inset-top))] z-20 grid h-10 w-10 cursor-pointer place-items-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors duration-200 ease-out hover:bg-black/70 hover:text-accent sm:left-6 lg:left-0"
          >
            <BackIcon size={18} />
          </button>

          <div className="relative z-10 flex flex-col items-center px-4 pb-8 pt-16 text-center sm:px-6 lg:px-0">
            <div className="h-32 w-32 overflow-hidden rounded-full shadow-[var(--shadow-float)] ring-1 ring-fg/15 sm:h-40 sm:w-40 lg:h-48 lg:w-48">
              <HeroArt name={artistName} />
            </div>
            <p className="mt-5 font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{t('artist.label')}</p>
            <h1 className="mt-1 break-words text-3xl font-semibold text-fg sm:text-4xl">
              {override?.displayName ?? artistName}
            </h1>
            <p className="tnum mt-1 font-mono text-xs text-dim">{tCount('count.track', artistTracks.length)}</p>
            <button
              type="button"
              onClick={play}
              aria-label={playingArtist ? t('action.pause') : t('action.play')}
              aria-pressed={playingArtist}
              className="mt-4 inline-flex h-10 cursor-pointer items-center gap-2 rounded-full bg-accent px-5 text-sm font-medium text-on-accent transition-opacity hover:opacity-90"
            >
              {playingArtist ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
              {playingArtist ? t('action.pause') : t('action.play')}
            </button>
          </div>
        </header>
      </div>

      <div className="mt-8">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="font-mono text-[11px] uppercase tracking-[0.18em] text-dim">
            {tCount('count.track', artistTracks.length)}
          </h2>
          {/* The online catalogue is fetched on open; a quiet line keeps the page from looking final
              while more of the artist's tracks are still arriving. */}
          {!onlineReady && <span className="text-xs text-dim">{t('search.searching')}</span>}
        </div>
        {/* A horizontal, three-row carousel: tracks fill top-to-bottom then flow to the next column,
            so the whole catalogue is browsable with a sideways swipe instead of a very tall page. */}
        <ul
          data-no-swipe
          className="grid snap-x grid-flow-col grid-rows-3 auto-cols-[85%] gap-3 overflow-x-auto pb-3 sm:auto-cols-[320px]"
        >
          {artistTracks.map((track, i) => (
            <ArtistTrackCard
              key={track.id}
              track={track}
              index={i}
              isCurrent={track.id === currentId}
              onOpen={openTrack}
              onToggle={toggleTrack}
            />
          ))}
        </ul>
      </div>

      <ArtistStats tracks={artistTracks} />
    </section>
  )
}
