import { Link } from 'react-router-dom'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { tCount, useT } from '@/lib/i18n'
import { SMART_PLAYLIST_TITLE, useSmartPlaylist, type SmartPlaylistId } from '@/lib/smartPlaylists'
import { useSettings } from '@/store/settings'

/** A card for an auto-generated playlist. Distinct from user playlists via the "Auto" badge. */
export function SmartPlaylistCard({ id }: { id: SmartPlaylistId }) {
  const t = useT()
  const tracks = useSmartPlaylist(id)
  const name = t(SMART_PLAYLIST_TITLE[id])
  // The generated cover tracks the active accent, so it follows Appearance changes live.
  const accent = useSettings((s) => s.accent)

  return (
    <Link to={`/smart/${id}`} className="group block">
      <div className="relative overflow-hidden rounded-sm transition-shadow duration-300 ease-out group-hover:shadow-[var(--shadow-float)]">
        <PlaylistCover
          trackIds={tracks.map((track) => track.id)}
          name={`smart:${id}`}
          accent={accent}
          className="aspect-square w-full"
        />
        <span className="pointer-events-none absolute right-2 top-2 rounded-full bg-black/55 px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.14em] text-accent ring-1 ring-accent/30 backdrop-blur-md">
          {t('smart.auto')}
        </span>
        <span className="pointer-events-none absolute inset-0 rounded-sm border border-transparent transition-colors duration-300 group-hover:border-accent/60" />
      </div>
      <p className="mt-2.5 truncate text-sm text-fg transition-colors group-hover:text-accent">{name}</p>
      <p className="tnum font-mono text-xs text-dim">{tCount('count.track', tracks.length)}</p>
    </Link>
  )
}
