import { supabase } from '@/lib/supabase'
import { useAuth } from '@/store/auth'
import { syncAllToCloud } from './cloudSync'

/**
 * One-time migration of a visitor's pre-account data into their freshly authenticated Supabase
 * account, so existing users never lose the library they built while signed out.
 *
 * Everything a signed-out visitor can accumulate lives in `localStorage` (liked songs,
 * custom playlists and discovered/imported online tracks — including any custom cover art stored as
 * a data URL on the track). Those are exactly the portable parts of the library that
 * {@link syncAllToCloud} already pushes to `user_tracks` / `user_playlists`, so the migration is a
 * confirmed push followed by a per-user marker. Audio files imported from disk live in IndexedDB
 * and stay device-local by design (see `services/cloudSync.ts`), so they are not uploaded.
 *
 * The marker is keyed by user id (`migrated_to_user_<id>`) so signing into a different account — or
 * returning to this one later — never re-runs the migration or duplicates rows.
 */

/** The local keys that hold migratable library data. */
const LOCAL_KEYS = ['monolith:likes', 'monolith:playlists', 'monolith:online-tracks-v1'] as const

const markerKey = (uid: string) => `migrated_to_user_${uid}`

function readRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

/** True when at least one local key holds a non-empty payload. */
function hasStoredLocalData(): boolean {
  return LOCAL_KEYS.some((key) => {
    const raw = readRaw(key)
    if (!raw) return false
    // Zustand persist wraps the value in `{"state":{…}}`; a bare "{}"/"[]" means nothing to move.
    return raw !== '{}' && raw !== '[]'
  })
}

function isMigrated(uid: string): boolean {
  return readRaw(markerKey(uid)) === 'true'
}

function markMigrated(uid: string): void {
  try {
    window.localStorage.setItem(markerKey(uid), 'true')
  } catch {
    // Private mode / quota: the migration simply re-runs next time. Harmless (upserts are idempotent).
  }
}

/**
 * Attach any pre-existing local library to `uid`, once. Resolves after the push has settled so the
 * marker is only written when the data actually made it to the account.
 */
export async function migrateLocalData(uid: string): Promise<void> {
  if (!supabase) return
  if (isMigrated(uid)) return

  // Nothing was ever saved on this device: record the check and move on without a round-trip.
  if (!hasStoredLocalData()) {
    markMigrated(uid)
    return
  }

  try {
    await syncAllToCloud()
    markMigrated(uid)
  } catch (err) {
    // Leave the marker unset, so the next sign-in retries instead of silently dropping data.
    console.warn('[migrate] could not attach the local library to the account', err)
  }
}

let started = false

/**
 * Run the migration whenever a session appears (a fresh sign-in, a sign-up or a restored session),
 * exactly once per app launch. A no-op when Supabase is not configured. Call once at startup, after
 * `startCloudSync()`.
 */
export function startLocalMigration(): void {
  if (started || !supabase) return
  started = true
  useAuth.subscribe((s, prev) => {
    if (s.userId && s.userId !== prev.userId) void migrateLocalData(s.userId)
  })
  const uid = useAuth.getState().userId
  if (uid) void migrateLocalData(uid)
}
