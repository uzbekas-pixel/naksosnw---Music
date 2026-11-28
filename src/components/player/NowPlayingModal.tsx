import { useEffect } from 'react'
import { ChevronDownIcon } from '@/components/icons'
import { IconButton } from '../ui/IconButton'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import type { Album, Playlist, QueueContext } from '@/data/types'
import { Artwork } from './Artwork'
import { LikeButton } from './LikeButton'
import { ProgressBar } from './ProgressBar'
import { TransportControls } from './TransportControls'

function contextLabel(
  ctx: QueueContext | null,
  albums: Record<string, Album>,
  playlists: Record<string, Playlist>,
): string {
  if (!ctx) return 'Now playing'
  switch (ctx.type) {
    case 'library':
      return 'Playing from Library'
    case 'liked':
      return 'Playing from Liked'
    case 'search':
      return `Playing from search “${ctx.query}”`
    case 'album':
      return `Playing from ${albums[ctx.id]?.title ?? 'album'}`
    case 'playlist':
      return `Playing from ${playlists[ctx.id]?.name ?? 'playlist'}`
  }
}

export function NowPlayingModal({ onClose }: { onClose: () => void }) {
  const current = usePlayer((s) => s.current)
  const context = usePlayer((s) => s.context)
  const albums = useLibrary((s) => s.albumsById)
  const playlists = useLibrary((s) => s.playlistsById)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  if (!current) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Now playing"
      className="fixed inset-0 z-50 flex animate-sheet flex-col bg-base motion-reduce:animate-none"
    >
      <div className="shrink-0 pt-[env(safe-area-inset-top)]">
        <div className="flex h-14 items-center justify-between px-4">
          <IconButton label="Close" onClick={onClose}>
            <ChevronDownIcon size={24} />
          </IconButton>
          <p className="truncate px-2 font-mono text-[11px] uppercase tracking-[0.18em] text-dim">
            {contextLabel(context, albums, playlists)}
          </p>
          <span className="h-10 w-10" aria-hidden="true" />
        </div>
      </div>

      <div className="pb-safe min-h-0 flex-1 overflow-y-auto px-6">
        <div className="mx-auto flex w-full max-w-4xl flex-col gap-8 py-4 md:flex-row md:items-center md:gap-14 md:py-10">
          <Artwork
            track={current}
            className="mx-auto aspect-square w-full max-w-sm shrink-0 md:mx-0 md:w-[min(24rem,40vw)]"
          />

          <div className="flex min-w-0 flex-1 flex-col gap-6">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="truncate text-2xl font-semibold text-fg">{current.title}</h2>
                <p className="truncate text-dim">{current.artist}</p>
              </div>
              <LikeButton trackId={current.id} size="lg" />
            </div>

            <ProgressBar />

            <div className="flex justify-center">
              <TransportControls size="lg" />
            </div>

            <section className="hairline rounded-md p-4">
              <h3 className="font-mono text-[11px] uppercase tracking-[0.18em] text-dim">Lyrics</h3>
              <p className="mt-2 text-sm text-dim">Lyrics aren’t available yet.</p>
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}