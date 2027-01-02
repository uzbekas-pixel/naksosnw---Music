import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { prefetchTrack } from '@/audio/prefetch'
import { NoteIcon, PauseIcon, PlayIcon } from '@/components/icons'
import { BackIcon, HeadphonesIcon, TrashIcon } from '@/components/icons-extra'
import { ArtistAvatar } from '@/components/artist/ArtistAvatar'
import { ArtistLikeButton } from '@/components/artist/ArtistLikeButton'
import { Artwork } from '@/components/player/Artwork'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { EmptyState, LibraryPending } from '@/components/tracklist/EmptyState'
import { TrackMenu } from '@/components/tracklist/TrackMenu'
import { MusicVideoRow } from '@/components/video/MusicVideoRow'
import { artistCreditMatches, artistHref, artistKey, decodeArtistParam } from '@/lib/artists'
import { useArtistImage } from '@/hooks/useArtistImage'
import { useAdminAccess } from '@/lib/adminAccess'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'
import { useArtistMusicVideos } from '@/hooks/useMusicVideos'
import { formatTime } from '@/lib/format'
import { tCount, useT } from '@/lib/i18n'
import { navigateBack } from '@/lib/nav'
import { deleteAdminArtist, formatArtistCatalogError } from '@/services/artistCatalog'
import { filterArtistDiscography } from '@/services/artistOwnership'
import { fetchArtistFans } from '@/services/artistStats'
import { peekArtistOnline, searchArtistOnline } from '@/services/discovery'
import { fetchSimilarArtists, peekSimilarArtists } from '@/services/similarArtists'
import { cleanTrackMetadata, hasDerivativeEdit, isGenericTrackTitle, isNonArtistName, isUploaderLikeArtist, trackIdentityKey, variantNoise } from '@/services/trackMetadata'
import { hasTrackOverride } from '@/services/trackOverrides'
import { useTrackDuration } from '@/store/durations'
import { useHistory } from '@/store/history'
import { useLibrary } from '@/store/library'
import { useArtistCatalog } from '@/store/artistCatalog'
import { useArtistOverrides } from '@/store/artistOverrides'
import { usePlayer } from '@/store/player'
import { useUi } from '@/store/ui'
import type { Album, QueueContext, Track } from '@/data/types'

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
        src={imageSrc(photo)}
        alt=""
        draggable={false}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={(event) => {
          if (isProxyFailure(event.currentTarget, photo)) {
            setFailedSrc(photo)
            onError()
          }
        }}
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
const NO_TRACK_IDS: string[] = []

/** Grouped integer display: 1234 becomes 1,234. */
function formatCount(value: number): string {
  try {
    return new Intl.NumberFormat().format(value)
  } catch {
    return String(value)
  }
}

/** Whether an online result is genuinely credited to the opened artist (strict exact credit). */
function creditsArtist(track: Track, target: string): boolean {
  return artistCreditMatches(track.artist, target)
}

/** Same song identity: same canonical artist + core title (ignoring duration details). */
function sameSongKey(a: Track, b: Track): boolean {
  return trackIdentityKey(a.artist, a.title) === trackIdentityKey(b.artist, b.title)
}

/** Quality of a row, so a duplicate merge keeps the cleaner / official copy of a song. */
function trackQuality(track: Track): number {
  let score = 0
  if (track.duration && track.duration >= 90 && track.duration <= 480) score += 20
  if (hasDerivativeEdit(track.title)) score -= 100
  score -= Math.min(240, variantNoise(track.title, track.artist))
  return score
}

/**
 * Saved library tracks first, then online results not already shown. Deduplication uses the same
 * track ID and canonical artist + title identity, so the same song never appears twice. When both
 * a local and an online row exist for one song, the cleaner / official copy is kept so a noisy
 * local copy never shadows the genuine release.
 */
function mergeTracks(local: Track[], online: Track[]): Track[] {
  const merged = [...local]
  for (const track of online) {
    const existing = merged.findIndex((kept) => kept.id === track.id || sameSongKey(kept, track))
    if (existing === -1) {
      merged.push(track)
      continue
    }
    if (trackQuality(track) > trackQuality(merged[existing])) merged[existing] = track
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

/** One album tile: cover opens the album page; the corner button plays the album right away. */
function ArtistAlbumCard({ album, albumTracks }: { album: Album; albumTracks: Track[] }) {
  const t = useT()
  const location = useLocation()
  const playAlbum = () => {
    if (albumTracks.length === 0) return
    usePlayer.getState().playQueue(albumTracks, 0, { type: 'album', id: album.id })
  }
  return (
    <li className="relative w-36 shrink-0 sm:w-40">
      <Link to={`/albums/${album.id}`} state={{ from: location.pathname }} className="group block">
        <PlaylistCover
          trackIds={NO_TRACK_IDS}
          name={album.title}
          artwork={album.artwork}
          className="aspect-square w-full"
        />
        <p className="mt-2.5 truncate text-sm text-fg transition-colors group-hover:text-accent">{album.title}</p>
        <p className="tnum truncate text-xs text-dim">
          {album.year ? `${album.year} · ` : ''}
          {tCount('count.track', albumTracks.length)}
        </p>
      </Link>
      <button
        type="button"
        onClick={playAlbum}
        aria-label={`${t('action.play')}: ${album.title}`}
        title={t('action.play')}
        className="absolute right-2 top-2 grid h-9 w-9 cursor-pointer place-items-center rounded-full bg-black/60 text-white backdrop-blur-md transition-colors hover:bg-accent hover:text-on-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
      >
        <PlayIcon size={15} />
      </button>
    </li>
  )
}

/**
 * One circular recommended artist: a large portrait with the like badge over its top-right corner;
 * tapping the portrait/name opens that artist's page. The badge is a sibling of the link (not nested
 * inside it), so it toggles the like without navigating and never clips against the card edge.
 */
function SimilarArtistCard({ name }: { name: string }) {
  const location = useLocation()
  return (
    <li className="relative w-28 shrink-0 sm:w-32">
      <Link
        to={artistHref(name)}
        state={{ from: location.pathname }}
        title={name}
        className="group flex flex-col items-center gap-2 text-center focus-visible:outline-none"
      >
        <ArtistAvatar
          name={name}
          className="h-28 w-28 text-xl transition-colors group-hover:border-accent/60 group-focus-visible:ring-2 group-focus-visible:ring-accent/70 sm:h-32 sm:w-32"
        />
        <span className="w-full truncate text-xs text-fg transition-colors group-hover:text-accent">{name}</span>
      </Link>
      <ArtistLikeButton
        name={name}
        compact
        tone="overlay"
        size={14}
        className="absolute right-0 top-0 z-10 shadow-[0_4px_12px_-4px_rgba(0,0,0,0.65)] sm:right-0.5 sm:top-0.5"
      />
    </li>
  )
}

export function ArtistView() {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const { allowed: isAdmin, canPublish } = useAdminAccess()
  const { name = '' } = useParams<{ name: string }>()
  const status = useLibrary((s) => s.status)
  const tracks = useLibrary((s) => s.tracks)
  const albumsById = useLibrary((s) => s.albumsById)
  const historyEntries = useHistory((s) => s.entries)

  const artistName = decodeArtistParam(name)
  const key = artistKey(artistName)
  // A fake uploader / label / generic phrase is never a real artist profile, even if some raw row
  // credits it. A globally deleted artist is hidden everywhere, including a direct profile link.
  const catalogEntries = useArtistCatalog((s) => s.entries)
  const deletedArtist = Boolean(catalogEntries[key]?.deleted)
  const blockedArtist = isNonArtistName(artistName) || deletedArtist

  // Known context for this artist: library tracks plus listening history. Used to separate the
  // right artist from same-name namesakes (provider artist ID, language/script, collaborators).
  const knownTracks = useMemo(
    () => [...tracks, ...historyEntries.map((entry) => entry.track)],
    [tracks, historyEntries],
  )

  // Manual overrides (photo / bio / display name) win over the API-lookup values. The selector must
  // not return `?? {}` — that allocates a fresh object every render and sends Zustand into an
  // infinite re-render loop. `undefined` (a stable primitive) is handled with optional chaining.
  const override = useArtistOverrides((s) => s.artistOverrides[key])
  // Saved tracks genuinely credited to this artist. A credit like "Каспийский Груз feat. Гио Пика"
  // surfaces under both artists, but a group page never picks up a single member's solo tracks (and
  // the other way round). Admin-edited titles/artists stay verbatim, raw rows are cleaned, generic
  // junk is dropped, and the same song is listed once.
  const localTracks = useMemo(() => {
    if (blockedArtist) return []
    const cleaned: Track[] = []
    for (const track of tracks) {
      if (!creditsArtist(track, key)) continue
      const overridden = hasTrackOverride(track.id)
      const title = overridden ? track.title : cleanTrackMetadata(track.title, track.artist).title || track.title
      if (!title || (!overridden && isGenericTrackTitle(title))) continue
      cleaned.push(title === track.title ? track : { ...track, title })
    }
    return filterArtistDiscography(artistName, cleaned, knownTracks)
  }, [tracks, key, artistName, knownTracks, blockedArtist])

  // Opening a profile also searches the online catalogue — the same public API the search bar uses —
  // so an artist page shows everything available, not only what was saved locally.
  const [online, setOnline] = useState<{ for: string; tracks: Track[]; failed?: boolean } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  // A cached lookup for this artist is read during render, so opening a profile paints its online
  // tracks at 0 ms while the search below still runs and revalidates them. Reading the cache here
  // (rather than via a synchronous `setState` in the effect) keeps the first render already complete.
  const cachedOnline = useMemo(() => {
    if (blockedArtist) return null
    const hit = peekArtistOnline(artistName)
    return hit ? filterArtistDiscography(artistName, hit, knownTracks) : null
  }, [artistName, knownTracks, blockedArtist])

  useEffect(() => {
    // Switching artist aborts the previous lookup, so the abandoned network request stops instead of
    // resolving into a page the user has already left.
    const controller = new AbortController()
    if (blockedArtist) return () => controller.abort()
    void searchArtistOnline(artistName, controller.signal)
      .then((results) => {
        if (controller.signal.aborted) return
        // The search is deliberately broad, so keep only results that pass ownership checks
        // (exact provider artist ID, or name plus language/collaborator context) for this artist.
        setOnline({ for: artistName, tracks: filterArtistDiscography(artistName, results, knownTracks) })
      })
      .catch(() => {
        // A failed online search (offline / CORS) is non-fatal: keep any cached tracks instead of
        // overwriting them with an empty list, and flag the failure so an empty page is not
        // mistaken for "this artist does not exist".
        if (controller.signal.aborted) return
        const fallback = peekArtistOnline(artistName)
        setOnline({
          for: artistName,
          tracks: fallback ? filterArtistDiscography(artistName, fallback, knownTracks) : [],
          failed: true,
        })
      })
    return () => controller.abort()
  }, [artistName, key, knownTracks, blockedArtist])

  // Results are tagged with the artist they belong to, so switching profiles reads as "loading"
  // until the new lookup lands instead of showing the previous artist's tracks for a frame. Until
  // then, the freshly read cache stands in, so a revisited profile never shows that gap at all.
  const onlineReady = blockedArtist || online?.for === artistName
  const onlineTracks = blockedArtist
    ? NO_TRACKS
    : onlineReady
      ? (online?.tracks ?? NO_TRACKS)
      : (cachedOnline ?? NO_TRACKS)

  // Saved library tracks first, then any online track not already shown (deduped by id and by song).
  const artistTracks = useMemo(() => mergeTracks(localTracks, onlineTracks), [localTracks, onlineTracks])

  // Real public listener count from the catalogue (24-hour cache); `null` hides the line gracefully.
  const [audience, setAudience] = useState<{ for: string; fans: number | null } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    void fetchArtistFans(artistName, controller.signal).then((fans) => {
      if (!controller.signal.aborted) setAudience({ for: artistName, fans })
    })
    return () => controller.abort()
  }, [artistName])
  const listenerCount = audience?.for === artistName ? audience.fans : null

  // Albums belong to the artist when one of the artist's own tracks points at a library album.
  const artistAlbums = useMemo(() => {
    const out: { album: Album; tracks: Track[] }[] = []
    const index = new Map<string, number>()
    for (const track of artistTracks) {
      if (!track.albumId) continue
      const album = albumsById[track.albumId]
      if (!album) continue
      const existing = index.get(album.id)
      if (existing !== undefined) {
        out[existing].tracks.push(track)
        continue
      }
      index.set(album.id, out.length)
      out.push({ album, tracks: [track] })
    }
    return out
  }, [artistTracks, albumsById])

  // Official-style clips for this artist; an empty list omits the section cleanly.
  const clips = useArtistMusicVideos([artistName], artistTracks.length > 0)

  // Style-matched recommended artists (provider related pool + local language neighbours).
  const [similarState, setSimilarState] = useState<{ for: string; names: string[] } | null>(null)
  const cachedSimilar = useMemo(() => peekSimilarArtists(artistName), [artistName])
  useEffect(() => {
    const controller = new AbortController()
    void fetchSimilarArtists(artistName, artistTracks, tracks, controller.signal).then((names) => {
      if (!controller.signal.aborted) setSimilarState({ for: artistName, names })
    })
    return () => controller.abort()
  }, [artistName, artistTracks, tracks])
  const similarNames = useMemo(() => {
    const raw = similarState?.for === artistName ? similarState.names : (cachedSimilar ?? [])
    const seen = new Set<string>()
    const out: string[] = []
    for (const name of raw) {
      const clean = name.trim()
      if (!clean || isNonArtistName(clean) || isUploaderLikeArtist(clean) || artistCreditMatches(clean, artistName)) continue
      const similarKey = artistKey(clean)
      if (!similarKey || seen.has(similarKey) || catalogEntries[similarKey]?.deleted) continue
      seen.add(similarKey)
      out.push(clean)
    }
    return out
  }, [similarState, artistName, cachedSimilar, catalogEntries])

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
    if (online?.for === artistName && online.failed) {
      return (
        <section className="pt-5">
          <EmptyState title={t('search.failed')} body={t('search.retry')} />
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

  const deleteArtist = async () => {
    if (!isAdmin) return
    setDeleting(true)
    setDeleteError('')
    try {
      await deleteAdminArtist(artistName, canPublish)
      navigate('/', { replace: true })
    } catch (err) {
      console.warn('[artist] could not delete artist', err)
      setDeleteError(`${t('admin.deleteArtist.failed')} ${formatArtistCatalogError(err)}`)
      setDeleting(false)
    }
  }

  return (
    <section className="pb-6">
      {/* Immersive hero: an ambient, blurred copy of the portrait washes colour across the header,
          the portrait itself floats above it, and edge vignettes dissolve the whole thing into the
          page — no boxed frame, no hard borders. It breaks out of the gutter on phones.

          Mobile (< md) swaps the small round portrait for a large full-bleed top image that fades
          through a blurred gradient into the page surface, so the name and controls stay crisp.
          Desktop (md and up) keeps the existing centered-circle layout unchanged. */}
      <div className="-mx-4 sm:-mx-6 lg:mx-0">
        <header className="relative overflow-hidden">
          <div aria-hidden="true" className="hero-wash absolute inset-0 hidden md:block">
            <div className="absolute inset-0 scale-125 blur-3xl saturate-150">
              <HeroArt name={artistName} />
            </div>
            <div className="absolute inset-0 bg-base/70" />
            <div className="absolute inset-0 bg-gradient-to-r from-base via-transparent to-base" />
            <div className="absolute inset-0 bg-gradient-to-t from-base via-base/20 to-transparent" />
          </div>

          {/* Mobile-only large top artwork with a smooth blurred bottom fade. */}
          <div aria-hidden="true" className="absolute inset-x-0 top-0 h-[min(88vw,400px)] md:hidden">
            <HeroArt name={artistName} />
            <div className="absolute inset-0 bg-gradient-to-b from-black/25 via-transparent to-transparent" />
            <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-base via-base/75 to-transparent" />
            <div className="absolute inset-x-0 bottom-0 h-32 backdrop-blur-xl [mask-image:linear-gradient(to_top,black_35%,transparent)] [-webkit-mask-image:linear-gradient(to_top,black_35%,transparent)]" />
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

          <div className="relative z-10 flex flex-col items-center px-4 pb-8 pt-[min(58vw,220px)] text-center sm:px-6 md:pt-16 lg:px-0">
            <div className="hidden h-32 w-32 overflow-hidden rounded-full shadow-[var(--shadow-float)] ring-1 ring-fg/15 md:block sm:h-40 sm:w-40 lg:h-48 lg:w-48">
              <HeroArt name={artistName} />
            </div>
            <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-dim md:mt-5">{t('artist.label')}</p>
            <h1 className="mt-1 break-words text-3xl font-semibold text-fg sm:text-4xl">
              {override?.displayName ?? artistName}
            </h1>
            <p className="tnum mt-1 font-mono text-xs text-dim">{tCount('count.track', artistTracks.length)}</p>
            {listenerCount !== null && listenerCount > 0 && (
              <p className="tnum mt-1 inline-flex items-center gap-1.5 font-mono text-xs text-dim">
                <HeadphonesIcon size={13} className="shrink-0 text-accent" />
                <span>{t('artist.listeners', { n: formatCount(listenerCount) })}</span>
              </p>
            )}
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={play}
                aria-label={playingArtist ? t('action.pause') : t('action.play')}
                aria-pressed={playingArtist}
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full bg-accent px-5 text-sm font-medium text-on-accent transition-opacity hover:opacity-90"
              >
                {playingArtist ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
                {playingArtist ? t('action.pause') : t('action.play')}
              </button>
              <ArtistLikeButton name={artistName} large tone="surface" size={18} />
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete(true)
                    setDeleteError('')
                  }}
                  disabled={deleting}
                  className="hairline inline-flex h-10 cursor-pointer items-center gap-2 rounded-full bg-raised/60 px-4 text-xs font-medium text-accent backdrop-blur-sm transition-colors hover:bg-raised-2 disabled:opacity-50"
                >
                  <TrashIcon size={14} />
                  {t('admin.deleteArtist')}
                </button>
              )}
            </div>
            {isAdmin && confirmDelete && (
              <div
                role="alertdialog"
                aria-label={t('admin.deleteArtist')}
                className="hairline mt-3 w-full max-w-sm min-w-0 rounded-xl border border-line bg-base/80 p-3 text-left backdrop-blur-md"
              >
                <p className="break-words text-xs font-semibold text-fg">
                  {t('admin.deleteArtist.confirmTitle', { name: override?.displayName ?? artistName })}
                </p>
                <p className="mt-1 text-[11px] leading-relaxed text-dim">
                  {t('admin.deleteArtist.confirmBody')}
                </p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    disabled={deleting}
                    className="hairline rounded-xl bg-raised/40 px-3.5 py-2 text-xs font-medium text-fg transition-colors hover:bg-raised-2 disabled:opacity-50"
                  >
                    {t('admin.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteArtist()}
                    disabled={deleting}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-red-500 px-3.5 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    <TrashIcon size={14} />
                    {deleting ? t('admin.deleteArtist.deleting') : t('admin.deleteArtist.confirm')}
                  </button>
                </div>
              </div>
            )}
            {deleteError && (
              <p role="alert" className="mt-2 max-w-sm break-words text-xs text-accent">
                {deleteError}
              </p>
            )}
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

      {artistAlbums.length > 0 && (
        <section className="mt-10" aria-label={t('artist.albums')}>
          <h2 className="mb-3 font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{t('artist.albums')}</h2>
          <ul
            data-no-swipe
            className="flex snap-x gap-3 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {artistAlbums.map(({ album, tracks: albumTracks }) => (
              <ArtistAlbumCard key={album.id} album={album} albumTracks={albumTracks} />
            ))}
          </ul>
        </section>
      )}

      {clips.length > 0 && (
        <section className="mt-10" aria-label={t('artist.clips')}>
          <h2 className="mb-3 font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{t('artist.clips')}</h2>
          <MusicVideoRow videos={clips} />
        </section>
      )}

      {similarNames.length > 0 && (
        <section className="mt-10" aria-label={t('artist.similar')}>
          <h2 className="mb-3 font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{t('artist.similar')}</h2>
          <ul
            data-no-swipe
            className="flex snap-x gap-4 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {similarNames.map((similarName) => (
              <SimilarArtistCard key={similarName} name={similarName} />
            ))}
          </ul>
        </section>
      )}
    </section>
  )
}
