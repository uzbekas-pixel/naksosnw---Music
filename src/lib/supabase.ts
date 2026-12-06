import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Supabase is entirely optional: the app stays fully usable on a single device with no account.
 * The client is only built when both env vars are present and valid (see `.env.example`); otherwise
 * it stays `null` and every caller falls back to the local stores (IndexedDB / localStorage).
 *
 * A missing, blank or malformed value must never crash the app with a blank screen, so creation is
 * guarded: any problem only logs a warning and degrades to local-only mode.
 */
const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim()
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim()

/** A value is usable only when it is a non-empty string that parses as an absolute http(s) URL. */
function isUsableUrl(value: string | undefined): value is string {
  if (!value) return false
  try {
    const { protocol } = new URL(value)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

function createSupabaseClient(): SupabaseClient | null {
  if (!url || !anonKey) {
    console.warn('[supabase] Cloud sync off — VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY is missing or empty. Running in local-only mode.')
    return null
  }
  if (!isUsableUrl(url)) {
    console.warn(`[supabase] Cloud sync off — VITE_SUPABASE_URL is not a valid http(s) URL ("${url}"). Running in local-only mode.`)
    return null
  }
  try {
    return createClient(url, anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        // Completes the OAuth redirect (Google) back into the app.
        detectSessionInUrl: true,
      },
    })
  } catch (err) {
    // Never let a bad configuration take the whole app down: fall back to local-only.
    console.warn('[supabase] Failed to initialise the Supabase client — running in local-only mode.', err)
    return null
  }
}

/** The shared client, or `null` when cloud sync is unavailable so callers use the local stores. */
export const supabase: SupabaseClient | null = createSupabaseClient()

/** True when the project has been pointed at a working Supabase backend. */
export const isCloudEnabled: boolean = supabase !== null
