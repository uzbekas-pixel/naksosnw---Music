import { useMemo } from 'react'
import { PlayIcon } from '@/components/icons'
import { Artwork } from '@/components/player/Artwork'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { parseSharedLink } from '@/components/chat/sharedLink'
import type { Track } from '@/data/types'
import { tCount, useT } from '@/lib/i18n'
import { presentTrackIds } from '@/lib/playlists'
import { useLibrary } from '@/store/library'
import { useOnlineTracks } from '@/store/onlineTracks'
import { usePlayer } from '@/store/player'
import { useUserPlaylists } from '@/store/userPlaylists'

/** Compact inline card for a track or playlist link shared in chat. */
export function SharedLinkCard({ url }: { url: string }) {
  const t = useT()
  const link = useMemo(() => parseSharedLink(url), [url])
  const tracks = useLibrary((s) => s.tracks)
  const tracksById = useLibrary((s) => s.tracksById)
  const playlists = useLibrary((s) => s.playlists)
  const onlineTracks = useOnlineTracks((s) => s.tracks)
  const userPlaylists = useUserPlaylists((s) => s.playlists)

  const resolved = useMemo(() => {
    if (!link) return null
    if (link.kind === 'track') {
      const track =
        tracksById[link.id] ??
        onlineTracks.find((item) => item.id === link.id) ??
        (link.title
          ? tracks.find(
              (item) =>
                item.title.toLowerCase() === link.title.toLowerCase() &&
                (!link.artist || item.artist.toLowerCase() === link.artist.toLowerCase()),
            )
          : undefined)
      return track ? { kind: 'track' as const, track } : null
    }
    const playlist =
      userPlaylists.find((item) => item.id === link.id) ??
      playlists.find((item) => item.id === link.id)
    if (!playlist) return null
    const ids = presentTrackIds(playlist.trackIds, tracksById)
    const list = ids.map((id) => tracksById[id]).filter((item): item is Track => Boolean(item))
    return { kind: 'playlist' as const, playlist, tracks: list }
  }, [link, tracks, tracksById, onlineTracks, userPlaylists, playlists])

  if (!resolved) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(event) => event.stopPropagation()}
        className="break-all text-accent underline decoration-accent/50 underline-offset-2 hover:decoration-accent"
      >
        {url}
      </a>
    )
  }

  if (resolved.kind === 'track') {
    const { track } = resolved
    return (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation()
          usePlayer.getState().playQueue([track], 0, { type: 'library' })
        }}
        aria-label={`${t('chat.playTrack')}: ${track.title}`}
        title={`${t('chat.playTrack')}: ${track.title}`}
        className="my-1 flex min-w-0 max-w-full items-center gap-2.5 rounded-2xl border border-line/80 bg-raised/95 p-2 text-left transition-colors hover:bg-raised-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
        style={{ width: 'min(17rem, 70vw)' }}
      >
        <Artwork track={track} className="h-11 w-11 shrink-0" />
        <span className="min-w-0 flex-1">
          <span className="block font-mono text-[9px] uppercase tracking-[0.16em] text-dim">
            {t('chat.sharedTrack')}
          </span>
          <span className="mt-0.5 block truncate text-sm font-medium text-fg">{track.title}</span>
          <span className="block truncate text-xs text-dim">{track.artist}</span>
        </span>
        <span
          aria-hidden="true"
          className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent text-on-accent"
        >
          <PlayIcon size={14} />
        </span>
      </button>
    )
  }

  const { playlist, tracks: list } = resolved
  const playable = list.length > 0
  return (
    <button
      type="button"
      disabled={!playable}
      onClick={(event) => {
        event.stopPropagation()
        if (!playable) return
        usePlayer.getState().playQueue(list, 0, { type: 'playlist', id: playlist.id })
      }}
      aria-label={`${t('chat.playTrack')}: ${playlist.name}`}
      title={`${t('chat.playTrack')}: ${playlist.name}`}
      className="my-1 flex min-w-0 max-w-full items-center gap-2.5 rounded-2xl border border-line/80 bg-raised/95 p-2 text-left transition-colors hover:bg-raised-2 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
      style={{ width: 'min(17rem, 70vw)' }}
    >
      <span className="block h-11 w-11 shrink-0 overflow-hidden rounded-lg">
        <PlaylistCover
          trackIds={playlist.trackIds}
          name={playlist.name}
          artwork={playlist.artwork}
          className="h-full w-full"
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-mono text-[9px] uppercase tracking-[0.16em] text-dim">
          {t('chat.sharedPlaylist')}
        </span>
        <span className="mt-0.5 block truncate text-sm font-medium text-fg">{playlist.name}</span>
        <span className="block truncate text-xs text-dim">
          {tCount('count.track', list.length)}
        </span>
      </span>
      <span
        aria-hidden="true"
        className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent text-on-accent"
      >
        <PlayIcon size={14} />
      </span>
    </button>
  )
}
