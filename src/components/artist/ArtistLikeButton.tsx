import { HeartIcon } from '@/components/icons'
import { useT } from '@/lib/i18n'
import { useArtistLikes, useIsArtistLiked } from '@/store/artistLikes'

/**
 * Accessible like toggle for an artist. Stops link navigation and click bubbling, so it can sit
 * inside a clickable artist card or next to a profile play button without triggering either.
 */
export function ArtistLikeButton({
  name,
  size = 16,
  tone = 'overlay',
  compact = false,
  large = false,
  className = '',
}: {
  name: string
  size?: number
  /** `overlay` sits on artwork; `surface` sits on the app background. */
  tone?: 'overlay' | 'surface'
  compact?: boolean
  large?: boolean
  className?: string
}) {
  const t = useT()
  const liked = useIsArtistLiked(name)
  const toggle = useArtistLikes((s) => s.toggle)
  const label = `${liked ? t('action.unlikeArtist') : t('action.likeArtist')}: ${name}`
  const box = large ? 'h-10 w-10' : compact ? 'h-7 w-7' : 'h-8 w-8'
  const idle =
    tone === 'surface'
      ? 'border-line bg-raised/70 text-dim hover:border-accent/50 hover:text-fg'
      : 'border-white/15 bg-black/45 text-white hover:bg-black/65'
  const active =
    tone === 'surface'
      ? 'border-accent/60 bg-accent text-on-accent hover:bg-accent'
      : 'border-accent/60 bg-accent text-on-accent hover:bg-accent'

  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={liked}
      title={label}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        toggle(name)
      }}
      className={`grid ${box} shrink-0 cursor-pointer place-items-center rounded-full border backdrop-blur-md transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none ${
        liked ? active : idle
      } ${className}`}
    >
      <HeartIcon size={size} filled={liked} />
    </button>
  )
}
