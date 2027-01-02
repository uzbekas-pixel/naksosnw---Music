import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRightIcon, ListIcon } from '@/components/icons'
import {
  ArrowUpRightIcon,
  BackIcon,
  BookIcon,
  CameraIcon,
  EqualizerIcon,
  KeyboardIcon,
  PencilIcon,
  SparkleIcon,
  StatsIcon,
  TelegramIcon,
} from '@/components/icons-extra'
import { ActiveBadgeMark } from '@/components/premium/PremiumBadge'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { FeedbackChat } from '@/components/settings/FeedbackChat'
import { blobToDataUrl, resizeCoverImage } from '@/services/audioMeta'
import { authErrorMessage } from '@/lib/authMessages'
import { useT } from '@/lib/i18n'
import { USERNAME_PATTERN } from '@/services/profiles'
import { useAuth } from '@/store/auth'
import { useSavedTracks } from '@/store/library'
import { useLikes } from '@/store/likes'
import { useActiveBadge } from '@/store/premium'
import { useStats } from '@/store/stats'
import { useUi } from '@/store/ui'
import { useUserPlaylists } from '@/store/userPlaylists'

const APP_VERSION = 'naksosnw - Music v1.0'

const FIELD =
  'mt-2 w-full rounded-xl border border-line bg-base/50 px-3.5 py-2.5 text-base text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none sm:text-sm'
const LABEL = 'font-mono text-[11px] uppercase tracking-[0.18em] text-dim'
const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80'
const SURFACE = 'border border-line bg-fg/[0.03] backdrop-blur-md'

type ProfileScreen = 'home' | 'edit' | 'help' | 'feedback'

/** Feather-soft ambient glow behind the identity header; fades completely into the dark canvas. */
function AmbientGlow() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 -top-20 h-[24rem] overflow-hidden">
      <div className="absolute left-1/2 top-0 h-80 w-[44rem] max-w-[170%] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(16,185,129,0.16),rgba(20,184,166,0.07)_46%,transparent_76%)] blur-2xl" />
      <div className="absolute left-[12%] top-10 h-64 w-64 rounded-full bg-[radial-gradient(closest-side,rgba(99,102,241,0.15),transparent_72%)] blur-3xl" />
      <div className="absolute right-[10%] top-6 h-56 w-56 rounded-full bg-[radial-gradient(closest-side,rgba(20,184,166,0.1),transparent_74%)] blur-3xl" />
    </div>
  )
}

function SubHeader({ title, onBack }: { title: string; onBack: () => void }) {
  const t = useT()
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        aria-label={t('action.back')}
        onClick={onBack}
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-dim transition-colors duration-150 hover:bg-fg/[0.06] hover:text-fg motion-reduce:transition-none ${FOCUS}`}
      >
        <BackIcon size={18} />
      </button>
      <h2 className="min-w-0 truncate text-lg font-semibold tracking-tight text-fg">{title}</h2>
    </div>
  )
}

/** Hairline action row inside a grouped list: icon, label, short hint and a chevron. */
function ActionRow({
  icon,
  label,
  hint,
  to,
  onClick,
}: {
  icon: ReactNode
  label: string
  hint?: string
  to?: string
  onClick?: () => void
}) {
  const body = (
    <>
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-fg/[0.05] text-dim transition-colors duration-150 group-hover:text-accent motion-reduce:transition-none">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-fg">{label}</span>
        {hint && <span className="mt-0.5 block truncate text-xs text-dim">{hint}</span>}
      </span>
      <ChevronRightIcon
        size={16}
        className="shrink-0 text-dim/70 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-accent motion-reduce:transition-none"
      />
    </>
  )
  const cls = `group flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-fg/[0.045] motion-reduce:transition-none ${FOCUS}`
  if (to) {
    return (
      <Link to={to} className={cls}>
        {body}
      </Link>
    )
  }
  return (
    <button type="button" onClick={onClick} className={cls}>
      {body}
    </button>
  )
}

/** One FAQ disclosure row: the question stays compact, tapping it reveals the answer. */
function FaqItem({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className={`group flex w-full items-center gap-3 px-4 py-3.5 text-left text-fg transition-colors duration-150 hover:bg-fg/[0.045] motion-reduce:transition-none ${FOCUS}`}
      >
        <span className="min-w-0 flex-1 text-sm font-medium">{q}</span>
        <ChevronRightIcon
          size={16}
          className={`shrink-0 text-dim transition-transform duration-200 motion-reduce:transition-none ${
            open ? 'rotate-90 text-accent' : 'group-hover:text-accent'
          }`}
        />
      </button>
      {open && <p className="animate-fade px-4 pb-4 text-xs leading-relaxed text-dim sm:text-sm">{a}</p>}
    </div>
  )
}

/**
 * Profile destination. One atmospheric page with a soft ambient glow, a clean identity header,
 * an interactive three-stat strip and hairline action rows. Edit Profile, Help & About and
 * Developer Feedback open as nested sub-views with a back button. Settings stays on its own route.
 * All account data comes from the existing scoped stores, so per-account isolation is unchanged.
 */
export function ProfileView() {
  const t = useT()
  const available = useAuth((s) => s.available)
  const userId = useAuth((s) => s.userId)
  const email = useAuth((s) => s.email)
  const name = useAuth((s) => s.name)
  const username = useAuth((s) => s.username)
  const avatarUrl = useAuth((s) => s.avatarUrl)
  const bio = useAuth((s) => s.bio)
  const isRoleAdmin = useAuth((s) => s.roleReady && s.role === 'admin')
  const busy = useAuth((s) => s.busy)
  const error = useAuth((s) => s.error)

  const savedTracks = useSavedTracks()
  const activeBadge = useActiveBadge()
  const likedCount = useLikes((s) => Object.keys(s.likedAt).length)
  const playlistCount = useUserPlaylists((s) => s.playlists.length)
  // Kept subscribed so stat changes re-render, even though listening time lives in Settings → Stats.
  useStats((s) => s.seconds)

  const [view, setView] = useState<ProfileScreen>('home')
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [draftUsername, setDraftUsername] = useState('')
  const [draftBio, setDraftBio] = useState('')
  const [draftAvatar, setDraftAvatar] = useState('')
  const [localError, setLocalError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  const displayName = name?.trim() || email?.split('@')[0] || ''
  const shownError = localError || authErrorMessage(t, error) || ''

  // Clear any stale auth error when leaving the page or closing the edit form.
  useEffect(() => {
    if (view !== 'edit') useAuth.getState().clearFeedback()
  }, [view])

  // Escape steps back to the profile home from any nested sub-view.
  useEffect(() => {
    if (view === 'home') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setView('home')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view])

  // Only a signed-in account can edit its profile; a session end (sign-out) falls back to the
  // profile home without any state write in an effect.
  const currentView: ProfileScreen = view === 'edit' && !userId ? 'home' : view

  const startEdit = () => {
    setDraftName(name ?? '')
    setDraftUsername(username ?? '')
    setDraftBio(bio ?? '')
    setDraftAvatar(avatarUrl ?? '')
    setLocalError('')
    useAuth.getState().clearFeedback()
    setConfirmSignOut(false)
    setView('edit')
  }

  const onAvatarFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const resized = await resizeCoverImage(file, 256)
    const dataUrl = resized ? await blobToDataUrl(resized) : null
    if (dataUrl) setDraftAvatar(dataUrl)
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const nextUsername = draftUsername.trim()
    if ((username || nextUsername) && !USERNAME_PATTERN.test(nextUsername)) {
      setLocalError(t('auth.usernameInvalid'))
      return
    }
    setLocalError('')
    await useAuth.getState().updateProfile({
      name: draftName,
      bio: draftBio,
      avatarUrl: draftAvatar,
      ...(nextUsername ? { username: nextUsername } : {}),
    })
    if (!useAuth.getState().error) setView('home')
  }

  const statusLine = userId
    ? t('auth.syncOn')
    : available
      ? t('profile.guestHint')
      : t('profile.cloudOff')

  const stats = [
    { to: '/saved', value: savedTracks.length, label: t('profile.statSaved') },
    { to: '/liked', value: likedCount, label: t('profile.statLiked') },
    { to: '/my-playlists', value: playlistCount, label: t('profile.statPlaylists') },
  ]

  const backHome = () => setView('home')

  return (
    <section className="relative pb-10 pt-5" aria-label={t('profile.title')}>
      <AmbientGlow />

      <div className="relative mx-auto max-w-xl">
        {currentView === 'home' && (
          <div className="animate-fade space-y-7">
            {/* Identity header: avatar with halo + camera badge, name, username, bio and edit/sign-in. */}
            <header className="flex flex-col items-center text-center sm:flex-row sm:items-center sm:gap-5 sm:text-left">
              <div className="relative shrink-0">
                <span
                  aria-hidden="true"
                  className="absolute -inset-4 rounded-full bg-accent/20 blur-2xl"
                />
                <ProfileAvatar
                  name={displayName || email || ''}
                  avatarUrl={avatarUrl}
                  className="relative h-24 w-24 rounded-full text-4xl shadow-[0_18px_50px_-20px_rgba(0,0,0,0.9)] ring-1 ring-line sm:h-28 sm:w-28"
                  iconSize={40}
                />
                {userId && (
                  <button
                    type="button"
                    onClick={startEdit}
                    aria-label={t('profile.uploadPhoto')}
                    title={t('profile.edit')}
                    className={`absolute bottom-0.5 right-0.5 grid h-8 w-8 place-items-center rounded-full border border-line bg-base/80 text-fg backdrop-blur-md transition-colors duration-150 hover:border-accent/50 hover:text-accent motion-reduce:transition-none ${FOCUS}`}
                  >
                    <CameraIcon size={15} />
                  </button>
                )}
              </div>

              <div className="mt-4 min-w-0 flex-1 sm:mt-0">
                <div className="flex min-w-0 max-w-full flex-wrap items-center justify-center gap-1.5 sm:justify-start">
                  <p className="min-w-0 max-w-full break-words text-2xl font-semibold tracking-tight text-fg">
                    {displayName || (userId ? t('auth.account') : t('profile.guest'))}
                  </p>
                  {activeBadge && (
                    <ActiveBadgeMark
                      badge={activeBadge}
                      className="h-6 w-6 self-center [&_svg]:h-3.5 [&_svg]:w-3.5"
                    />
                  )}
                </div>
                {username && <p className="mt-1 truncate font-mono text-xs text-dim">@{username}</p>}
                {bio && (
                  <p className="mx-auto mt-2 max-w-md break-words text-sm leading-relaxed text-dim sm:mx-0">
                    {bio}
                  </p>
                )}

                <div className="mt-4 flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                  {userId ? (
                    <button
                      type="button"
                      onClick={startEdit}
                      className={`inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-fg/[0.05] px-4 text-xs font-medium text-fg backdrop-blur-md transition-colors duration-150 hover:border-accent/45 hover:text-accent motion-reduce:transition-none ${FOCUS}`}
                    >
                      <PencilIcon size={14} />
                      {t('profile.edit')}
                    </button>
                  ) : available ? (
                    <button
                      type="button"
                      onClick={() => useUi.getState().openAuth()}
                      className={`inline-flex h-9 items-center rounded-full bg-accent px-4 text-xs font-medium text-on-accent transition-transform duration-100 hover:brightness-110 active:scale-[0.98] motion-reduce:transition-none ${FOCUS}`}
                    >
                      {t('profile.signInCta')}
                    </button>
                  ) : null}
                </div>

                <div className="mt-3 space-y-0.5 text-xs leading-relaxed text-dim">
                  {email && <p className="truncate">{t('profile.signedInEmail', { email })}</p>}
                  <p className="mx-auto max-w-md text-balance sm:mx-0">{statusLine}</p>
                </div>
              </div>
            </header>

            {/* At-a-glance stats: light glass strip with hairline dividers, each one opens its view. */}
            <nav aria-label={t('profile.quickLinks')} className={`grid grid-cols-3 overflow-hidden rounded-2xl ${SURFACE}`}>
              {stats.map((stat, index) => (
                <Link
                  key={stat.to}
                  to={stat.to}
                  className={`group flex min-w-0 flex-col items-center gap-1 px-2 py-4 text-center transition-colors duration-150 hover:bg-fg/[0.045] motion-reduce:transition-none ${FOCUS} ${
                    index > 0 ? 'border-l border-line' : ''
                  }`}
                >
                  <span className="tnum text-xl font-semibold leading-none text-fg transition-colors duration-150 group-hover:text-accent motion-reduce:transition-none">
                    {stat.value}
                  </span>
                  <span className="text-[11px] leading-tight text-dim sm:text-xs">{stat.label}</span>
                </Link>
              ))}
            </nav>

            {/* Compact history shortcut into the dedicated date-grouped Listening History view. */}
            <Link
              to="/history"
              className={`group flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left transition-colors duration-150 hover:bg-fg/[0.045] motion-reduce:transition-none ${SURFACE} ${FOCUS}`}
            >
              <ListIcon size={16} className="shrink-0 text-dim transition-colors group-hover:text-accent" />
              <span className="min-w-0 flex-1 truncate text-sm text-fg">{t('history.title')}</span>
              <span className="hidden shrink-0 text-xs text-dim sm:inline">{t('home.historyHint')}</span>
              <ChevronRightIcon
                size={16}
                className="shrink-0 text-dim/70 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-accent motion-reduce:transition-none"
              />
            </Link>

            {/* Grouped hairline action list. */}
            <section
              aria-label={t('profile.actions')}
              className={`divide-y divide-line overflow-hidden rounded-2xl ${SURFACE}`}
            >
              {userId && (
                <ActionRow
                  icon={<PencilIcon size={15} />}
                  label={t('profile.edit')}
                  hint={t('profile.editHint')}
                  onClick={startEdit}
                />
              )}
              <ActionRow
                to="/settings"
                icon={<EqualizerIcon size={15} />}
                label={t('profile.settings')}
                hint={t('profile.settingsHint')}
              />
              <ActionRow
                icon={<BookIcon size={15} />}
                label={t('profile.help')}
                hint={t('profile.helpHint')}
                onClick={() => setView('help')}
              />
              <ActionRow
                icon={<TelegramIcon size={15} />}
                label={t('profile.feedback')}
                hint={t('profile.feedbackHint')}
                onClick={() => setView('feedback')}
              />
              <ActionRow
                to="/premium"
                icon={<SparkleIcon size={15} />}
                label={t('premium.title')}
                hint={t('premium.menuHint')}
              />
              {isRoleAdmin && (
                <ActionRow
                  to="/admin"
                  icon={<StatsIcon size={15} />}
                  label={t('admin.title')}
                  hint={t('admin.subtitle')}
                />
              )}
            </section>

            {/* Session footer: quiet until hovered or focused. */}
            <div className="pt-1">
              {userId ? (
                confirmSignOut ? (
                  <div className={`rounded-2xl px-4 py-3 ${SURFACE}`}>
                    <p className="text-xs leading-relaxed text-dim">
                      {t('profile.signOutConfirm', { name: displayName || email || t('auth.account') })}
                    </p>
                    {busy ? (
                      <div className="mt-2.5 flex w-full items-center justify-center gap-2 py-2">
                        <span
                          aria-hidden="true"
                          className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-accent motion-reduce:animate-none"
                        />
                        <p className="text-xs text-dim">{t('auth.working')}</p>
                      </div>
                    ) : (
                      <div className="mt-2.5 flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmSignOut(false)}
                          className={`rounded-full px-3.5 py-1.5 text-xs text-dim transition-colors hover:bg-fg/[0.06] hover:text-fg motion-reduce:transition-none ${FOCUS}`}
                        >
                          {t('profile.cancel')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void useAuth.getState().signOut()}
                          className={`rounded-full px-3.5 py-1.5 text-xs font-medium text-red-400 transition-colors hover:bg-red-500/10 hover:text-red-300 motion-reduce:transition-none ${FOCUS}`}
                        >
                          {t('profile.signOutShort')}
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmSignOut(true)}
                    className={`mx-auto block rounded-full px-4 py-2 text-xs text-dim transition-colors duration-150 hover:text-red-400 motion-reduce:transition-none ${FOCUS}`}
                  >
                    {t('profile.signOut')}
                  </button>
                )
              ) : available ? (
                <button
                  type="button"
                  onClick={() => useUi.getState().openAuth()}
                  className={`mx-auto block rounded-full px-4 py-2 text-xs text-dim transition-colors duration-150 hover:text-accent motion-reduce:transition-none ${FOCUS}`}
                >
                  {t('auth.signIn')}
                </button>
              ) : null}
            </div>
          </div>
        )}

        {currentView === 'edit' && (
          <div className="animate-fade space-y-5">
            <SubHeader title={t('profile.editTitle')} onBack={backHome} />
            <div className={`rounded-2xl p-4 sm:p-5 ${SURFACE}`}>
              <form className="space-y-4" onSubmit={submit}>
                <input ref={fileRef} type="file" accept="image/*" onChange={onAvatarFile} className="hidden" />
                <div className="flex flex-col items-center">
                  <div className="relative">
                    <span aria-hidden="true" className="absolute -inset-3 rounded-full bg-accent/20 blur-2xl" />
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      className={`relative rounded-full ${FOCUS}`}
                      aria-label={t('profile.uploadPhoto')}
                    >
                      <ProfileAvatar
                        name={draftName || displayName}
                        avatarUrl={draftAvatar.trim() || null}
                        className="h-24 w-24 rounded-full text-4xl ring-1 ring-line"
                        iconSize={40}
                      />
                      <span className="absolute bottom-0 right-0 grid h-8 w-8 place-items-center rounded-full border border-line bg-base/85 text-fg backdrop-blur-md">
                        <CameraIcon size={15} />
                      </span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    className={`mt-2 rounded-full px-2 py-1 text-xs text-accent transition-colors hover:underline motion-reduce:transition-none ${FOCUS}`}
                  >
                    {t('profile.uploadPhoto')}
                  </button>
                </div>

                <label className="block">
                  <span className={LABEL}>{t('auth.username')}</span>
                  <input
                    value={draftUsername}
                    maxLength={24}
                    placeholder={t('auth.usernamePlaceholder')}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    onChange={(e) => setDraftUsername(e.target.value.replace(/\s+/g, ''))}
                    className={FIELD}
                  />
                  <span className="mt-1.5 block text-[11px] leading-relaxed text-dim">{t('auth.usernameHint')}</span>
                </label>

                <label className="block">
                  <span className={LABEL}>{t('auth.displayName')}</span>
                  <input
                    value={draftName}
                    maxLength={40}
                    placeholder={t('auth.displayNamePlaceholder')}
                    onChange={(e) => setDraftName(e.target.value)}
                    className={FIELD}
                  />
                </label>

                <label className="block">
                  <span className={LABEL}>{t('auth.bio')}</span>
                  <input
                    value={draftBio}
                    maxLength={120}
                    placeholder={t('auth.bioPlaceholder')}
                    onChange={(e) => setDraftBio(e.target.value)}
                    className={FIELD}
                  />
                </label>

                {shownError && (
                  <p role="alert" className="text-xs leading-relaxed text-red-400">
                    {shownError}
                  </p>
                )}

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={backHome}
                    className={`h-10 flex-1 rounded-full border border-line bg-fg/[0.04] text-sm text-dim transition-colors duration-150 hover:bg-fg/[0.07] hover:text-fg motion-reduce:transition-none ${FOCUS}`}
                  >
                    {t('profile.cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className={`h-10 flex-1 rounded-full bg-accent text-sm font-medium text-on-accent transition-transform duration-100 hover:brightness-110 active:scale-[0.98] disabled:opacity-40 motion-reduce:transition-none ${FOCUS}`}
                  >
                    {busy ? t('action.saving') : t('auth.saveProfile')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {currentView === 'help' && (
          <div className="animate-fade space-y-6">
            <SubHeader title={t('profile.help')} onBack={backHome} />

            {/* Shortcuts + FAQ accordions. */}
            <div className={`divide-y divide-line overflow-hidden rounded-2xl ${SURFACE}`}>
              <button
                type="button"
                onClick={() => useUi.getState().openShortcuts()}
                className={`group hidden w-full items-center gap-3 px-4 py-3.5 text-left transition-colors duration-150 hover:bg-fg/[0.045] motion-reduce:transition-none md:flex ${FOCUS}`}
              >
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-fg/[0.05] text-dim transition-colors group-hover:text-accent">
                  <KeyboardIcon size={15} />
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg">{t('settings.shortcuts')}</span>
                <ChevronRightIcon
                  size={16}
                  className="shrink-0 text-dim/70 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-accent motion-reduce:transition-none"
                />
              </button>
              <FaqItem q={t('help.lyrics.q')} a={t('help.lyrics.a')} />
              <FaqItem q={t('help.playback.q')} a={t('help.playback.a')} />
              <FaqItem q={t('help.offline.q')} a={t('help.offline.a')} />
            </div>

            {/* Version and author link. */}
            <div className={`divide-y divide-line overflow-hidden rounded-2xl ${SURFACE}`}>
              <div className="flex w-full items-center gap-3 px-4 py-3.5">
                <span className="min-w-0 flex-1 truncate text-sm text-fg">{APP_VERSION}</span>
              </div>
              <a
                href="https://t.me/naksosnw"
                target="_blank"
                rel="noopener noreferrer"
                className={`group flex items-center gap-3 px-4 py-3.5 text-sm text-fg transition-colors duration-150 hover:bg-fg/[0.045] motion-reduce:transition-none ${FOCUS}`}
              >
                <TelegramIcon size={15} className="shrink-0 text-dim transition-colors group-hover:text-accent" />
                <span className="min-w-0 flex-1 truncate">{t('settings.telegram')}</span>
                <ArrowUpRightIcon size={14} className="shrink-0 text-dim transition-colors group-hover:text-accent" />
              </a>
            </div>
          </div>
        )}

        {currentView === 'feedback' && (
          <div className="animate-fade space-y-5">
            <SubHeader title={t('profile.feedback')} onBack={backHome} />
            {/* The existing chat flow, kept inside its own compact translucent surface. */}
            <div className={`overflow-hidden rounded-2xl ${SURFACE}`}>
              <FeedbackChat />
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
