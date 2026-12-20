import { supabase } from '@/lib/supabase'
import { logActivity, type ActivityRow, type ActivitySnapshot } from '@/services/auditLog'
import { useAuth } from '@/store/auth'
import {
  fetchProfile,
  isUsernameTaken,
  isUsernameTakenError,
  USERNAME_PATTERN,
  type UserProfile,
} from '@/services/profiles'

/**
 * Admin-only user management. Every request runs as the signed-in admin and is authorised by the
 * database RLS policies (`is_app_admin()`), which allow admins to read/write profiles, any user's
 * saved tracks and playlists, and the account activity log. A non-admin session is rejected by
 * Supabase even if these functions were called directly.
 */

export interface AdminTrackRow {
  user_id: string
  track_id: string
  title: string
  artist: string
  album_id: string | null
  src: string
  artwork: string | null
  duration: number | null
  online: boolean
  liked: boolean
  liked_at: number | null
  added_at: number | null
  updated_at: string
}

export interface AdminPlaylistRow {
  user_id: string
  playlist_id: string
  name: string
  description: string | null
  artwork: string | null
  track_ids: string[]
  created_at: number | null
  updated_at: number
}

export interface AdminProfilePatch {
  username: string
  displayName: string
  bio: string
  avatarUrl: string
}

/** Public storage bucket for audio files picked from the device in the Admin Panel. */
export const AUDIO_BUCKET = 'track-audio'
/** Largest audio file the Admin Panel accepts for upload (25 MB). */
export const ADMIN_AUDIO_MAX_BYTES = 25 * 1024 * 1024

function requireClient() {
  if (!supabase) throw new Error('Cloud is not configured')
  // Client-side role guard: admin mutations and rollbacks require role === 'admin'.
  // Supabase RLS (`is_app_admin()`) enforces the same rule on the server.
  if (useAuth.getState().role !== 'admin') throw new Error('Admin access required')
  return supabase
}

/**
 * True when Supabase reports that the admin tables are missing from the database or its schema
 * cache (PGRST205 / 42P01). The Admin Panel shows the SQL migration hint for these errors.
 */
export function isMissingSchemaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown }
  const code = typeof e.code === 'string' ? e.code : ''
  if (code === 'PGRST205' || code === '42P01') return true
  const text = [e.message, e.details, e.hint]
    .filter((part): part is string => typeof part === 'string')
    .join(' ')
    .toLowerCase()
  return (
    text.includes('could not find the table') ||
    (text.includes('does not exist') && /profiles|account_activity_log/.test(text))
  )
}

/** True when a storage upload failed because the bucket does not exist yet. */
export function isStorageBucketMissingError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { statusCode?: unknown; status?: unknown; message?: unknown; error?: unknown }
  const status = typeof e.statusCode === 'number' ? e.statusCode : typeof e.status === 'number' ? e.status : 0
  const text = [e.message, e.error].filter((part): part is string => typeof part === 'string').join(' ')
  return (status === 404 || /status code 404/i.test(text)) && /bucket/i.test(text)
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

/**
 * Find profiles whose display name (nickname) or username contains the query, case-insensitively.
 * An empty query lists profiles. The unique username index still uses `lower(username)`; this
 * search only matches rows and never changes stored values.
 */
export async function searchProfiles(query: string): Promise<UserProfile[]> {
  const client = requireClient()
  const q = query.trim()
  let request = client
    .from('profiles')
    .select('id, username, display_name, bio, avatar_url, role, updated_at')
    .order('username', { ascending: true })
    .limit(30)
  if (q) {
    // Escape LIKE wildcards and quotes so a name such as `o_brien` or `"Sam"` matches literally.
    const pattern = `%${escapeLike(q).replace(/"/g, '\\"')}%`
    request = request.or(`username.ilike."${pattern}",display_name.ilike."${pattern}"`)
  }
  const { data, error } = await request
  if (error) throw error
  const profiles = ((data ?? []) as Array<{
    id: string
    username: string | null
    display_name: string | null
    bio: string | null
    avatar_url: string | null
    role: string | null
    updated_at: string | null
  }>).map((row) => ({
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio,
    avatarUrl: row.avatar_url,
    role: row.role ?? 'user',
    updatedAt: row.updated_at,
  }))
  // Show nicknames first (A–Z), then fall back to username when no display name exists.
  profiles.sort((a, b) =>
    (a.displayName?.trim() || a.username || '').localeCompare(b.displayName?.trim() || b.username || '', undefined, {
      sensitivity: 'base',
    }),
  )
  return profiles
}

export async function loadUserContent(
  userId: string,
): Promise<{ tracks: AdminTrackRow[]; playlists: AdminPlaylistRow[] }> {
  const client = requireClient()
  const [tracksRes, playlistsRes] = await Promise.all([
    client.from('user_tracks').select('*').eq('user_id', userId).order('updated_at', { ascending: false }),
    client.from('user_playlists').select('*').eq('user_id', userId).order('updated_at', { ascending: false }),
  ])
  if (tracksRes.error) throw tracksRes.error
  if (playlistsRes.error) throw playlistsRes.error
  return {
    tracks: (tracksRes.data ?? []) as AdminTrackRow[],
    playlists: ((playlistsRes.data ?? []) as AdminPlaylistRow[]).map((row) => ({
      ...row,
      track_ids: Array.isArray(row.track_ids) ? row.track_ids : [],
    })),
  }
}

export async function loadUserActivity(userId: string): Promise<ActivityRow[]> {
  const client = requireClient()
  const { data, error } = await client
    .from('account_activity_log')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(200)
  if (error) throw error
  return ((data ?? []) as ActivityRow[]).map((row) => ({
    ...row,
    previous_data: row.previous_data && typeof row.previous_data === 'object' ? (row.previous_data as ActivitySnapshot) : null,
    new_data: row.new_data && typeof row.new_data === 'object' ? (row.new_data as ActivitySnapshot) : null,
  }))
}

function newTrackId(): string {
  const uuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  return `admin-${uuid}`
}

/** Add a saved track to another user's library and record the change. */
export async function adminAddTrack(
  userId: string,
  input: { title: string; artist: string; src: string; artwork?: string | null },
): Promise<AdminTrackRow> {
  const client = requireClient()
  const now = new Date().toISOString()
  const row: AdminTrackRow = {
    user_id: userId,
    track_id: newTrackId(),
    title: input.title.trim(),
    artist: input.artist.trim(),
    album_id: null,
    src: input.src.trim(),
    artwork: input.artwork?.trim() || null,
    duration: null,
    online: true,
    liked: false,
    liked_at: null,
    added_at: Date.now(),
    updated_at: now,
  }
  const { data, error } = await client.from('user_tracks').insert(row).select('*').single()
  if (error) throw error
  const saved = data as AdminTrackRow
  await logActivity({
    userId,
    action: 'track.add',
    entityType: 'track',
    entityId: saved.track_id,
    previousData: null,
    newData: saved,
    actorRole: 'admin',
  })
  return saved
}

/** Update a saved track's cover (and any provided fields), keeping the old row in the audit log. */
export async function adminUpdateTrack(
  userId: string,
  track: AdminTrackRow,
  patch: { artwork?: string | null; title?: string; artist?: string },
): Promise<AdminTrackRow> {
  const client = requireClient()
  const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.artwork !== undefined) update.artwork = patch.artwork
  if (patch.title !== undefined) update.title = patch.title.trim()
  if (patch.artist !== undefined) update.artist = patch.artist.trim()
  const { data, error } = await client
    .from('user_tracks')
    .update(update)
    .eq('user_id', userId)
    .eq('track_id', track.track_id)
    .select('*')
    .single()
  if (error) throw error
  const saved = data as AdminTrackRow
  await logActivity({
    userId,
    action: 'track.update',
    entityType: 'track',
    entityId: track.track_id,
    previousData: track,
    newData: saved,
    actorRole: 'admin',
  })
  return saved
}

/** Edit another user's public profile row (nickname, display name, bio, avatar) as an admin. */
export async function adminUpdateProfile(
  userId: string,
  current: UserProfile,
  patch: AdminProfilePatch,
): Promise<UserProfile> {
  const client = requireClient()
  const username = patch.username.trim()
  if (!USERNAME_PATTERN.test(username)) {
    throw new Error('Username must be 3-24 characters: letters, numbers or underscore.')
  }
  if (await isUsernameTaken(username, userId)) {
    throw new Error('That username is already taken.')
  }
  const update = {
    username,
    display_name: patch.displayName.trim() || null,
    bio: patch.bio.trim() || null,
    avatar_url: patch.avatarUrl.trim() || null,
    updated_at: new Date().toISOString(),
  }
  const { data, error } = await client.from('profiles').update(update).eq('id', userId).select('*').single()
  if (error) {
    if (isUsernameTakenError(error)) throw new Error('That username is already taken.')
    throw error
  }
  await logActivity({
    userId,
    action: 'profile.update',
    entityType: 'profile',
    entityId: userId,
    previousData: {
      username: current.username,
      display_name: current.displayName,
      bio: current.bio,
      avatar_url: current.avatarUrl,
    },
    newData: {
      username,
      display_name: update.display_name,
      bio: update.bio,
      avatar_url: update.avatar_url,
    },
    actorRole: 'admin',
  })
  const row = data as {
    id: string
    username: string | null
    display_name: string | null
    bio: string | null
    avatar_url: string | null
    role: string | null
    updated_at: string | null
  }
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    bio: row.bio,
    avatarUrl: row.avatar_url,
    role: row.role ?? 'user',
    updatedAt: row.updated_at,
  }
}

/**
 * Upload an audio file picked from the device to the public `track-audio` storage bucket and
 * return its public URL. The bucket and its admin-only policies are created by
 * `supabase/migrations/20261220000003_admin_panel_improvements.sql`.
 */
export async function uploadTrackAudio(file: File): Promise<string> {
  const client = requireClient()
  if (file.size > ADMIN_AUDIO_MAX_BYTES) throw new Error('AUDIO_TOO_LARGE')
  const ext = (file.name.split('.').pop() ?? '').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp3'
  const path = `audio/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
  const { error } = await client.storage.from(AUDIO_BUCKET).upload(path, file, {
    contentType: file.type || 'audio/mpeg',
    cacheControl: '31536000',
    upsert: false,
  })
  if (error) throw error
  return client.storage.from(AUDIO_BUCKET).getPublicUrl(path).data.publicUrl
}

/** True when this log entry carries enough data for the Restore button. */
export function canRestoreActivity(entry: ActivityRow): boolean {
  if (!entry.previous_data) return false
  if (!['track', 'playlist', 'profile'].includes(entry.entity_type)) return false
  return (
    entry.action.endsWith('.remove') ||
    entry.action.endsWith('.update') ||
    entry.action === 'restore'
  )
}

const TRACK_FIELDS = [
  'track_id',
  'title',
  'artist',
  'album_id',
  'src',
  'artwork',
  'duration',
  'online',
  'liked',
  'liked_at',
  'added_at',
] as const

const PLAYLIST_FIELDS = ['playlist_id', 'name', 'description', 'artwork', 'track_ids', 'created_at'] as const

/**
 * Write one stored snapshot back to the selected user's cloud rows and log the restore itself.
 * Tracks and playlists are upserted; a profile snapshot restores nickname / name / bio / avatar.
 */
async function applySnapshot(
  userId: string,
  entityType: string,
  entityId: string,
  snapshot: ActivitySnapshot,
): Promise<void> {
  const client = requireClient()

  if (entityType === 'track') {
    const trackId = typeof snapshot.track_id === 'string' ? snapshot.track_id : entityId
    const current = await client
      .from('user_tracks')
      .select('*')
      .eq('user_id', userId)
      .eq('track_id', trackId)
      .maybeSingle()
    const restored: Record<string, unknown> = { user_id: userId, updated_at: new Date().toISOString() }
    for (const key of TRACK_FIELDS) {
      if (key in snapshot) restored[key] = snapshot[key]
    }
    if (typeof restored.title !== 'string') restored.title = ''
    if (typeof restored.artist !== 'string') restored.artist = ''
    if (typeof restored.src !== 'string') restored.src = ''
    if (typeof restored.track_id !== 'string') restored.track_id = trackId
    const { error } = await client.from('user_tracks').upsert(restored, { onConflict: 'user_id,track_id' })
    if (error) throw error
    await logActivity({
      userId,
      action: 'restore',
      entityType: 'track',
      entityId: String(restored.track_id),
      previousData: current.data ?? null,
      newData: restored,
      actorRole: 'admin',
    })
    return
  }

  if (entityType === 'playlist') {
    const playlistId = typeof snapshot.playlist_id === 'string' ? snapshot.playlist_id : entityId
    const current = await client
      .from('user_playlists')
      .select('*')
      .eq('user_id', userId)
      .eq('playlist_id', playlistId)
      .maybeSingle()
    const restored: Record<string, unknown> = { user_id: userId, updated_at: Date.now() }
    for (const key of PLAYLIST_FIELDS) {
      if (key in snapshot) restored[key] = snapshot[key]
    }
    if (typeof restored.playlist_id !== 'string') restored.playlist_id = playlistId
    if (typeof restored.name !== 'string') restored.name = 'Untitled playlist'
    if (!Array.isArray(restored.track_ids)) restored.track_ids = []
    const { error } = await client.from('user_playlists').upsert(restored, { onConflict: 'user_id,playlist_id' })
    if (error) throw error
    await logActivity({
      userId,
      action: 'restore',
      entityType: 'playlist',
      entityId: String(restored.playlist_id),
      previousData: current.data ?? null,
      newData: restored,
      actorRole: 'admin',
    })
    return
  }

  if (entityType === 'profile') {
    const current = await fetchProfile(userId)
    const update: Record<string, unknown> = { updated_at: new Date().toISOString() }
    if (typeof snapshot.username === 'string' && snapshot.username) update.username = snapshot.username
    if ('display_name' in snapshot) update.display_name = snapshot.display_name
    if ('bio' in snapshot) update.bio = snapshot.bio
    if ('avatar_url' in snapshot) update.avatar_url = snapshot.avatar_url
    const { error } = await client.from('profiles').update(update).eq('id', userId)
    if (error) {
      if (isUsernameTakenError(error)) throw new Error('That username is already taken.')
      throw error
    }
    await logActivity({
      userId,
      action: 'restore',
      entityType: 'profile',
      entityId: userId,
      previousData: current
        ? {
            username: current.username,
            display_name: current.displayName,
            bio: current.bio,
            avatar_url: current.avatarUrl,
          }
        : null,
      newData: update,
      actorRole: 'admin',
    })
    return
  }

  throw new Error('This change cannot be restored')
}

/** Restore a deleted or overwritten item from an audit log entry's `previous_data`. */
export async function restoreActivity(entry: ActivityRow, userId: string): Promise<void> {
  const previous = entry.previous_data
  if (!previous) throw new Error('Nothing to restore')
  await applySnapshot(userId, entry.entity_type, entry.entity_id, previous)
}

/**
 * Restore the stored state of one day for the given entries. For each item changed that day, the
 * newest snapshot of that day is applied (the "after" state when stored, otherwise the "before"
 * state for a deletion). Returns how many items were restored.
 */
export async function restoreDayState(entries: ActivityRow[], userId: string): Promise<number> {
  requireClient()
  const latest = new Map<string, ActivityRow>()
  const ordered = [...entries].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
  )
  for (const entry of ordered) {
    if (entry.action === 'restore') continue
    if (!['track', 'playlist', 'profile'].includes(entry.entity_type)) continue
    latest.set(`${entry.entity_type}:${entry.entity_id}`, entry)
  }
  let count = 0
  for (const entry of latest.values()) {
    const snapshot = entry.new_data ?? entry.previous_data
    if (!snapshot) continue
    await applySnapshot(userId, entry.entity_type, entry.entity_id, snapshot)
    count += 1
  }
  return count
}
