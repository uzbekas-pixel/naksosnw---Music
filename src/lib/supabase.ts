import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Supabase is entirely optional: the app stays fully usable on a single device with no account.
 * The client is only created when both env vars are present (see `.env.example`); otherwise it
 * stays `null` and every caller falls back to the local stores (IndexedDB / localStorage).
 */
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

/** True when the project has been pointed at a Supabase backend. */
export const isCloudEnabled: boolean = Boolean(url && anonKey)

export const supabase: SupabaseClient | null = isCloudEnabled
  ? createClient(url as string, anonKey as string, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        // Completes the OAuth redirect (Google) back into the app.
        detectSessionInUrl: true,
      },
    })
  : null
