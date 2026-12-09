import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { NoteIcon, PauseIcon, PlayIcon } from '@/components/icons'
import { ArrowUpRightIcon, BackIcon } from '@/components/icons-extra'
import { CloseIcon } from '@/components/icons'
import { createPortal } from 'react-dom'
import { Artwork } from '@/components/player/Artwork'
import { IconButton } from '@/components/ui/IconButton'
import { EmptyState, LibraryPending } from '@/components/tracklist/EmptyState'
import { TrackMenu } from '@/components/tracklist/TrackMenu'
import { useArtistAvatar } from '@/hooks/useArtistAvatar'
import { useArtistBio } from '@/hooks/useArtistBio'
import type { ArtistBio } from '@/services/artistBio'
import { artistKey, decodeArtistParam, parseArtists } from '@/lib/artists'
import { formatTime } from '@/lib/format'
import { tCount, useT } from '@/lib/i18n'
import { navigateBack } from '@/lib/nav'
import { searchOnline } from '@/services/discovery'
import { useDurations, useTrackDuration } from '@/store/durations'
import { normalize, useLibrary } from '@/store/library'
import { useAdmin, type ArtistOverride } from '@/store/admin'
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
 * Hero image: the verified artist portrait when one was found, otherwise the clean dark surface.
 * No track artwork or placeholder stands in — an unverified image would misrepresent the artist.
 */
function HeroArt({ name }: { name: string }) {
  // A manual override wins over the Wikipedia / Deezer photo lookup.
  const override = useAdmin((s) => s.artistOverrides[artistKey(name)]?.imageUrl)
  const apiPhoto = useArtistAvatar(name)
  const photo = override || apiPhoto
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  if (photo && failedSrc !== photo) {
    return (
      <img
        src={photo}
        alt=""
        draggable={false}
        onError={() => setFailedSrc(photo)}
        className="h-full w-full object-cover object-[center_20%]"
      />
    )
  }
  return <HeroFallback />
}

/** Stable empty list, so the merge memo keeps a stable dependency while a lookup is in flight. */
const NO_TRACKS: Track[] = []

/** "title|artist" with case, accents and punctuation folded — the dedupe key across providers. */
function songKey(track: Track): string {
  return `${normalize(track.title)}|${normalize(track.artist)}`
}

/** Whether an online result is credited to the opened artist: an exact parsed name, or a superset. */
function creditsArtist(track: Track, key: string): boolean {
  if (!key) return false
  return parseArtists(track.artist).some((name) => {
    const k = artistKey(name)
    return k === key || k.includes(key)
  })
}

/** Saved library tracks first, then online results not already shown (by id or by normalized song). */
function mergeTracks(local: Track[], online: Track[]): Track[] {
  const ids = new Set(local.map((t) => t.id))
  const songs = new Set(local.map(songKey))
  const merged = [...local]
  for (const track of online) {
    const song = songKey(track)
    if (ids.has(track.id) || songs.has(song)) continue
    ids.add(track.id)
    songs.add(song)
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
  const badge = track.local ? t('badge.local') : track.online ? t('badge.online') : null

  return (
    <li className="snap-start">
      <div
        role="button"
        tabIndex={0}
        aria-current={isCurrent || undefined}
        onClick={() => onOpen(index)}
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
            {badge && <span className="uppercase tracking-wider text-dim/70">{badge}</span>}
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
 * "About the artist": a fetched Wikipedia summary when one exists, otherwise a clean stats panel —
 * track count, total length and the saved-vs-online breakdown — so the section is never empty.
 */
function ArtistAbout({ name, tracks }: { name: string; tracks: Track[] }) {
  const t = useT()
  // A manual biography wins over the Wikipedia summary.
  const overrideBio = useAdmin((s) => s.artistOverrides[artistKey(name)]?.bio)
  const { bio: wikiBio, loading } = useArtistBio(name)
  // A custom override is wrapped in the ArtistBio shape (no URL → no “read more” link).
  const bio: ArtistBio | null = overrideBio ? { text: overrideBio, url: '' } : wikiBio
  const durations = useDurations((s) => s.bySrc)

  const stats = useMemo(() => {
    let total = 0
    let saved = 0
    let online = 0
    for (const track of tracks) {
      total += durations[track.src] ?? track.duration ?? 0
      if (track.local) saved += 1
      else if (track.online) online += 1
    }
    return { count: tracks.length, total, saved, online }
  }, [tracks, durations])

  return (
    <section className="mt-10">
      <h2 className="mb-3 text-sm font-medium uppercase tracking-wider text-dim">{t('artist.about')}</h2>
      <div className="hairline rounded-md bg-raised/40 p-5">
        {loading ? (
          <div aria-hidden="true" className="space-y-2.5">
            <span className="block h-3 w-full animate-pulse rounded-full bg-raised-2" />
            <span className="block h-3 w-[92%] animate-pulse rounded-full bg-raised-2" />
            <span className="block h-3 w-[70%] animate-pulse rounded-full bg-raised-2" />
          </div>
        ) : bio ? (
          <>
            <p className="text-sm leading-relaxed text-fg/90">{bio.text}</p>
            {bio.url && (
              <a
                href={bio.url}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex items-center gap-1.5 text-xs text-accent transition-opacity hover:opacity-80"
              >
                {t('artist.about.readMore')}
                <ArrowUpRightIcon size={14} />
              </a>
            )}
          </>
        ) : (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3">
            <Stat label={t('artist.stats.tracks')} value={String(stats.count)} />
            <Stat label={t('artist.stats.length')} value={stats.total > 0 ? formatLength(stats.total) : '–'} />
            <Stat label={t('artist.stats.library')} value={String(stats.saved)} />
            <Stat label={t('search.online')} value={String(stats.online)} />
          </dl>
        )}
      </div>
    </section>
  )
}

/**
 * Resize + recompress an uploaded image to a JPEG data URL (max 1024 px on the longest edge,
 * quality 0.82). A local photo file becomes a portable data URL that works as an artist portrait
 * without bloating localStorage too badly.
 */
function compressImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const url = URL.createObjectURL(file)
    img.onload = () => {
      const canvas = document.createElement('canvas')
      const maxDimension = 1024
      let width = img.naturalWidth
      let height = img.naturalHeight
      if (width > maxDimension || height > maxDimension) {
        const scale = Math.min(maxDimension / width, maxDimension / height)
        width = Math.round(width * scale)
        height = Math.round(height * scale)
      }
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      if (!context) {
        URL.revokeObjectURL(url)
        return reject(new Error('Could not process the image'))
      }
      context.drawImage(img, 0, 0, width, height)
      URL.revokeObjectURL(url)
      resolve(canvas.toDataURL('image/jpeg', 0.82))
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('That image could not be processed'))
    }
    img.src = url
  })
}

/**
 * Edit an artist's photo, biography and display name. Writes are merged into the admin override
 * store, so they win over the Wikipedia / Deezer lookups everywhere the artist is shown.
 */
function EditArtistModal({
  open,
  onClose,
  artistName,
}: {
  open: boolean
  onClose: () => void
  artistName: string
}) {
  const t = useT()
  const setOverride = useAdmin((s) => s.setArtistOverride)
  const removeOverride = useAdmin((s) => s.removeArtistOverride)
  const key = artistKey(artistName)
  // Select the stored override directly (or `undefined`). Returning `?? {}` here would allocate a
  // fresh object every render — Zustand's useSyncExternalStore would then see a changed snapshot
  // every time and re-render infinitely.
  const stored = useAdmin((s) => s.artistOverrides[key])

  const [fields, setFields] = useState({
    displayName: stored?.displayName ?? '',
    imageUrl: stored?.imageUrl ?? '',
    bio: stored?.bio ?? '',
  })
  const [preview, setPreview] = useState(stored?.imageUrl ?? '')
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState('')

  // Escape closes the sheet, matching the backdrop tap.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const onImageFile = async (event: ChangeEvent<HTMLInputElement>) => {
    event.target.value = ''
    const file = event.target.files?.[0]
    if (!file) return
    setProcessing(true)
    try {
      const dataUrl = await compressImage(file)
      setFields((current) => ({ ...current, imageUrl: dataUrl }))
      setPreview(dataUrl)
      setError('')
    } catch {
      setError(t('import.imageFailed'))
    } finally {
      setProcessing(false)
    }
  }

  const onSave = () => {
    const patch: Partial<ArtistOverride> = {}
    if (fields.displayName.trim()) patch.displayName = fields.displayName.trim()
    if (fields.imageUrl.trim()) patch.imageUrl = fields.imageUrl.trim()
    if (fields.bio.trim()) patch.bio = fields.bio.trim()
    setOverride(key, patch)
    onClose()
  }

  const onReset = () => {
    removeOverride(key)
    onClose()
  }

  const inputClasses =
    'w-full rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none'

  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 overflow-hidden ${
        open ? '' : 'pointer-events-none'
      }`}
      inert={!open}
    >
      {/* Backdrop: fades in/out, closes on click. */}
      <div
        className={`absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity duration-200 ease-out motion-reduce:transition-none ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={onClose}
        aria-hidden="true"
      />
      {/* Centered dialog: scales + fades in, constrained width, scrollable body. */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('admin.editArtist')}
        className={`backdrop-glass pointer-events-auto relative z-10 flex w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-raised shadow-2xl transition-all duration-200 ease-out motion-reduce:transition-none ${
          open ? 'translate-y-0 scale-100 opacity-100' : 'translate-y-2 scale-95 opacity-0'
        }`}
        style={{ maxHeight: '85dvh' }}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="min-w-0 truncate text-sm font-semibold text-fg">{t('admin.editArtist')}</h2>
          <IconButton label={t('action.close')} size="sm" onClick={onClose}>
            <CloseIcon size={18} />
          </IconButton>
        </div>
        <form
          onSubmit={(event) => {
            event.preventDefault()
            onSave()
          }}
          className="space-y-5 overflow-y-auto p-4"
          noValidate
        >
          <div>
            <label className="block mb-2 text-xs font-medium text-dim">{t('admin.displayName')}</label>
            <input
              value={fields.displayName}
              onChange={(event) =>
                setFields((current) => ({ ...current, displayName: event.target.value }))
              }
              placeholder={t('admin.displayNamePlaceholder')}
              className={inputClasses}
            />
          </div>
          <div>
            <label className="block mb-2 text-xs font-medium text-dim">{t('admin.photoUrl')}</label>
            <div className="space-y-2">
              <input
                value={fields.imageUrl}
                onChange={(event) =>
                  setFields((current) => ({ ...current, imageUrl: event.target.value }))
                }
                placeholder={t('admin.photoUrlPlaceholder')}
                aria-label={t('admin.photoUrl')}
                className={inputClasses}
              />
              <label
                className="flex items-center gap-2 rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-accent/90 transition-colors hover:bg-fg/[0.05] hover:text-accent cursor-pointer"
              >
                <input type="file" accept="image/*" hidden onChange={onImageFile} />
                {processing ? t('admin.uploading') : t('admin.chooseFile')}
              </label>
            </div>
            {error && <p className="mt-2 text-xs text-accent">{error}</p>}
            {preview && (
              <div className="mt-3 relative">
                <img
                  src={preview}
                  alt=""
                  draggable={false}
                  className="h-32 w-32 rounded-xl object-cover object-[center_20%] border border-line"
                />
                <button
                  type="button"
                  aria-label={t('action.clear')}
                  onClick={() => {
                    setFields((current) => ({ ...current, imageUrl: '' }))
                    setPreview('')
                  }}
                  className="absolute -top-3 -right-3 flex h-6 w-6 items-center justify-center rounded-full border border-line bg-raised text-xs text-dim hover:text-accent transition-colors"
                >
                  ✕
                </button>
              </div>
            )}
          </div>
          <div>
            <label className="block mb-2 text-xs font-medium text-dim">{t('admin.bio')}</label>
            <textarea
              value={fields.bio}
              onChange={(event) => setFields((current) => ({ ...current, bio: event.target.value }))}
              rows={4}
              placeholder={t('admin.bioPlaceholder')}
              className={`${inputClasses} resize-y`}
            />
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-4 border-t border-line">
            <button type="button" onClick={onClose} className="text-sm text-dim hover:text-fg transition-colors">
              {t('admin.cancel')}
            </button>
            <button
              type="button"
              onClick={onReset}
              className="text-sm font-medium text-accent/90 transition-colors hover:text-accent"
            >
              {t('admin.reset')}
            </button>
            <button
              type="submit"
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-sm font-medium text-on-accent transition-opacity hover:opacity-90"
            >
              {t('admin.save')}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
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

  const isAdmin = useAdmin((s) => s.isAdmin)
  // Manual overrides (photo / bio / display name) win over the API-lookup values. The selector must
  // not return `?? {}` — that allocates a fresh object every render and sends Zustand into an
  // infinite re-render loop. `undefined` (a stable primitive) is handled with optional chaining.
  const override = useAdmin((s) => s.artistOverrides[key])
  // The edit form is only open when explicitly toggled AND it belongs to the current artist.
  // Tracking `editFor` alongside `editOpen` means navigating to a different artist closes the
  // modal automatically without a setState-in-effect (which would trigger cascading renders).
  const [editOpen, setEditOpen] = useState(false)
  const [editFor, setEditFor] = useState('')
  const modalOpen = editOpen && editFor === artistName

  // Saved tracks credited to this artist. A credit like "Каспийский Груз feat. Гио Пика" surfaces
  // under both artists: a track matches when any of its parsed names resolves to the same key.
  const localTracks = useMemo(
    () => tracks.filter((track) => parseArtists(track.artist).some((a) => artistKey(a) === key)),
    [tracks, key],
  )

  // Opening a profile also searches the online catalogue — the same public API the search bar uses —
  // so an artist page shows everything available, not only what was saved locally.
  const [online, setOnline] = useState<{ for: string; tracks: Track[] } | null>(null)

  useEffect(() => {
    let cancelled = false
    void searchOnline(artistName)
      .then((results) => {
        if (cancelled) return
        // The search is deliberately broad, so keep only results actually credited to this artist.
        setOnline({ for: artistName, tracks: results.filter((track) => creditsArtist(track, key)) })
      })
      .catch(() => {
        // A failed online search (offline / CORS) is non-fatal: the page still shows saved tracks.
        if (cancelled) return
        setOnline({ for: artistName, tracks: [] })
      })
    return () => {
      cancelled = true
    }
  }, [artistName, key])

  // Results are tagged with the artist they belong to, so switching profiles reads as "loading"
  // until the new lookup lands instead of showing the previous artist's tracks for a frame.
  const onlineReady = online?.for === artistName
  const onlineTracks = onlineReady ? (online?.tracks ?? NO_TRACKS) : NO_TRACKS

  // Saved library tracks first, then any online track not already shown (deduped by id and by song).
  const artistTracks = useMemo(() => mergeTracks(localTracks, onlineTracks), [localTracks, onlineTracks])

  const context = useMemo<QueueContext>(() => ({ type: 'artist', name: artistName }), [artistName])

  const currentId = usePlayer((s) => s.current?.id ?? null)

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
        <Link to="/" className="text-sm text-accent">{t('action.back')}</Link>
      </section>
    )
  }

  const play = () => {
    usePlayer.setState({ shuffle: false }) // "Play" means in order
    usePlayer.getState().playQueue(artistTracks, 0, context)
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
              className="mt-4 inline-flex h-10 cursor-pointer items-center gap-2 rounded-full bg-accent px-5 text-sm font-medium text-on-accent transition-opacity hover:opacity-90"
            >
              <PlayIcon size={16} />
              {t('action.play')}
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setEditFor(artistName)
                  setEditOpen(true)
                }}
                className="mt-3 text-xs font-medium text-accent/90 transition-colors hover:text-accent"
              >
                {t('admin.editArtist')}
              </button>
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
          className="grid snap-x grid-flow-col grid-rows-3 auto-cols-[85%] gap-3 overflow-x-auto pb-1 sm:auto-cols-[320px]"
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

      <ArtistAbout name={artistName} tracks={artistTracks} />
      <EditArtistModal key={artistName} open={modalOpen} onClose={() => setEditOpen(false)} artistName={artistName} />
    </section>
  )
}
