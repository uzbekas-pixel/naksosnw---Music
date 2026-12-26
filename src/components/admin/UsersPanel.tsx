import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { ChevronRightIcon, NoteIcon, SearchIcon } from '@/components/icons'
import { Artwork } from '@/components/player/Artwork'
import { ProfileAvatar } from '@/components/profile/ProfileAvatar'
import { ImageIcon, PencilIcon, UploadIcon } from '@/components/icons-extra'
import { compressImage } from '@/lib/image'
import { useT } from '@/lib/i18n'
import {
  ADMIN_AUDIO_MAX_BYTES,
  adminAddTrack,
  adminUpdateProfile,
  adminUpdateTrack,
  canRestoreActivity,
  isMissingSchemaError,
  isStorageBucketMissingError,
  loadUserActivity,
  loadUserContent,
  restoreActivity,
  restoreDayState,
  searchProfiles,
  uploadTrackAudio,
  type AdminPlaylistRow,
  type AdminTrackRow,
} from '@/services/adminUsers'
import { uploadArtistImage } from '@/services/artistOverrides'
import type { ActivityRow, ActivitySnapshot } from '@/services/auditLog'
import { formatOverrideError } from '@/services/globalOverrides'
import { recordMonitorEvent } from '@/services/monitoring'
import { USERNAME_PATTERN, type UserProfile } from '@/services/profiles'
import { useLibrary } from '@/store/library'

const INPUT =
  'w-full rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none'
const SMALL_INPUT =
  'w-full rounded-md border border-line bg-base/50 px-2.5 py-1.5 text-xs text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:outline-none'
const PRIMARY_BUTTON =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-accent px-3.5 py-2 text-xs font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-50'
const GHOST_BUTTON =
  'hairline inline-flex items-center justify-center gap-2 rounded-xl bg-raised/40 px-3 py-1.5 text-[11px] font-medium text-fg transition-colors hover:bg-raised-2 disabled:opacity-50'
const ICON_BUTTON =
  'hairline grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-raised/40 text-dim transition-colors hover:bg-raised-2 hover:text-fg disabled:opacity-50'

type ActivityFilter = 'all' | 'user' | 'admin' | 'restore'

/** Main label for an account: the nickname (`display_name`), else the username without `@`. */
function profileLabel(profile: Pick<UserProfile, 'displayName' | 'username'>): string {
  const display = profile.displayName?.trim()
  if (display) return display
  const username = profile.username?.trim()
  return username || '—'
}

function actionLabel(t: ReturnType<typeof useT>, action: string): string {
  switch (action) {
    case 'track.add':
      return t('audit.track.add')
    case 'track.remove':
      return t('audit.track.remove')
    case 'track.update':
      return t('audit.track.update')
    case 'playlist.add':
      return t('audit.playlist.add')
    case 'playlist.remove':
      return t('audit.playlist.remove')
    case 'playlist.update':
      return t('audit.playlist.update')
    case 'profile.update':
      return t('audit.profile.update')
    case 'restore':
      return t('audit.restore')
    case 'track.cleanup':
      return t('audit.track.cleanup')
    default:
      return action
  }
}

function actorKind(entry: ActivityRow): 'restore' | 'admin' | 'user' {
  if (entry.action === 'restore') return 'restore'
  if (entry.actor_role === 'admin') return 'admin'
  return 'user'
}

function actorLabel(t: ReturnType<typeof useT>, entry: ActivityRow): string {
  const kind = actorKind(entry)
  if (kind === 'restore') return t('admin.users.actor.restore')
  if (kind === 'admin') return t('admin.users.actor.admin')
  return t('admin.users.actor.user')
}

function snapshotLabel(snapshot: Record<string, unknown> | null): string {
  if (!snapshot) return ''
  for (const key of ['title', 'name', 'display_name', 'username']) {
    const value = snapshot[key]
    if (typeof value === 'string' && value.trim()) return value
  }
  return ''
}

function formatSnapshotValue(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') {
    if (value.startsWith('data:')) return '[data]'
    return value.length > 140 ? `${value.slice(0, 140)}…` : value
  }
  if (Array.isArray(value)) return `[${value.length} items]`
  if (typeof value === 'object') {
    try {
      const text = JSON.stringify(value)
      return text.length > 140 ? `${text.slice(0, 140)}…` : text
    } catch {
      return String(value)
    }
  }
  return String(value)
}

function snapshotRows(snapshot: ActivitySnapshot | null): Array<[string, string]> {
  if (!snapshot) return []
  return Object.entries(snapshot)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => [key, formatSnapshotValue(value)])
}

function groupDayKey(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'unknown'
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function groupDayLabel(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(date)
  } catch {
    return date.toLocaleDateString()
  }
}

/** Small cover preview for a playlist with a clean fallback when the image is missing or fails. */
function PlaylistCover({ src, alt }: { src: string | null; alt: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const url = src?.trim()
  if (url && failedUrl !== url) {
    return (
      <img
        src={url}
        alt={alt}
        loading="lazy"
        onError={() => setFailedUrl(url)}
        className="h-12 w-12 shrink-0 rounded-md border border-line object-cover"
      />
    )
  }
  return (
    <span
      aria-hidden="true"
      className="grid h-12 w-12 shrink-0 place-items-center rounded-md border border-line bg-raised-2 text-dim"
    >
      <NoteIcon size={18} />
    </span>
  )
}

/** One saved track row with an inline cover URL / upload editor. */
function SavedTrackItem({
  userId,
  track,
  onChanged,
  onError,
}: {
  userId: string
  track: AdminTrackRow
  onChanged: () => void
  onError: (message: string) => void
}) {
  const t = useT()
  const [draft, setDraft] = useState(track.artwork ?? '')
  const [saving, setSaving] = useState(false)
  const [processing, setProcessing] = useState(false)

  const saveCover = async (artwork: string | null) => {
    setSaving(true)
    try {
      await adminUpdateTrack(userId, track, { artwork })
      onChanged()
    } catch (err) {
      console.warn('[admin] could not update track cover', err)
      onError(`${t('admin.users.coverFailed')} ${formatOverrideError(err)}`)
    } finally {
      setSaving(false)
    }
  }

  const onFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setProcessing(true)
    try {
      const blob = await compressImage(file)
      const url = await uploadArtistImage(track.track_id, blob)
      setDraft(url)
      await saveCover(url)
    } catch (err) {
      console.warn('[admin] could not upload track cover', err)
      recordMonitorEvent({
        type: 'image_upload',
        message: `user track cover: ${err instanceof Error ? err.message : String(err)}`,
        trackId: track.track_id,
        title: track.title,
        artist: track.artist,
      })
      onError(`${t('admin.users.coverFailed')} ${formatOverrideError(err)}`)
    } finally {
      setProcessing(false)
    }
  }

  return (
    <li className="hairline rounded-md bg-base/30 p-2.5">
      <div className="flex items-center gap-3">
        <Artwork
          track={{
            id: track.track_id,
            title: track.title,
            artist: track.artist,
            src: track.src,
            artwork: track.artwork ?? undefined,
            online: true,
          }}
          className="h-10 w-10 shrink-0"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm text-fg">{track.title || track.track_id}</p>
          <p className="truncate text-[11px] text-dim">{track.artist}</p>
        </div>
      </div>
      <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={t('admin.coverUrlPlaceholder')}
          aria-label={t('admin.coverUrl')}
          className={SMALL_INPUT}
        />
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={saving || processing}
            onClick={() => void saveCover(draft.trim() || null)}
            className={GHOST_BUTTON}
          >
            {saving ? t('admin.saving') : t('admin.users.coverSave')}
          </button>
          <label className={`${GHOST_BUTTON} cursor-pointer`}>
            <input type="file" accept="image/*" hidden onChange={onFile} />
            {processing ? t('admin.uploading') : t('admin.users.uploadCover')}
          </label>
        </div>
      </div>
    </li>
  )
}

/**
 * Admin-only user management: search a user by unique nickname, inspect their saved tracks and
 * playlists (including a playlist cover preview and its track list), edit their profile, add a
 * track from a URL or a device file, change a track cover, and inspect / restore their recent
 * changes (including daily grouping and per-day restore).
 * Every database call runs under the admin session and is authorised by Supabase RLS.
 */
export function UsersPanel({ publish }: { publish: boolean }) {
  const t = useT()
  const libraryTracksById = useLibrary((s) => s.tracksById)
  const describeError = useCallback(
    (err: unknown, fallback: string) =>
      isMissingSchemaError(err) ? t('admin.users.schemaMissing') : `${fallback} ${formatOverrideError(err)}`,
    [t],
  )
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<UserProfile[]>([])
  const [searching, setSearching] = useState(false)
  const [selected, setSelected] = useState<UserProfile | null>(null)
  const [tracks, setTracks] = useState<AdminTrackRow[]>([])
  const [playlists, setPlaylists] = useState<AdminPlaylistRow[]>([])
  const [activity, setActivity] = useState<ActivityRow[]>([])
  const [loadingUser, setLoadingUser] = useState(false)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  const [newTitle, setNewTitle] = useState('')
  const [newArtist, setNewArtist] = useState('')
  const [newSrc, setNewSrc] = useState('')
  const [newArtwork, setNewArtwork] = useState('')
  const [adding, setAdding] = useState(false)
  const [uploadingAudio, setUploadingAudio] = useState(false)
  const [uploadingCover, setUploadingCover] = useState(false)
  const audioInputRef = useRef<HTMLInputElement>(null)
  const coverInputRef = useRef<HTMLInputElement>(null)

  const [restoringId, setRestoringId] = useState<string | null>(null)
  const [restoringDay, setRestoringDay] = useState<string | null>(null)

  const [editingProfile, setEditingProfile] = useState(false)
  const [profileDraft, setProfileDraft] = useState({ username: '', displayName: '', bio: '', avatarUrl: '' })
  const [savingProfile, setSavingProfile] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const avatarInputRef = useRef<HTMLInputElement>(null)

  const [expandedPlaylist, setExpandedPlaylist] = useState<string | null>(null)
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all')
  const [expandedEntry, setExpandedEntry] = useState<string | null>(null)

  // Search nicknames as the admin types (short debounce).
  useEffect(() => {
    if (!publish) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      setSearching(true)
      searchProfiles(query)
        .then((list) => {
          if (cancelled) return
          setResults(list)
          setSearching(false)
        })
        .catch((err) => {
          if (cancelled) return
          setError(describeError(err, t('admin.users.searchFailed')))
          setSearching(false)
        })
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [query, publish, t, describeError])

  // Load the selected user's cloud library and change history.
  useEffect(() => {
    if (!publish || !selected) return
    let cancelled = false
    Promise.all([loadUserContent(selected.id), loadUserActivity(selected.id)])
      .then(([content, log]) => {
        if (cancelled) return
        setTracks(content.tracks)
        setPlaylists(content.playlists)
        setActivity(log)
      })
      .catch((err) => {
        if (cancelled) return
        setError(describeError(err, t('admin.users.loadFailed')))
      })
      .finally(() => {
        if (!cancelled) setLoadingUser(false)
      })
    return () => {
      cancelled = true
    }
  }, [selected, publish, revision, t, describeError])

  const reload = () => {
    setLoadingUser(true)
    setRevision((n) => n + 1)
  }

  const selectUser = (profile: UserProfile) => {
    setSelected(profile)
    setLoadingUser(true)
    setTracks([])
    setPlaylists([])
    setActivity([])
    setEditingProfile(false)
    setExpandedPlaylist(null)
    setExpandedEntry(null)
    setActivityFilter('all')
  }

  const onAddTrack = async (event: FormEvent) => {
    event.preventDefault()
    if (!selected || adding) return
    if (!newTitle.trim() || !newSrc.trim()) {
      setError(t('admin.users.addRequired'))
      return
    }
    setAdding(true)
    setError('')
    try {
      await adminAddTrack(selected.id, {
        title: newTitle,
        artist: newArtist,
        src: newSrc,
        artwork: newArtwork.trim() || null,
      })
      setNewTitle('')
      setNewArtist('')
      setNewSrc('')
      setNewArtwork('')
      reload()
    } catch (err) {
      console.warn('[admin] could not add track', err)
      setError(describeError(err, t('admin.users.addFailed')))
    } finally {
      setAdding(false)
    }
  }

  const onPickAudio = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError('')
    if (file.size > ADMIN_AUDIO_MAX_BYTES) {
      setError(t('admin.users.audioTooLarge'))
      return
    }
    setUploadingAudio(true)
    try {
      const url = await uploadTrackAudio(file)
      setNewSrc(url)
      if (!newTitle.trim()) setNewTitle(file.name.replace(/\.[^.]+$/, ''))
    } catch (err) {
      console.warn('[admin] could not upload audio file', err)
      setError(
        isStorageBucketMissingError(err)
          ? t('admin.users.audioBucketMissing')
          : `${t('admin.users.audioFailed')} ${formatOverrideError(err)}`,
      )
    } finally {
      setUploadingAudio(false)
    }
  }

  const onPickCover = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setError('')
    setUploadingCover(true)
    try {
      const blob = await compressImage(file)
      const url = await uploadArtistImage('admin-track-cover', blob)
      setNewArtwork(url)
    } catch (err) {
      console.warn('[admin] could not upload cover image', err)
      recordMonitorEvent({
        type: 'image_upload',
        message: `cover upload: ${err instanceof Error ? err.message : String(err)}`,
      })
      setError(
        isStorageBucketMissingError(err)
          ? t('admin.users.coverBucketMissing')
          : `${t('admin.users.coverUploadFailed')} ${formatOverrideError(err)}`,
      )
    } finally {
      setUploadingCover(false)
    }
  }

  const startProfileEdit = () => {
    if (!selected) return
    setProfileDraft({
      username: selected.username ?? '',
      displayName: selected.displayName ?? '',
      bio: selected.bio ?? '',
      avatarUrl: selected.avatarUrl ?? '',
    })
    setError('')
    setEditingProfile(true)
  }

  const onPickAvatar = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || !selected) return
    setError('')
    setUploadingAvatar(true)
    try {
      const blob = await compressImage(file)
      const url = await uploadArtistImage(`avatar-${selected.id}`, blob)
      setProfileDraft((draft) => ({ ...draft, avatarUrl: url }))
    } catch (err) {
      console.warn('[admin] could not upload user avatar', err)
      recordMonitorEvent({
        type: 'image_upload',
        message: `avatar upload: ${err instanceof Error ? err.message : String(err)}`,
      })
      setError(`${t('admin.users.avatarFailed')} ${formatOverrideError(err)}`)
    } finally {
      setUploadingAvatar(false)
    }
  }

  const onSaveProfile = async (event: FormEvent) => {
    event.preventDefault()
    if (!selected || savingProfile) return
    const username = profileDraft.username.trim()
    if (!USERNAME_PATTERN.test(username)) {
      setError(t('admin.users.usernameInvalid'))
      return
    }
    setSavingProfile(true)
    setError('')
    try {
      const updated = await adminUpdateProfile(selected.id, selected, profileDraft)
      setSelected(updated)
      setResults((list) => list.map((profile) => (profile.id === updated.id ? updated : profile)))
      setEditingProfile(false)
      reload()
    } catch (err) {
      console.warn('[admin] could not save user profile', err)
      const message = err instanceof Error ? err.message : ''
      if (message === 'That username is already taken.') setError(t('admin.users.usernameTaken'))
      else if (message.startsWith('Username must be')) setError(t('admin.users.usernameInvalid'))
      else setError(describeError(err, t('admin.users.profileFailed')))
    } finally {
      setSavingProfile(false)
    }
  }

  const onRestore = async (entry: ActivityRow) => {
    if (!selected || restoringId || restoringDay) return
    setRestoringId(entry.id)
    setError('')
    try {
      await restoreActivity(entry, selected.id)
      reload()
    } catch (err) {
      console.warn('[admin] could not restore change', err)
      setError(describeError(err, t('admin.users.restoreFailed')))
    } finally {
      setRestoringId(null)
    }
  }

  const onRestoreDay = async (dayKey: string, entries: ActivityRow[]) => {
    if (!selected || restoringDay || restoringId) return
    const restorable = entries.filter(
      (entry) =>
        entry.action !== 'restore' &&
        ['track', 'playlist', 'profile'].includes(entry.entity_type) &&
        Boolean(entry.new_data || entry.previous_data),
    )
    if (restorable.length === 0) return
    setRestoringDay(dayKey)
    setError('')
    try {
      await restoreDayState(restorable, selected.id)
      reload()
    } catch (err) {
      console.warn('[admin] could not restore day', err)
      setError(describeError(err, t('admin.users.restoreDayFailed')))
    } finally {
      setRestoringDay(null)
    }
  }

  const savedTracksById = useMemo(() => {
    const map: Record<string, AdminTrackRow> = {}
    for (const track of tracks) map[track.track_id] = track
    return map
  }, [tracks])

  const filteredActivity = useMemo(() => {
    if (activityFilter === 'all') return activity
    return activity.filter((entry) => actorKind(entry) === activityFilter)
  }, [activity, activityFilter])

  const activityGroups = useMemo(() => {
    const groups: Array<{ key: string; label: string; entries: ActivityRow[] }> = []
    const index = new Map<string, { key: string; label: string; entries: ActivityRow[] }>()
    // `activity` is newest first, so groups stay sorted from newest day to oldest day.
    for (const entry of filteredActivity) {
      const key = groupDayKey(entry.created_at)
      let group = index.get(key)
      if (!group) {
        group = { key, label: groupDayLabel(entry.created_at), entries: [] }
        index.set(key, group)
        groups.push(group)
      }
      group.entries.push(entry)
    }
    return groups
  }, [filteredActivity])

  const activityFilterItems: { id: ActivityFilter; label: string }[] = [
    { id: 'all', label: t('admin.users.filter.all') },
    { id: 'user', label: t('admin.users.filter.user') },
    { id: 'admin', label: t('admin.users.filter.admin') },
    { id: 'restore', label: t('admin.users.filter.restore') },
  ]

  if (!publish) {
    return (
      <div className="hairline rounded-md bg-raised/40 p-6 text-center">
        <p className="text-sm font-medium text-fg">{t('admin.users.cloudOnlyTitle')}</p>
        <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-dim">{t('admin.users.cloudOnly')}</p>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {error && (
        <div role="alert" className="hairline flex items-start justify-between gap-3 rounded-md bg-accent/10 px-3 py-2">
          <p className="min-w-0 break-words text-xs leading-relaxed text-fg">{error}</p>
          <button type="button" onClick={() => setError('')} className="shrink-0 text-xs text-dim hover:text-fg">
            {t('admin.cancel')}
          </button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)]">
        <div className="min-w-0 space-y-3">
          <div className="relative">
            <SearchIcon size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-dim" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('admin.users.searchPlaceholder')}
              aria-label={t('admin.users.searchPlaceholder')}
              className={`${INPUT} pl-10`}
            />
          </div>
          {searching && results.length === 0 ? (
            <p className="py-6 text-sm text-dim">{t('admin.users.searching')}</p>
          ) : results.length === 0 ? (
            <p className="py-6 text-sm text-dim">{t('admin.users.noResults')}</p>
          ) : (
            <ul className="max-h-[60dvh] space-y-0.5 overflow-y-auto">
              {results.map((profile) => {
                const isSelected = selected?.id === profile.id
                return (
                  <li key={profile.id}>
                    <button
                      type="button"
                      aria-current={isSelected || undefined}
                      onClick={() => selectUser(profile)}
                      className={`flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-raised-2 ${
                        isSelected ? 'bg-accent/[0.08]' : ''
                      }`}
                    >
                      <ProfileAvatar
                        name={profileLabel(profile)}
                        avatarUrl={profile.avatarUrl}
                        className="h-9 w-9 shrink-0 rounded-full text-xs"
                        iconSize={14}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-fg">{profileLabel(profile)}</span>
                      </span>
                      {profile.role === 'admin' && (
                        <span className="shrink-0 rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-medium text-accent">
                          {t('admin.users.roleAdmin')}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <aside className="hairline min-w-0 rounded-md bg-raised/40 p-4 sm:p-5">
          {!selected ? (
            <div className="flex min-h-56 flex-col items-center justify-center gap-2 px-6 text-center">
              <p className="text-sm font-medium text-fg">{t('admin.users.select')}</p>
              <p className="max-w-xs text-xs leading-relaxed text-dim">{t('admin.users.selectBody')}</p>
            </div>
          ) : (
            <div className="space-y-5">
              <div className="flex min-w-0 items-center gap-3">
                <ProfileAvatar
                  name={profileLabel(selected)}
                  avatarUrl={selected.avatarUrl}
                  className="h-14 w-14 shrink-0 rounded-full text-sm"
                  iconSize={20}
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-semibold text-fg">{profileLabel(selected)}</p>
                  <p className="truncate font-mono text-[10px] text-dim/80">{selected.id}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  {selected.role === 'admin' && (
                    <span className="shrink-0 rounded-full bg-accent/15 px-2 py-0.5 text-[10px] font-medium text-accent">
                      {t('admin.users.roleAdmin')}
                    </span>
                  )}
                  {!editingProfile && (
                    <button type="button" onClick={startProfileEdit} className={GHOST_BUTTON}>
                      <PencilIcon size={12} />
                      {t('admin.users.editProfile')}
                    </button>
                  )}
                </div>
              </div>

              {selected.bio && !editingProfile && (
                <p className="hairline rounded-md bg-base/30 px-3 py-2 text-xs leading-relaxed text-dim">
                  {selected.bio}
                </p>
              )}

              {editingProfile && (
                <section className="hairline rounded-md bg-base/30 p-3">
                  <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-dim">
                    {t('admin.users.profileEditTitle')}
                  </h3>
                  <form onSubmit={(event) => void onSaveProfile(event)} className="space-y-2.5">
                    <div className="flex items-center gap-3">
                      <ProfileAvatar
                        name={profileDraft.displayName || profileDraft.username || '?'}
                        avatarUrl={profileDraft.avatarUrl}
                        className="h-12 w-12 shrink-0 rounded-full text-sm"
                        iconSize={18}
                      />
                      <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center">
                        <input
                          value={profileDraft.avatarUrl}
                          onChange={(event) =>
                            setProfileDraft((draft) => ({ ...draft, avatarUrl: event.target.value }))
                          }
                          placeholder={t('admin.users.avatarUrl')}
                          aria-label={t('admin.users.avatarUrl')}
                          className={SMALL_INPUT}
                        />
                        <button
                          type="button"
                          disabled={uploadingAvatar}
                          onClick={() => avatarInputRef.current?.click()}
                          className={`${GHOST_BUTTON} shrink-0`}
                        >
                          <ImageIcon size={13} />
                          {uploadingAvatar ? t('admin.uploading') : t('admin.users.avatarUpload')}
                        </button>
                        <input
                          ref={avatarInputRef}
                          type="file"
                          accept="image/*"
                          hidden
                          onChange={(event) => void onPickAvatar(event)}
                        />
                      </div>
                    </div>
                    <input
                      value={profileDraft.username}
                      onChange={(event) =>
                        setProfileDraft((draft) => ({
                          ...draft,
                          username: event.target.value.replace(/\s+/g, ''),
                        }))
                      }
                      maxLength={24}
                      placeholder={t('admin.users.username')}
                      aria-label={t('admin.users.username')}
                      autoCapitalize="none"
                      spellCheck={false}
                      className={SMALL_INPUT}
                    />
                    <input
                      value={profileDraft.displayName}
                      onChange={(event) =>
                        setProfileDraft((draft) => ({ ...draft, displayName: event.target.value }))
                      }
                      maxLength={40}
                      placeholder={t('admin.users.displayName')}
                      aria-label={t('admin.users.displayName')}
                      className={SMALL_INPUT}
                    />
                    <input
                      value={profileDraft.bio}
                      onChange={(event) => setProfileDraft((draft) => ({ ...draft, bio: event.target.value }))}
                      maxLength={120}
                      placeholder={t('admin.users.bio')}
                      aria-label={t('admin.users.bio')}
                      className={SMALL_INPUT}
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={savingProfile}
                        onClick={() => setEditingProfile(false)}
                        className={GHOST_BUTTON}
                      >
                        {t('admin.cancel')}
                      </button>
                      <button type="submit" disabled={savingProfile || uploadingAvatar} className={PRIMARY_BUTTON}>
                        {savingProfile ? t('admin.saving') : t('admin.users.profileSave')}
                      </button>
                    </div>
                  </form>
                </section>
              )}

              {loadingUser && <p className="text-xs text-dim">{t('admin.users.loading')}</p>}

              <section>
                <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-dim">
                  {t('admin.users.addTrack')}
                </h3>
                <form onSubmit={(event) => void onAddTrack(event)} className="space-y-2">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      value={newTitle}
                      onChange={(event) => setNewTitle(event.target.value)}
                      placeholder={t('admin.users.trackTitle')}
                      aria-label={t('admin.users.trackTitle')}
                      className={SMALL_INPUT}
                    />
                    <input
                      value={newArtist}
                      onChange={(event) => setNewArtist(event.target.value)}
                      placeholder={t('admin.users.trackArtist')}
                      aria-label={t('admin.users.trackArtist')}
                      className={SMALL_INPUT}
                    />
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      value={newSrc}
                      onChange={(event) => setNewSrc(event.target.value)}
                      placeholder={t('admin.users.trackSrcPlaceholder')}
                      aria-label={t('admin.users.trackSrc')}
                      className={SMALL_INPUT}
                    />
                    <button
                      type="button"
                      disabled={uploadingAudio}
                      onClick={() => audioInputRef.current?.click()}
                      aria-label={t('admin.users.trackAudioUpload')}
                      title={t('admin.users.trackAudioUpload')}
                      className={ICON_BUTTON}
                    >
                      {uploadingAudio ? (
                        <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-line border-t-accent motion-reduce:animate-none" />
                      ) : (
                        <UploadIcon size={15} />
                      )}
                    </button>
                    <input
                      ref={audioInputRef}
                      type="file"
                      accept="audio/*"
                      hidden
                      onChange={(event) => void onPickAudio(event)}
                    />
                  </div>
                  {uploadingAudio && <p className="text-[11px] text-dim">{t('admin.users.audioUploading')}</p>}
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <input
                        value={newArtwork}
                        onChange={(event) => setNewArtwork(event.target.value)}
                        placeholder={t('admin.coverUrlPlaceholder')}
                        aria-label={t('admin.coverUrl')}
                        className={SMALL_INPUT}
                      />
                      <button
                        type="button"
                        disabled={uploadingCover}
                        onClick={() => coverInputRef.current?.click()}
                        aria-label={t('admin.users.trackCoverUpload')}
                        title={t('admin.users.trackCoverUpload')}
                        className={ICON_BUTTON}
                      >
                        {uploadingCover ? (
                          <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-line border-t-accent motion-reduce:animate-none" />
                        ) : (
                          <ImageIcon size={15} />
                        )}
                      </button>
                      <input
                        ref={coverInputRef}
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={(event) => void onPickCover(event)}
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={adding || uploadingAudio}
                      className={`${PRIMARY_BUTTON} shrink-0`}
                    >
                      {adding ? t('admin.users.adding') : t('admin.users.add')}
                    </button>
                  </div>
                </form>
              </section>

              <section>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">
                    {t('admin.users.savedTracks')}
                  </h3>
                  <span className="tnum font-mono text-[10px] text-dim">{tracks.length}</span>
                </div>
                {tracks.length === 0 ? (
                  <p className="rounded-md bg-base/30 px-3 py-3 text-xs text-dim">{t('admin.users.noTracks')}</p>
                ) : (
                  <ul className="max-h-[36dvh] space-y-1.5 overflow-y-auto">
                    {tracks.map((track) => (
                      <SavedTrackItem
                        key={`${track.track_id}:${track.updated_at}`}
                        userId={selected.id}
                        track={track}
                        onChanged={reload}
                        onError={setError}
                      />
                    ))}
                  </ul>
                )}
              </section>

              <section>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">
                    {t('admin.users.playlists')}
                  </h3>
                  <span className="tnum font-mono text-[10px] text-dim">{playlists.length}</span>
                </div>
                {playlists.length === 0 ? (
                  <p className="rounded-md bg-base/30 px-3 py-3 text-xs text-dim">{t('admin.users.noPlaylists')}</p>
                ) : (
                  <ul className="max-h-[44dvh] space-y-1 overflow-y-auto">
                    {playlists.map((playlist) => {
                      const open = expandedPlaylist === playlist.playlist_id
                      return (
                        <li key={playlist.playlist_id} className="hairline rounded-md bg-base/30">
                          <button
                            type="button"
                            aria-expanded={open}
                            aria-label={
                              open ? t('admin.users.playlistCollapse') : t('admin.users.playlistExpand')
                            }
                            onClick={() =>
                              setExpandedPlaylist((current) =>
                                current === playlist.playlist_id ? null : playlist.playlist_id,
                              )
                            }
                            className="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-left transition-colors hover:bg-raised-2"
                          >
                            <span className="min-w-0 truncate text-xs text-fg">{playlist.name}</span>
                            <span className="flex shrink-0 items-center gap-2">
                              <span className="tnum font-mono text-[10px] text-dim">
                                {t('admin.users.trackCount', { n: playlist.track_ids.length })}
                              </span>
                              <ChevronRightIcon
                                size={14}
                                className={`text-dim transition-transform ${open ? 'rotate-90' : ''}`}
                              />
                            </span>
                          </button>
                          {open && (
                            <div className="border-t border-line/70 px-3 py-2.5">
                              <div className="flex items-start gap-3">
                                <PlaylistCover src={playlist.artwork} alt={playlist.name} />
                                <div className="min-w-0 flex-1">
                                  <p className="break-words text-xs font-medium text-fg">{playlist.name}</p>
                                  {playlist.description ? (
                                    <p className="mt-0.5 break-words text-[11px] leading-relaxed text-dim">
                                      {playlist.description}
                                    </p>
                                  ) : null}
                                  {!playlist.artwork && (
                                    <p className="mt-0.5 text-[11px] text-dim">{t('admin.users.playlistNoCover')}</p>
                                  )}
                                  <p className="mt-0.5 truncate font-mono text-[10px] text-dim/80">
                                    {t('admin.users.playlistUpdated')}:{' '}
                                    {new Date(
                                      typeof playlist.updated_at === 'number' && playlist.updated_at < 1e12
                                        ? playlist.updated_at * 1000
                                        : playlist.updated_at,
                                    ).toLocaleString()}
                                  </p>
                                </div>
                              </div>
                              {playlist.track_ids.length === 0 ? (
                                <p className="mt-2 rounded-md bg-base/40 px-2.5 py-2 text-[11px] text-dim">
                                  {t('admin.users.playlistEmpty')}
                                </p>
                              ) : (
                                <ol className="mt-2 space-y-1">
                                  {playlist.track_ids.map((trackId, index) => {
                                    const saved = savedTracksById[trackId]
                                    const catalogue = libraryTracksById[trackId]
                                    const title = saved?.title || catalogue?.title || trackId
                                    const artist = saved?.artist || catalogue?.artist || ''
                                    const artwork = saved?.artwork || catalogue?.artwork || undefined
                                    return (
                                      <li
                                        key={`${playlist.playlist_id}:${trackId}:${index}`}
                                        className="flex items-center gap-2 rounded-md bg-base/40 px-2 py-1.5"
                                      >
                                        <span className="tnum w-4 shrink-0 text-right font-mono text-[10px] text-dim">
                                          {index + 1}
                                        </span>
                                        <Artwork
                                          track={{
                                            id: trackId,
                                            title,
                                            artist,
                                            src: saved?.src || catalogue?.src || '',
                                            artwork,
                                            online: true,
                                          }}
                                          className="h-7 w-7 shrink-0"
                                        />
                                        <span className="min-w-0 flex-1">
                                          <span className="block truncate text-[11px] text-fg">{title}</span>
                                          <span className="block truncate text-[10px] text-dim">
                                            {artist || t('admin.users.playlistUnknown')}
                                          </span>
                                        </span>
                                      </li>
                                    )
                                  })}
                                </ol>
                              )}
                            </div>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>

              <section>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">
                    {t('admin.users.recentChanges')}
                  </h3>
                  <span className="tnum font-mono text-[10px] text-dim">{filteredActivity.length}</span>
                </div>
                <div
                  role="group"
                  aria-label={t('admin.users.filter.label')}
                  className="mb-2 flex flex-wrap items-center gap-1.5"
                >
                  {activityFilterItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      aria-pressed={activityFilter === item.id}
                      onClick={() => setActivityFilter(item.id)}
                      className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        activityFilter === item.id
                          ? 'bg-accent text-on-accent'
                          : 'hairline bg-raised/40 text-dim hover:bg-raised-2 hover:text-fg'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                {activityGroups.length === 0 ? (
                                      <p className="rounded-md bg-base/30 px-3 py-3 text-xs text-dim">
                    {activity.length === 0 ? t('admin.users.noChanges') : t('admin.users.dayEmpty')}
                  </p>
                ) : (
                  <div className="max-h-[52dvh] space-y-3 overflow-y-auto pr-1">
                    {activityGroups.map((group) => {
                      const restorableDay = group.entries.filter(
                        (entry) =>
                          entry.action !== 'restore' &&
                          ['track', 'playlist', 'profile'].includes(entry.entity_type) &&
                          Boolean(entry.new_data || entry.previous_data),
                      )
                      return (
                        <div key={group.key}>
                          <div className="sticky top-0 z-[1] mb-1.5 flex items-center justify-between gap-2 rounded-md bg-raised/95 px-2 py-1 backdrop-blur">
                            <span className="text-[11px] font-semibold text-fg">{group.label}</span>
                            <span className="flex items-center gap-2">
                              <span className="tnum font-mono text-[10px] text-dim">
                                {t('admin.users.changeCount', { n: group.entries.length })}
                              </span>
                              {restorableDay.length > 0 && (
                                <button
                                  type="button"
                                  disabled={restoringDay !== null || restoringId !== null}
                                  onClick={() => void onRestoreDay(group.key, group.entries)}
                                  className={`${GHOST_BUTTON} !px-2 !py-1 !text-accent`}
                                >
                                  {restoringDay === group.key
                                    ? t('admin.users.restoringDay')
                                    : t('admin.users.restoreDay')}
                                </button>
                              )}
                            </span>
                          </div>
                          <ol className="pl-1">
                            {group.entries.map((entry) => {
                              const summary =
                                snapshotLabel(entry.new_data) || snapshotLabel(entry.previous_data) || entry.entity_id
                              const restorable = canRestoreActivity(entry)
                              const open = expandedEntry === entry.id
                              const kind = actorKind(entry)
                              const previousRows = snapshotRows(entry.previous_data)
                              const newRows = snapshotRows(entry.new_data)
                              return (
                                <li key={entry.id} className="relative border-l border-line pb-3 pl-4 last:pb-0">
                                  <span
                                    className={`absolute -left-[4px] top-1.5 h-[7px] w-[7px] rounded-full ${
                                      kind === 'restore'
                                        ? 'bg-accent'
                                        : kind === 'admin'
                                          ? 'bg-accent/60'
                                          : 'bg-dim/70'
                                    }`}
                                  />
                                  <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      <p className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-fg">
                                        {actionLabel(t, entry.action)}
                                        <span className="rounded-full bg-raised-2 px-1.5 py-0.5 text-[9px] font-medium text-dim">
                                          {actorLabel(t, entry)}
                                        </span>
                                      </p>
                                      <p className="mt-0.5 break-words text-[11px] text-dim">{summary}</p>
                                      <p className="mt-0.5 font-mono text-[10px] text-dim/80">
                                        {new Date(entry.created_at).toLocaleString()}
                                      </p>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1.5">
                                      <button
                                        type="button"
                                        aria-expanded={open}
                                        onClick={() => setExpandedEntry(open ? null : entry.id)}
                                        className={`${GHOST_BUTTON} !px-2 !py-1`}
                                      >
                                        {open ? t('admin.users.hideDetails') : t('admin.users.details')}
                                      </button>
                                      {restorable && (
                                        <button
                                          type="button"
                                          disabled={restoringId !== null || restoringDay !== null}
                                          onClick={() => void onRestore(entry)}
                                          className={`${GHOST_BUTTON} shrink-0 !text-accent`}
                                        >
                                          {restoringId === entry.id
                                            ? t('admin.users.restoring')
                                            : t('admin.users.restore')}
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                  {open && (
                                    <div className="mt-2 space-y-2">
                                      {previousRows.length === 0 && newRows.length === 0 ? (
                                        <p className="rounded-md bg-base/30 px-2.5 py-2 text-[11px] text-dim">
                                          {t('admin.users.noSnapshot')}
                                        </p>
                                      ) : (
                                        <div className="grid gap-2 sm:grid-cols-2">
                                          {previousRows.length > 0 && (
                                            <div className="rounded-md bg-base/40 px-2.5 py-2">
                                              <p className="mb-1 font-mono text-[9px] uppercase tracking-wider text-dim">
                                                {t('admin.users.before')}
                                              </p>
                                              <dl className="space-y-1">
                                                {previousRows.map(([key, value]) => (
                                                  <div key={key} className="flex gap-1.5 text-[10px]">
                                                    <dt className="shrink-0 font-mono text-dim">{key}:</dt>
                                                    <dd className="min-w-0 break-words text-fg/90">{value}</dd>
                                                  </div>
                                                ))}
                                              </dl>
                                            </div>
                                          )}
                                          {newRows.length > 0 && (
                                            <div className="rounded-md bg-base/40 px-2.5 py-2">
                                              <p className="mb-1 font-mono text-[9px] uppercase tracking-wider text-dim">
                                                {t('admin.users.after')}
                                              </p>
                                              <dl className="space-y-1">
                                                {newRows.map(([key, value]) => (
                                                  <div key={key} className="flex gap-1.5 text-[10px]">
                                                    <dt className="shrink-0 font-mono text-dim">{key}:</dt>
                                                    <dd className="min-w-0 break-words text-fg/90">{value}</dd>
                                                  </div>
                                                ))}
                                              </dl>
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </li>
                              )
                            })}
                          </ol>
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}
