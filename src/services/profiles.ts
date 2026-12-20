import { supabase } from '@/lib/supabase'

/**
 * Public profile rows (`public.profiles`). The `username` is the unique nickname shown in the
 * Admin Panel: uniqueness is enforced in the database by a unique index on `lower(username)` and
 * checked on the client before saving so a taken name gives a clear message.
 */

export const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,24}$/

export interface UserProfile {
  id: string
  username: string | null
  displayName: string | null
  bio: string | null
  avatarUrl: string | null
  role: 'user' | 'admin' | string
  updatedAt?: string | null
}

interface ProfileRow {
  id: string
  username: string | null
  display_name: string | null
  bio: string | null
  avatar_url: string | null
  role: string | null
  updated_at?: string | null
}

export interface ProfilePatch {
  username?: string
  displayName?: string | null
  bio?: string | null
  avatarUrl?: string | null
}

function toProfile(row: ProfileRow): UserProfile {
  return {
    id: row.id,
    username: row.username ?? null,
    displayName: row.display_name ?? null,
    bio: row.bio ?? null,
    avatarUrl: row.avatar_url ?? null,
    role: row.role ?? 'user',
    updatedAt: row.updated_at ?? null,
  }
}

function requireClient() {
  if (!supabase) throw new Error('Cloud is not configured')
  return supabase
}

/** Escape LIKE wildcards so a username such as `a_b` only matches itself. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&')
}

/** True when a Supabase error is the unique-index rejection for usernames. */
export function isUsernameTakenError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { code?: unknown; message?: unknown; details?: unknown }
  const code = typeof e.code === 'string' ? e.code : ''
  const text = `${typeof e.message === 'string' ? e.message : ''} ${typeof e.details === 'string' ? e.details : ''}`
  if (code === '23505' && /username/i.test(text)) return true
  return code === '23505' && /profiles/i.test(text)
}

/** Case-insensitive check: is this nickname already used by another profile? */
export async function isUsernameTaken(username: string, exceptUserId?: string | null): Promise<boolean> {
  const client = requireClient()
  const wanted = username.trim().toLowerCase()
  const { data, error } = await client
    .from('profiles')
    .select('id, username')
    .ilike('username', escapeLike(wanted))
  if (error) throw error
  for (const row of (data ?? []) as { id: string; username: string | null }[]) {
    if (row.id === exceptUserId) continue
    if ((row.username ?? '').toLowerCase() === wanted) return true
  }
  return false
}

export async function fetchProfile(userId: string): Promise<UserProfile | null> {
  const client = requireClient()
  const { data, error } = await client.from('profiles').select('*').eq('id', userId).maybeSingle()
  if (error) throw error
  return data ? toProfile(data as ProfileRow) : null
}

/**
 * Create or update the signed-in user's profile row. A taken username rejects with the database's
 * unique-index error (see `isUsernameTakenError`).
 */
export async function saveProfile(userId: string, patch: ProfilePatch): Promise<UserProfile> {
  const client = requireClient()
  const row: Record<string, unknown> = { id: userId, updated_at: new Date().toISOString() }
  if (patch.username !== undefined) row.username = patch.username
  if (patch.displayName !== undefined) row.display_name = patch.displayName
  if (patch.bio !== undefined) row.bio = patch.bio
  if (patch.avatarUrl !== undefined) row.avatar_url = patch.avatarUrl
  const { data, error } = await client.from('profiles').upsert(row, { onConflict: 'id' }).select('*').single()
  if (error) throw error
  return toProfile(data as ProfileRow)
}

/**
 * Make sure a profile row exists for an account (run after sign-in). A missing row is created with
 * a username derived from the display name or email; a taken candidate gets a numeric suffix.
 * Errors are logged and never block sign-in.
 */
export async function ensureProfileRow(input: {
  userId: string
  fallbackName: string | null
  email: string | null
  avatarUrl?: string | null
}): Promise<UserProfile | null> {
  if (!supabase) return null
  try {
    const existing = await fetchProfile(input.userId)
    if (existing) {
      // Fill an empty avatar / display name from the sign-in metadata so other users (and the
      // Admin Panel) can show the photo. Stored values are never overwritten here.
      const patch: Record<string, unknown> = {}
      if (!existing.avatarUrl && input.avatarUrl) patch.avatar_url = input.avatarUrl
      if (!existing.displayName && input.fallbackName) patch.display_name = input.fallbackName
      if (Object.keys(patch).length > 0) {
        patch.updated_at = new Date().toISOString()
        const { data, error } = await supabase
          .from('profiles')
          .update(patch)
          .eq('id', input.userId)
          .select('*')
        if (!error && data && data[0]) return toProfile(data[0] as ProfileRow)
      }
      return existing
    }
    const raw = (input.fallbackName || input.email?.split('@')[0] || 'user')
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '')
    const base = (raw.length < 3 ? `${raw}user` : raw).slice(0, 18) || 'user'
    for (let attempt = 0; attempt < 5; attempt++) {
      const username =
        attempt === 0 ? base : `${base.slice(0, 17)}${Math.floor(100 + Math.random() * 900)}`
      const { data, error } = await supabase
        .from('profiles')
        .insert({
          id: input.userId,
          username,
          display_name: input.fallbackName ?? null,
          avatar_url: input.avatarUrl ?? null,
        })
        .select('*')
        .single()
      if (!error && data) {
        const profile = toProfile(data as ProfileRow)
        return profile
      }
      if (!isUsernameTakenError(error)) {
        console.warn('[profile] could not create profile row', error?.message ?? error)
        return null
      }
    }
  } catch (err) {
    console.warn('[profile] could not load profile row', err)
  }
  return null
}
