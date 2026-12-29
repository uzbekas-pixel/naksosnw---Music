import { Link } from 'react-router-dom'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { useT } from '@/lib/i18n'
import { useAuth } from '@/store/auth'

/**
 * Desktop-only profile pill for the bottom of the navigation rail. It is loaded on demand so the
 * account store and avatar code stay out of the main entry chunk. A click only navigates to
 * `/profile`; it never touches the audio engine, so playback keeps running.
 */
export function SidebarProfile() {
  const t = useT()
  const name = useAuth((s) => s.name)
  const email = useAuth((s) => s.email)
  const userId = useAuth((s) => s.userId)
  const avatarUrl = useAuth((s) => s.avatarUrl)
  const displayName = name?.trim() || email?.split('@')[0] || (!userId ? t('profile.guest') : t('auth.account'))

  return (
    <Link
      to="/profile"
      aria-label={t('sidebar.profileOpen')}
      title={t('sidebar.profileOpen')}
      className="group flex min-w-0 items-center gap-2.5 rounded-xl border border-line/70 bg-fg/[0.03] p-2 transition-colors duration-150 hover:border-accent/40 hover:bg-fg/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
    >
      <ProfileAvatar
        name={displayName}
        avatarUrl={avatarUrl}
        className="h-9 w-9 shrink-0 rounded-full text-sm ring-1 ring-white/10"
        iconSize={16}
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-fg">{displayName}</span>
      </span>
    </Link>
  )
}
