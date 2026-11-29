import { HeartIcon } from '../icons'
import { IconButton } from '../ui/IconButton'
import { useT } from '@/lib/i18n'
import { useIsLiked, useLikes } from '@/store/likes'

interface LikeButtonProps {
  trackId: string
  size?: 'sm' | 'md' | 'lg'
  /** On desktop, hide the (unliked) heart until the parent `.group` is hovered. */
  revealOnHover?: boolean
}

export function LikeButton({ trackId, size = 'md', revealOnHover = false }: LikeButtonProps) {
  const t = useT()
  const liked = useIsLiked(trackId)
  const toggle = useLikes((s) => s.toggle)

  return (
    <IconButton
      size={size}
      label={liked ? t('action.unlike') : t('action.like')}
      aria-pressed={liked}
      tone={liked ? 'accent' : 'default'}
      className={
        revealOnHover && !liked ? 'md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100' : ''
      }
      onClick={(e) => {
        e.stopPropagation() // don't trigger the row's play action
        toggle(trackId)
      }}
    >
      <HeartIcon size={size === 'sm' ? 16 : 20} filled={liked} />
    </IconButton>
  )
}