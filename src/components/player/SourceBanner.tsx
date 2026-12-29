import { CloseIcon, RadioIcon } from '@/components/icons'
import { t as translate, useT } from '@/lib/i18n'
import { SMART_PLAYLIST_TITLE, isSmartPlaylistId } from '@/lib/smartPlaylists'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { startMyWave } from '@/services/myWave'
import type { Album, Playlist, QueueContext } from '@/data/types'

/** Human-readable name of the queue's origin: a library, playlist, album or search query. */
function sourceLabel(
  ctx: QueueContext | null,
  albums: Record<string, Album>,
  playlists: Record<string, Playlist>,
): string {
  if (!ctx) return translate('nowPlaying.none')
  switch (ctx.type) {
    case 'library':
      return translate('nowPlaying.library')
    case 'liked':
      return translate('nowPlaying.liked')
    case 'saved':
      return translate('nowPlaying.saved')
    case 'imported':
      return translate('nowPlaying.imported')
    case 'search':
      return translate('nowPlaying.search', { query: ctx.query })
    case 'album':
      return translate('nowPlaying.album', { name: albums[ctx.id]?.title ?? translate('common.album') })
    case 'playlist':
      return translate('nowPlaying.playlist', { name: playlists[ctx.id]?.name ?? translate('common.playlist') })
    case 'smart':
      return translate('nowPlaying.smart', {
        name: isSmartPlaylistId(ctx.id) ? translate(SMART_PLAYLIST_TITLE[ctx.id]) : translate('common.playlist'),
      })
    case 'artist':
      return translate('nowPlaying.artist', { name: ctx.name })
    case 'hub':
      return translate('nowPlaying.hub', { name: hubCategoryLabel(ctx.category) })
    case 'autoplay':
      return translate('nowPlaying.autoplay')
  }
}

/** Localized name of a hub tab, shared by the long and short source labels. */
function hubCategoryLabel(category: 'all' | 'podcasts' | 'audiobooks' | 'cartoons'): string {
  if (category === 'podcasts') return translate('hub.tab.podcasts')
  if (category === 'audiobooks') return translate('hub.tab.audiobooks')
  if (category === 'cartoons') return translate('hub.tab.cartoons')
  return translate('hub.tab.all')
}

/** True when the queue is pinned to a subset and can be dismissed back to the library. */
function isRestricted(ctx: QueueContext | null): boolean {
  return ctx !== null && ctx.type !== 'library' && ctx.type !== 'autoplay'
}

/**
 * Compact name of the queue's origin for narrow screens: just the source name (query, playlist,
 * album, artist, …) without the "Playing from" prefix, so it stays readable instead of truncating.
 */
function sourceShortLabel(
  ctx: QueueContext | null,
  albums: Record<string, Album>,
  playlists: Record<string, Playlist>,
): string {
  if (!ctx) return translate('nowPlaying.noneShort')
  switch (ctx.type) {
    case 'library':
      return translate('nowPlaying.libraryShort')
    case 'liked':
      return translate('nowPlaying.likedShort')
    case 'saved':
      return translate('nowPlaying.savedShort')
    case 'imported':
      return translate('nowPlaying.importedShort')
    case 'search':
      return translate('nowPlaying.searchShort', { query: ctx.query })
    case 'album':
      return translate('nowPlaying.albumShort', { name: albums[ctx.id]?.title ?? translate('common.album') })
    case 'playlist':
      return translate('nowPlaying.playlistShort', { name: playlists[ctx.id]?.name ?? translate('common.playlist') })
    case 'smart':
      return translate('nowPlaying.smartShort', {
        name: isSmartPlaylistId(ctx.id) ? translate(SMART_PLAYLIST_TITLE[ctx.id]) : translate('common.playlist'),
      })
    case 'artist':
      return translate('nowPlaying.artistShort', { name: ctx.name })
    case 'hub':
      return translate('nowPlaying.hubShort', { name: hubCategoryLabel(ctx.category) })
    case 'autoplay':
      return translate('nowPlaying.autoplayShort')
  }
}

/**
 * The "Playing from …" pill. Shows the exact source name and, for a restricted queue (search /
 * playlist / album / artist / liked), an ✕ that clears it and returns playback to the library.
 * Positioning is left to the call site via `className`, so the same pill serves the modal header
 * and the home card.
 */
export function SourceBanner({ className = '' }: { className?: string }) {
  const t = useT()
  const context = usePlayer((s) => s.context)
  const albums = useLibrary((s) => s.albumsById)
  const playlists = useLibrary((s) => s.playlistsById)

  const label = sourceLabel(context, albums, playlists)
  const shortLabel = sourceShortLabel(context, albums, playlists)
  const dismissible = isRestricted(context)

  const labelClass = 'min-w-0 truncate text-[11px] font-medium uppercase tracking-[0.14em] text-dim'

  return (
    <div
      className={`flex min-w-0 items-center gap-2 rounded-full border border-line/60 bg-fg/[0.05] py-1 backdrop-blur-sm ${
        dismissible ? 'pl-3 pr-1' : 'px-3'
      } ${className}`}
    >
      <RadioIcon size={14} className="shrink-0 text-accent" />
      {/* Desktop keeps the full "Playing from …" label; mobile drops the prefix and shows only the
          source name so it never truncates next to the icon. */}
      <span className={`hidden sm:block ${labelClass}`}>{label}</span>
      <span className={`sm:hidden ${labelClass}`}>{shortLabel}</span>
      {dismissible && (
        <button
          type="button"
          onClick={() => {
            // Dismissing the active context pill re-anchors playback to the listener's My Wave.
            // If My Wave cannot be started (empty library / no picks yet), fall back to the
            // library queue as before.
            void startMyWave().then((result) => {
              if (result !== 'started') usePlayer.getState().resetToLibrary()
            })
          }}
          aria-label={t('nowPlaying.exitToLibrary')}
          title={t('nowPlaying.exitToLibrary')}
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-dim transition-colors duration-100 hover:bg-fg/[0.1] hover:text-fg"
        >
          <CloseIcon size={14} />
        </button>
      )}
    </div>
  )
}
