import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { ChevronRightIcon, CloseIcon, HeartIcon, ListIcon, NoteIcon, PauseIcon, PlayIcon } from '@/components/icons'
import { BackIcon, CameraIcon, EqualizerIcon, ListPlusIcon, PencilIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { IconButton } from '@/components/ui/IconButton'
import { blobToDataUrl, resizeCoverImage } from '@/services/audioMeta'
import { useT } from '@/lib/i18n'
import { authErrorMessage } from '@/lib/authMessages'
import { USERNAME_PATTERN } from '@/services/profiles'
import { useAuth } from '@/store/auth'
import { useHistory } from '@/store/history'
import { useLikes } from '@/store/likes'
import { useOnlineTracks } from '@/store/onlineTracks'
import { usePlayer } from '@/store/player'
import { useUi } from '@/store/ui'
import { useUserPlaylists } from '@/store/userPlaylists'

/** The profile card swaps between the summary and the edit form in place. */
type View = 'main' | 'edit'

const FIELD =
  'mt-1.5 w-full rounded-sm border border-line bg-base/70 px-3 py-2 text-sm text-fg placeholder:text-dim transition-all duration-200 focus:border-accent/60 focus:ring-2 focus:ring-accent/20 focus:outline-none'
const LABEL = 'font-mono text-[11px] uppercase tracking-[0.18em] text-dim'
const AVATAR_SIZE = 'h-24 w-24 rounded-full text-4xl ring-4 ring-raised'

/** Decorative equalizer bar heights (0–1), centred inside the cover banner. */
const BARS = [0.35, 0.6, 0.9, 0.5, 0.8, 0.4, 0.7, 1, 0.55, 0.85, 0.45, 0.75, 0.3, 0.65, 0.5, 0.9]

/** One iOS-style grouped list of action rows, separated by theme-aware hairlines. */
function MenuGroup({ children }: { children: ReactNode }) {
  return <div className="hairline divide-y divide-line overflow-hidden rounded-md bg-base/40 text-fg">{children}</div>
}

/** A single tappable menu row: leading icon chip, label, optional value and a right chevron. */
function MenuRow({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full items-center gap-3 px-3 py-3 text-left text-fg transition-colors hover:bg-raised-2 sm:px-4"
    >
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-sm bg-accent/15 text-accent transition-colors group-hover:bg-accent/25">
        {icon}
      </span>
      {/* Hard-locked to the theme foreground: the inline `color`/`opacity` override beats any
          inherited dim/muted class or hover colour shift, so the title stays fully opaque and
          legible in every theme and state. Hover feedback lives on the icon chip and chevron. */}
      <span
        className="mr-2 min-w-0 flex-1 text-sm font-medium leading-snug sm:text-base"
        style={{ color: 'var(--color-fg)', opacity: 1 }}
      >
        {label}
      </span>
      <ChevronRightIcon
        size={16}
        className="shrink-0 text-dim transition-[color,transform] duration-150 group-hover:translate-x-0.5 group-hover:text-accent"
      />
    </button>
  )
}

/** Clickable stat tile; tapping it closes the profile and jumps to the matching view. */
function StatCard({ icon, label, value, onClick }: { icon: ReactNode; label: string; value: number; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex flex-col items-center rounded-md border border-line bg-base/50 p-2.5 text-center text-fg transition-all duration-150 hover:border-accent/40 hover:bg-raised-2 active:scale-[0.97] sm:p-4"
    >
      <span className="grid h-8 w-8 place-items-center rounded-full bg-accent/15 text-accent transition-colors group-hover:bg-accent/25">
        {icon}
      </span>
      <span className="tnum mt-1.5 text-lg font-semibold leading-none text-fg">{value}</span>
      <span className="mt-1 text-[11px] leading-tight text-dim sm:text-xs">{label}</span>
    </button>
  )
}

/**
 * Account profile modal, driven by the live Supabase session: a gradient cover banner that fades
 * into the card, an overlapping avatar whose camera badge uploads a local image, name / bio / email
 * and a sync badge, tappable library stats, a "recently played" mini-card and a short action list.
 * Every surface reads from the theme tokens, so it adapts cleanly to Light and Dark.
 */
export function ProfileSheet() {
  const t = useT()
  const navigate = useNavigate()
  const open = useUi((s) => s.profileOpen)
  const close = useUi((s) => s.closeProfile)

  const userId = useAuth((s) => s.userId)
  const email = useAuth((s) => s.email)
  const name = useAuth((s) => s.name)
  const username = useAuth((s) => s.username)
  const avatarUrl = useAuth((s) => s.avatarUrl)
  const bio = useAuth((s) => s.bio)
  const isRoleAdmin = useAuth((s) => s.roleReady && s.role === 'admin')
  const busy = useAuth((s) => s.busy)
  const error = useAuth((s) => s.error)

  const savedTracks = useOnlineTracks((s) => s.tracks.length)
  const liked = useLikes((s) => Object.keys(s.likedAt).length)
  const playlists = useUserPlaylists((s) => s.playlists.length)

  const entries = useHistory((s) => s.entries)
  const current = usePlayer((s) => s.current)
  const status = usePlayer((s) => s.status)
  // Most recently played (the tail of the session history), falling back to the live queue item.
  const featured = entries.length > 0 ? entries[entries.length - 1].track : current

  const [view, setView] = useState<View>('main')
  const [draftName, setDraftName] = useState('')
  const [draftUsername, setDraftUsername] = useState('')
  const [draftBio, setDraftBio] = useState('')
  const [draftAvatar, setDraftAvatar] = useState('')
  const [localError, setLocalError] = useState('')
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  useDialogFocus(open, panelRef)

  const displayName = name || email?.split('@')[0] || ''
  const isCurrent = featured != null && current?.id === featured.id
  // Localize auth / profile validation errors for the active language.
  const shownError = localError || authErrorMessage(t, error) || ''

  // Closing also drops any in-progress sub-view, so reopening always starts on the profile.
  const handleClose = useCallback(() => {
    setView('main')
    setConfirmSignOut(false)
    close()
  }, [close])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, handleClose])

  // Clear any stale error / success note each time the modal opens.
  useEffect(() => {
    if (!open) return
    useAuth.getState().clearFeedback()
  }, [open])

  // Dismiss the modal if the session ends (e.g. right after sign-out).
  useEffect(() => {
    if (open && !userId) close()
  }, [open, userId, close])

  /** Close the sheet, then jump to a section of the player. */
  const go = (path: string) => {
    handleClose()
    navigate(path)
  }

  /** Close the sheet, then open the shared listening-history bottom sheet. */
  const openHistory = () => {
    handleClose()
    useUi.getState().openQueue()
  }

  const startEdit = () => {
    setDraftName(name ?? '')
    setDraftUsername(username ?? '')
    setDraftBio(bio ?? '')
    setDraftAvatar(avatarUrl ?? '')
    setLocalError('')
    useAuth.getState().clearFeedback()
    setView('edit')
  }

  /** Open the OS file picker for a custom avatar image. */
  const pickAvatar = () => fileRef.current?.click()

  // Downscale the picked image to a small data URL so it fits comfortably in the account metadata.
  const onAvatarFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = '' // allow re-selecting the same file
    if (!file) return
    const resized = await resizeCoverImage(file, 256)
    const dataUrl = resized ? await blobToDataUrl(resized) : null
    if (!dataUrl) return
    if (view === 'edit') setDraftAvatar(dataUrl)
    else await useAuth.getState().updateProfile({ avatarUrl: dataUrl })
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const nextUsername = draftUsername.trim()
    // A username is required once the account has one; otherwise it may stay empty until claimed.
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
    // Keep the form open when Supabase rejects the change so the error stays visible.
    if (!useAuth.getState().error) setView('main')
  }

  const playFeatured = () => {
    if (!featured) return
    handleClose()
    if (isCurrent) usePlayer.getState().togglePlay()
    else usePlayer.getState().playQueue([featured], 0, { type: 'library' })
  }

  return (
    <div className={`fixed inset-0 z-[80] ${open ? '' : 'pointer-events-none'}`} inert={!open}>
      <div
        className={`absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity duration-300 ease-out motion-reduce:transition-none ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={handleClose}
        aria-hidden="true"
      />
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-4">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label={t('auth.account')}
          className={`glass pointer-events-auto relative flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-lg text-fg shadow-2xl transition-all duration-300 ease-out motion-reduce:transition-none ${
            open ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
          }`}
        >
          {/* Shared avatar file picker, triggered by the camera badges. */}
          <input ref={fileRef} type="file" accept="image/*" onChange={onAvatarFile} className="hidden" />

          <div className="min-h-0 flex-1 overflow-y-auto text-fg">
            {view === 'main' ? (
              <>
                {/* Cover banner: accent gradient, soft glows, a drifting wave and a fade into the card. */}
                <div className="relative">
                  <div aria-hidden="true" className="relative h-28 w-full overflow-hidden">
                    <div
                      className="absolute inset-0"
                      style={{
                        backgroundImage:
                          'linear-gradient(120deg, color-mix(in srgb, var(--color-accent) 88%, #000) 0%, var(--color-accent) 48%, color-mix(in srgb, var(--color-accent) 55%, #fff) 100%)',
                      }}
                    />
                    <div className="absolute -right-6 -top-10 h-32 w-32 rounded-full bg-white/25 blur-3xl" />
                    <div className="absolute -bottom-12 -left-6 h-28 w-28 rounded-full bg-white/15 blur-3xl" />
                    <svg
                      className="absolute inset-x-0 bottom-0 h-16 w-full text-white/25"
                      viewBox="0 0 400 64"
                      preserveAspectRatio="none"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                    >
                      <path d="M0 40 C 34 10 66 10 100 40 S 166 70 200 40 S 266 10 300 40 S 366 70 400 40" />
                      <path d="M0 50 C 34 22 66 22 100 50 S 166 78 200 50 S 266 22 300 50 S 366 78 400 50" opacity="0.55" />
                    </svg>
                    <div className="absolute inset-x-0 bottom-2 flex h-10 items-end justify-center gap-[3px]">
                      {BARS.map((h, i) => (
                        <span
                          key={i}
                          className="w-[3px] origin-bottom rounded-full bg-white/40 motion-safe:animate-eq"
                          style={{ height: `${h * 100}%`, animationDelay: `${i * 90}ms` }}
                        />
                      ))}
                    </div>
                    {/* Soft fade from the banner into the card surface — no harsh edge. */}
                    <div
                      className="absolute inset-x-0 bottom-0 h-20"
                      style={{
                        backgroundImage:
                          'linear-gradient(to bottom, transparent, color-mix(in srgb, var(--color-raised) 72%, transparent))',
                      }}
                    />
                  </div>

                  <button
                    type="button"
                    aria-label={t('action.close')}
                    onClick={handleClose}
                    className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full border border-white/20 bg-black/25 text-white backdrop-blur-sm transition-colors hover:bg-black/40"
                  >
                    <CloseIcon size={18} />
                  </button>

                  <div className="absolute -bottom-12 left-1/2 -translate-x-1/2">
                    <div className="relative">
                      <ProfileAvatar
                        name={displayName || email || ''}
                        avatarUrl={avatarUrl}
                        className={AVATAR_SIZE}
                        iconSize={40}
                      />
                      <button
                        type="button"
                        aria-label={t('profile.uploadPhoto')}
                        title={t('profile.uploadPhoto')}
                        onClick={pickAvatar}
                        className="absolute -bottom-0.5 -right-0.5 grid h-8 w-8 place-items-center rounded-full bg-accent text-on-accent ring-2 ring-raised transition-transform duration-150 hover:scale-105 active:scale-95"
                      >
                        <CameraIcon size={16} />
                      </button>
                    </div>
                  </div>
                </div>

                <div className="px-5 pb-6 pt-14">
                  <div className="text-center">
                    <p className="truncate text-lg font-semibold text-fg">{displayName || t('auth.account')}</p>
                    {username && <p className="mt-0.5 truncate font-mono text-xs text-dim">@{username}</p>}
                  </div>

                  <div className="mt-6 grid grid-cols-3 gap-2 sm:gap-3">
                    <StatCard icon={<NoteIcon size={15} />} label={t('auth.statSavedTracks')} value={savedTracks} onClick={() => go('/saved')} />
                    <StatCard icon={<HeartIcon size={15} />} label={t('auth.statLiked')} value={liked} onClick={() => go('/liked')} />
                    <StatCard icon={<ListPlusIcon size={15} />} label={t('auth.statPlaylists')} value={playlists} onClick={() => go('/my-playlists')} />
                  </div>

                  {featured && (
                    <div className="mt-3">
                      <div className="hairline flex items-center gap-3 rounded-md bg-base/50 p-3">
                        <Artwork track={featured} className="h-12 w-12 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{t('profile.recent')}</p>
                          <p className="mt-1 truncate text-sm font-medium text-fg">{featured.title}</p>
                          <p className="truncate text-xs text-dim">{featured.artist}</p>
                        </div>
                        <button
                          type="button"
                          onClick={playFeatured}
                          aria-label={isCurrent && status === 'playing' ? t('action.pause') : t('action.play')}
                          className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent text-on-accent shadow-[0_0_20px_-4px_var(--color-accent)] transition-transform duration-150 hover:scale-105 active:scale-95"
                        >
                          {isCurrent && status === 'playing' ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="mt-6">
                    <MenuGroup>
                      <MenuRow icon={<PencilIcon size={15} />} label={t('profile.edit')} onClick={startEdit} />
                      <MenuRow icon={<ListIcon size={15} />} label={t('profile.history')} onClick={openHistory} />
                      <MenuRow icon={<EqualizerIcon size={15} />} label={t('profile.settings')} onClick={() => go('/settings')} />
                      {isRoleAdmin && (
                        <MenuRow icon={<ListIcon size={15} />} label={t('admin.title')} onClick={() => go('/admin')} />
                      )}
                    </MenuGroup>
                  </div>

                  <div className="mt-6">
                    {confirmSignOut ? (
                      <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3">
                        <p className="text-xs leading-relaxed text-fg">
                          {t('profile.signOutConfirm', { name: displayName || email || t('auth.account') })}
                        </p>
                        {busy ? (
                          <div className="mt-2.5 flex w-full flex-col items-center justify-center gap-2 p-4">
                            <span className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-accent motion-reduce:animate-none" />
                            <p className="text-center text-xs leading-tight text-dim">{t('auth.working')}</p>
                          </div>
                        ) : (
                          <div className="mt-2.5 grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmSignOut(false)}
                              className="hairline whitespace-nowrap rounded-md px-3 py-2.5 text-xs text-dim transition-colors hover:bg-raised-2 hover:text-fg sm:text-sm"
                            >
                              {t('profile.cancel')}
                            </button>
                            <button
                              type="button"
                              onClick={() => void useAuth.getState().signOut()}
                              className="whitespace-nowrap rounded-md bg-red-500 px-3 py-2.5 text-xs font-medium text-white transition-transform duration-100 hover:brightness-110 active:scale-[0.98] sm:text-sm"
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
                        className="hairline flex h-10 w-full items-center justify-center rounded-md text-sm font-medium text-red-500 transition-colors hover:bg-red-500/10"
                      >
                        {t('profile.signOut')}
                      </button>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-raised/80 px-3 py-3 backdrop-blur">
                  <IconButton label={t('action.back')} size="sm" onClick={() => setView('main')}>
                    <BackIcon size={18} />
                  </IconButton>
                  <h2 className="text-sm font-medium text-fg">{t('profile.edit')}</h2>
                </div>

                <form className="space-y-4 px-5 py-4" onSubmit={submit}>
                  <div className="flex flex-col items-center">
                    <button type="button" onClick={pickAvatar} className="relative" aria-label={t('profile.uploadPhoto')}>
                      <ProfileAvatar
                        name={draftName || displayName}
                        avatarUrl={draftAvatar.trim() || null}
                        className={AVATAR_SIZE}
                        iconSize={40}
                      />
                      <span className="absolute -bottom-0.5 -right-0.5 grid h-8 w-8 place-items-center rounded-full bg-accent text-on-accent ring-2 ring-raised">
                        <CameraIcon size={16} />
                      </span>
                    </button>
                    <button type="button" onClick={pickAvatar} className="mt-2 text-xs text-accent transition-colors hover:underline">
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

                  {shownError && <p className="text-xs leading-relaxed text-red-500">{shownError}</p>}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setView('main')}
                      className="hairline h-10 flex-1 rounded-md text-sm text-dim transition-colors hover:bg-raised-2 hover:text-fg"
                    >
                      {t('profile.cancel')}
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="h-10 flex-1 rounded-md bg-accent text-sm font-medium text-on-accent transition-transform duration-100 hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
                    >
                      {busy ? t('action.saving') : t('auth.saveProfile')}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
