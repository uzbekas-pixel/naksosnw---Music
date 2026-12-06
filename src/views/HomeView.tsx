import { Link, useLocation } from 'react-router-dom'
import { SearchIcon, ShuffleIcon } from '@/components/icons'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { SmartPlaylistCard } from '@/components/playlists/SmartPlaylistCard'
import { Artwork } from '@/components/player/Artwork'
import { MeshAura } from '@/components/player/MeshAura'
import { ProgressBar } from '@/components/player/ProgressBar'
import { SourceBanner } from '@/components/player/SourceBanner'
import { TransportControls } from '@/components/player/TransportControls'
import type { QueueContext } from '@/data/types'
import { tCount, useT } from '@/lib/i18n'
import { SMART_PLAYLIST_IDS } from '@/lib/smartPlaylists'
import { resolveArtwork } from '@/services/defaultCovers'
import { useAuth } from '@/store/auth'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useSettings } from '@/store/settings'
import { useUi } from '@/store/ui'

const LIBRARY_CONTEXT: QueueContext = { type: 'library' }

/** Stable empty list, so PlaylistCover's store selector keeps a stable reference. */
const NO_TRACK_IDS: string[] = []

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
    usePlayer.getState().shufflePlay(tracks, LIBRARY_CONTEXT)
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
      <h2 className="mb-3 font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{t('home.vibes')}</h2>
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
      <h2 className="mb-3 font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{t('home.albums')}</h2>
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

export function HomeView() {
  const t = useT()
  const openLibrary = useUi((s) => s.openLibrary)
  const current = usePlayer((s) => s.current)
  const status = usePlayer((s) => s.status)
  const albums = useLibrary((s) => s.albumsById)
  const accountName = useAuth((s) => s.name)
  const accent = useSettings((s) => s.accent)

  // The whole page is tinted by the cover of whatever is playing right now. A generated cover is
  // re-rendered in the live accent so the aura never keeps the colour it was stored with.
  const artworkSrc = resolveArtwork(
    current?.artwork ?? (current?.albumId ? albums[current.albumId]?.artwork : undefined),
    accent,
  )

  return (
    <section className="pt-4 pb-2">
      <div className="pointer-events-none fixed inset-0 -z-10">
        <MeshAura src={artworkSrc} active={status === 'playing'} />
      </div>

      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          {/* Only greets once the account has a display name, so a signed-out install stays neutral. */}
          {accountName && <p className="text-sm text-dim">{t('auth.welcomeBack', { name: accountName })}</p>}
          <h1 className="min-w-0 text-2xl font-semibold text-fg">{t('home.title')}</h1>
        </div>
        <button
          type="button"
          onClick={openLibrary}
          aria-label={t('search.title')}
          title={t('search.title')}
          className="hairline grid h-9 w-9 shrink-0 place-items-center rounded-sm bg-raised/60 text-fg backdrop-blur-md transition-colors hover:bg-raised-2"
        >
          <SearchIcon size={18} />
        </button>
      </div>

      <div className="mt-5 space-y-8">
        <SmartWaveCard />
        <VibeRow />
        <AlbumRow />
      </div>
    </section>
  )
}
