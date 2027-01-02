import { Link } from 'react-router-dom'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { useT } from '@/lib/i18n'
import { useAuth } from '@/store/auth'

/**
 * Desktop-only profile pill for the bottom of the navigation sidebar. It is loaded on demand so
 * the account store and avatar code stay out of the main entry chunk. A click only navigates to
 * `/profile`; it never touches the audio engine, so playback keeps running. In compact mode it
 * renders as a framed avatar-only button for the icon rail.
 */
export function SidebarProfile({ compact = false }: { compact?: boolean }) {
  const t = useT()
  const name = useAuth((s) => s.name)
  const email = useAuth((s) => s.email)
  const userId = useAuth((s) => s.userId)
  const avatarUrl = useAuth((s) => s.avatarUrl)
  const displayName = name?.trim() || email?.split('@')[0] || (!userId ? t('profile.guest') : t('auth.account'))

  if (compact) {
    return (
      <Link
        to="/profile"
        aria-label={t('sidebar.profileOpen')}
        title={displayName}
        className="group mx-auto grid h-11 w-11 place-items-center rounded-[16px] border border-line/70 bg-fg/[0.03] p-[3px] transition-[border-color,background-color,transform,box-shadow] duration-200 hover:border-accent/45 hover:bg-accent/10 active:scale-[0.96] motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
      >
        <span className="sidebar-avatar-frame grid h-full w-full place-items-center overflow-hidden rounded-[12px]">
          <ProfileAvatar
            name={displayName}
            avatarUrl={avatarUrl}
            className="h-full w-full overflow-hidden rounded-[12px] text-sm ring-1 ring-fg/10"
            iconSize={16}
          />
        </span>
      </Link>
    )
  }

  return (
    <Link
      to="/profile"
      aria-label={t('sidebar.profileOpen')}
      title={t('sidebar.profileOpen')}
      className="group flex min-w-0 items-center gap-2.5 rounded-2xl border border-line/70 bg-fg/[0.03] p-2 transition-[border-color,background-color,transform,box-shadow] duration-200 hover:border-accent/40 hover:bg-fg/[0.06] active:scale-[0.99] motion-reduce:transition-none motion-reduce:transform-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
    >
      <span className="sidebar-avatar-frame grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-[14px]">
        <ProfileAvatar
          name={displayName}
          avatarUrl={avatarUrl}
          className="h-full w-full overflow-hidden rounded-[12px] text-sm ring-1 ring-fg/10"
          iconSize={17}
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-fg">{displayName}</span>
      </span>
    </Link>
  )
}
