import { UserIcon } from '@/components/icons-extra'
import { avatarGradient } from '@/lib/avatars'

interface Props {
  name: string
  avatarId: string
  avatarImage: string | null
  /** Sizing + shape (e.g. "h-9 w-9 rounded-full text-sm"). */
  className?: string
  iconSize?: number
}

/** Renders the current avatar: uploaded image → curated gradient → initial → generic icon. */
export function ProfileAvatar({ name, avatarId, avatarImage, className = '', iconSize = 20 }: Props) {
  if (avatarImage) {
    return <img src={avatarImage} alt="" className={`object-cover ${className}`} />
  }

  const initial = name.trim().charAt(0).toLocaleUpperCase()
  return (
    <span
      aria-hidden="true"
      className={`grid place-items-center font-semibold text-white ${className}`}
      style={{ backgroundImage: avatarGradient(avatarId) }}
    >
      {initial || <UserIcon size={iconSize} />}
    </span>
  )
}
