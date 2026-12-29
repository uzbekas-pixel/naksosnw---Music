import { CheckIcon, PlusIcon } from '@/components/icons-extra'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { tCount, useT } from '@/lib/i18n'
import { usePlayer } from '@/store/player'
import { useUserPlaylists } from '@/store/userPlaylists'
import type { UserPlaylist } from '@/store/userPlaylists'

/**
 * One-tap playlist card for the mobile player: shows the active user playlist (or the most recently
 * updated one) with its cover, name and a "+" action that adds the playing track to it. Hidden when
 * the listener has no user playlist yet.
 */
export function MobilePlaylistQuickAdd() {
  const t = useT()
  const current = usePlayer((s) => s.current)
  const context = usePlayer((s) => s.context)
  const playlists = useUserPlaylists((s) => s.playlists)

  if (!current || playlists.length === 0) return null

  // Prefer the playlist that started this queue; otherwise the newest user playlist.
  let playlist: UserPlaylist | undefined
  if (context?.type === 'playlist') {
    playlist = playlists.find((entry) => entry.id === context.id)
  }
  if (!playlist) {
    playlist = [...playlists].sort((a, b) => b.updatedAt - a.updatedAt)[0]
  }
  if (!playlist) return null

  const added = playlist.trackIds.includes(current.id)
  const add = () => {
    if (!added) useUserPlaylists.getState().addTrack(playlist!.id, current.id)
  }

  return (
    <button
      type="button"
      onClick={add}
      aria-label={t('player.playlistAdd', { name: playlist.name })}
      title={t('player.playlistAdd', { name: playlist.name })}
      className="flex w-full min-w-0 items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.04] p-2.5 text-left transition-colors hover:border-accent/40 hover:bg-white/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
    >
      <span className="block h-11 w-11 shrink-0 overflow-hidden rounded-xl">
        <PlaylistCover
          trackIds={playlist.trackIds}
          name={playlist.name}
          artwork={playlist.artwork}
          className="h-full w-full rounded-xl"
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-mono text-[10px] uppercase tracking-[0.16em] text-dim">
          {t('player.playlistQuickAdd')}
        </span>
        <span className="mt-0.5 block truncate text-sm font-medium text-fg">{playlist.name}</span>
        <span className="tnum block truncate text-[11px] text-dim">{tCount('count.track', playlist.trackIds.length)}</span>
      </span>
      <span
        aria-hidden="true"
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-full transition-colors motion-reduce:transition-none ${
          added ? 'bg-accent/15 text-accent' : 'bg-white/[0.07] text-fg'
        }`}
      >
        {added ? <CheckIcon size={16} /> : <PlusIcon size={16} />}
      </span>
    </button>
  )
}
