import { useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { PlayIcon } from '@/components/icons'
import { BackIcon } from '@/components/icons-extra'
import { EmptyState, LibraryPending } from '@/components/tracklist/EmptyState'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import { useArtistAvatar } from '@/hooks/useArtistAvatar'
import { artistKey, decodeArtistParam, parseArtists } from '@/lib/artists'
import { navigateBack } from '@/lib/nav'
import { tCount, useT } from '@/lib/i18n'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import type { QueueContext } from '@/data/types'

/**
 * Clean placeholder for an artist with no photo: the page surface with a faint accent glow, so the
 * empty hero still feels considered instead of dissolving into scattered shapes.
 */
function HeroFallback() {
  return (
    <div className="relative h-full w-full overflow-hidden bg-base">
      <div className="absolute inset-0 bg-[radial-gradient(120%_100%_at_50%_10%,color-mix(in_srgb,var(--color-accent)_22%,transparent),transparent_62%)]" />
      <div className="absolute inset-0 bg-[radial-gradient(90%_70%_at_50%_115%,var(--color-raised-2),transparent_72%)]" />
    </div>
  )
}

/**
 * Hero image: the verified artist portrait when one was found, otherwise the clean dark surface.
 * No track artwork or generative shapes stand in — an unverified image would misrepresent the artist.
 */
function HeroArt({ name }: { name: string }) {
  const photo = useArtistAvatar(name)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)

  if (photo && failedSrc !== photo) {
    return (
      <img
        src={photo}
        alt=""
        draggable={false}
        onError={() => setFailedSrc(photo)}
        className="h-full w-full object-cover"
      />
    )
  }
  return <HeroFallback />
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

  // A credit like "Каспийский Груз feat. Гио Пика" surfaces under both artists: a track matches
  // when any of its parsed names resolves to the same key.
  const artistTracks = useMemo(
    () => tracks.filter((track) => parseArtists(track.artist).some((a) => artistKey(a) === key)),
    [tracks, key],
  )

  const context = useMemo<QueueContext>(() => ({ type: 'artist', name: artistName }), [artistName])

  // An empty match is either "still loading" or genuinely no such artist. The two look nothing
  // alike, so the pending case gets a spinner: the not-found copy (and its "not found" body) must
  // never appear for a frame while library.json is still in flight.
  if (artistTracks.length === 0) {
    if (status !== 'ready') {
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
      {/* Full-bleed hero: breaks out of the page gutter on phones, matches the content column on
          desktop. The bottom-up fade dissolves the photo into the page instead of ending on an edge. */}
      <div className="-mx-4 sm:-mx-6 lg:mx-0">
        <header className="relative h-72 w-full overflow-hidden sm:h-80 md:h-96">
          <HeroArt name={artistName} />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-base via-base/60 to-transparent" />

          {/* Steps back to wherever the user came from (the sheet, a list, another artist page);
              the not-found branch below keeps its plain link for a directly-opened URL. `z-50` plus
              an explicit `pointer-events-auto` keeps it clickable above the hero's overlays. */}
          <button
            type="button"
            onClick={goBack}
            aria-label={t('action.back')}
            className="pointer-events-auto absolute left-4 top-[max(1rem,env(safe-area-inset-top))] z-50 grid h-10 w-10 cursor-pointer place-items-center rounded-full bg-black/55 text-white backdrop-blur-md transition-colors duration-200 ease-out hover:bg-black/75 hover:text-accent sm:left-6 lg:left-0"
          >
            <BackIcon size={18} />
          </button>

          {/* Details sit in a bottom-aligned strip, so the upper hero stays clean and the portrait
              reads clearly above the text. The strip itself ignores pointer events — it covers the
              whole hero — so it never steals clicks from the back button above it. */}
          <div className="pointer-events-none absolute inset-0 flex flex-col justify-end px-4 pb-8 sm:px-6 lg:px-0">
            <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{t('artist.label')}</p>
            <h1 className="mt-1 break-words text-3xl font-semibold text-fg sm:text-4xl">{artistName}</h1>
            <p className="tnum mt-1 font-mono text-xs text-dim">{tCount('count.track', artistTracks.length)}</p>

            <div className="mt-4">
              <button
                type="button"
                onClick={play}
                className="pointer-events-auto inline-flex h-10 cursor-pointer items-center gap-2 rounded-sm bg-accent px-4 text-sm font-medium text-on-accent transition-opacity hover:opacity-90"
              >
                <PlayIcon size={16} />
                {t('action.play')}
              </button>
            </div>
          </div>
        </header>
      </div>

      <div className="mt-6">
        {/* The hero above carries the Play action; this row is just the track count. */}
        <TrackListHeader
          label={tCount('count.track', artistTracks.length)}
          tracks={artistTracks}
          context={context}
          showShuffle={false}
        />
        <TrackList tracks={artistTracks} context={context} />
      </div>
    </section>
  )
}
