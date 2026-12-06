import { create } from 'zustand'
import { isCloudEnabled, supabase } from '@/lib/supabase'

/** LocalStorage key holding the name the user chose, keyed by their account id. */
const nameKey = (userId: string) => `custom_name_${userId}`

/** LocalStorage key holding the custom avatar the user picked, keyed by their account id. */
const avatarKey = (userId: string) => `custom_avatar_${userId}`

/** Read the chosen name mirrored into localStorage (a fallback if metadata gets rewritten). */
function readLocalName(userId: string | null): string | null {
  if (!userId) return null
  try {
    return localStorage.getItem(nameKey(userId))?.trim() || null
  } catch {
    return null
  }
}

/** Mirror the chosen name into localStorage so it survives Google logins that rewrite metadata. */
function writeLocalName(userId: string, name: string) {
  try {
    if (name) localStorage.setItem(nameKey(userId), name)
    else localStorage.removeItem(nameKey(userId))
  } catch {
    // Storage can be unavailable (private mode); metadata is still the source of truth.
  }
}

/** Read the custom avatar mirrored into localStorage (a fallback if metadata gets rewritten). */
function readLocalAvatar(userId: string | null): string | null {
  if (!userId) return null
  try {
    return localStorage.getItem(avatarKey(userId)) || null
  } catch {
    return null
  }
}

/** Mirror the custom avatar into localStorage so it survives Google logins that rewrite metadata. */
function writeLocalAvatar(userId: string, avatar: string) {
  try {
    if (avatar) localStorage.setItem(avatarKey(userId), avatar)
    else localStorage.removeItem(avatarKey(userId))
  } catch {
    // Storage can be unavailable (private mode); metadata is still the source of truth.
  }
}

/** LocalStorage key recording that the user chose to continue without an account. */
const GUEST_KEY = 'guest_mode'

/** Read the persisted "continue locally" choice (storage errors / private mode → not a guest). */
function readGuest(): boolean {
  try {
    return localStorage.getItem(GUEST_KEY) === '1'
  } catch {
    return false
  }
}

/** Persist the "continue locally" choice so the gate stays dismissed across reloads. */
function writeGuest(value: boolean) {
  try {
    if (value) localStorage.setItem(GUEST_KEY, '1')
    else localStorage.removeItem(GUEST_KEY)
  } catch {
    // Storage can be unavailable (private mode); guest mode simply won't survive a reload.
  }
}

/**
 * The Google OAuth redirect returns the session in the URL hash (`#access_token=…`). Supabase's
 * `detectSessionInUrl` reads it, but the hash would otherwise linger in the address bar (and be
 * re-parsed on every reload, or leaked if the URL is shared). Once the session is in hand we strip
 * it, preserving the path and any query string. Only auth-callback hashes are touched, so ordinary
 * in-app anchors are left alone.
 */
function clearOAuthHash() {
  const { hash, pathname, search } = window.location
  if (!/(^#|&)(access_token|refresh_token|provider_token|error|error_description)=/.test(hash)) return
  window.history.replaceState(null, '', pathname + search)
}

/** Profile fields derived from the account for the profile view and the name prompt. */
interface ProfileFields {
  /** Display name: `custom_display_name` → localStorage → Google `full_name` / `name`, else null. */
  name: string | null
  /** Avatar: `custom_avatar_url` → localStorage → Google `avatar_url` / `picture`, else null. */
  avatarUrl: string | null
  /** Short status line stored in the account metadata. */
  bio: string | null
  /** True while the signed-in user has not chosen a name yet (drives the first-run prompt). */
  needsName: boolean
}

/**
 * Account state backed by `supabase.auth`. When the Supabase env vars are missing the store is
 * inert (`available` = false) and the account UI stays hidden, so the app runs local-only.
 */
interface AuthState extends ProfileFields {
  /** False when Supabase is not configured: the account UI hides itself. */
  available: boolean
  /** True once the initial session lookup has resolved (or immediately when cloud is off). */
  ready: boolean
  userId: string | null
  email: string | null
  /** True when the user chose to continue without an account, so the sign-in gate stays dismissed. */
  guest: boolean
  /** An in-flight sign-in / sign-up / OAuth / sign-out / profile update request. */
  busy: boolean
  error: string | null
  /** A transient success note (e.g. "confirm your email"), cleared on the next action. */
  message: string | null
  init: () => void
  /** Dismiss the sign-in gate and use the app locally, remembering the choice across reloads. */
  continueAsGuest: () => void
  signIn: (email: string, password: string) => Promise<void>
  signUp: (email: string, password: string) => Promise<void>
  signInWithGoogle: () => Promise<void>
  signOut: () => Promise<void>
  /** Persist edited display name / bio / avatar URL to the account metadata (Supabase `updateUser`). */
  updateProfile: (fields: { name?: string; bio?: string; avatarUrl?: string }) => Promise<void>
  clearFeedback: () => void
}

let started = false

/** Read the profile fields we surface, plus whether the first-run name prompt is still needed. */
function readProfile(userId: string | null, metadata: Record<string, unknown> | undefined): ProfileFields {
  const m = metadata ?? {}
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
  // A custom `avatar_url` (even when cleared to empty) wins over Google's `picture`, so editing
  // the avatar in-app can also reset it back to the generated initial. A custom avatar saved in a
  // previous build (or mirrored to localStorage) is honoured too, so nothing gets dropped.
  const hasCustomAvatar = 'custom_avatar_url' in m
  const rawAvatar = hasCustomAvatar
    ? m.custom_avatar_url
    : (readLocalAvatar(userId) ?? str(m.avatar_url) ?? str(m.picture))
  // A custom name always wins over Google's `full_name`, which OAuth rewrites on every login.
  const custom = str(m.custom_display_name) ?? readLocalName(userId)
  return {
    name: custom ?? str(m.full_name) ?? str(m.name) ?? null,
    avatarUrl: str(rawAvatar),
    bio: str(m.bio) ?? null,
    needsName: !!userId && !custom,
  }
}

export const useAuth = create<AuthState>((set, get) => ({
  available: isCloudEnabled,
  ready: !isCloudEnabled,
  userId: null,
  email: null,
  guest: readGuest(),
  name: null,
  avatarUrl: null,
  bio: null,
  needsName: false,
  busy: false,
  error: null,
  message: null,

  /** Subscribe to auth changes exactly once. Safe to call on every mount. */
  init: () => {
    if (started || !supabase) return
    started = true
    // A resolved session always wins over a remembered "continue locally" choice: signing in (or
    // arriving with the Google redirect) dismisses guest mode so cloud sync re-enables automatically.
    const applySession = (user: { id: string; email?: string | null; user_metadata?: Record<string, unknown> } | null) => {
      // Supabase has consumed the OAuth `#access_token=…` hash by the time this runs, so strip it
      // from the address bar. Flipping `ready` here dismisses the splash straight to the player
      // (signed in) or the gate (signed out) — never a flash of the wrong screen.
      clearOAuthHash()
      if (user) writeGuest(false)
      set({
        userId: user?.id ?? null,
        email: user?.email ?? null,
        ...readProfile(user?.id ?? null, user?.user_metadata),
        guest: user ? false : get().guest,
        ready: true,
      })
    }
    // `getSession` resolves the persisted session and awaits the URL-hash parse, so `ready` only
    // flips once the OAuth redirect is fully handled. The catch keeps a transient failure from
    // leaving the splash stuck on screen forever.
    void supabase.auth
      .getSession()
      .then(({ data }) => applySession(data.session?.user ?? null))
      .catch(() => applySession(null))
    supabase.auth.onAuthStateChange((_event, session) => applySession(session?.user ?? null))
  },

  /** Continue without an account: remember the choice so the gate never reappears on reload. */
  continueAsGuest: () => {
    writeGuest(true)
    set({ guest: true })
  },

  signIn: async (email, password) => {
    if (!supabase) return
    set({ busy: true, error: null, message: null })
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    set({ busy: false, error: error ? error.message : null })
  },

  signUp: async (email, password) => {
    if (!supabase) return
    set({ busy: true, error: null, message: null })
    const { data, error } = await supabase.auth.signUp({ email: email.trim(), password })
    if (error) {
      set({ busy: false, error: error.message })
      return
    }
    // With "Confirm email" enabled there is no session yet, so point the user at their inbox.
    set({ busy: false, message: data.session ? null : 'Check your inbox to confirm your email, then sign in.' })
  },

  signInWithGoogle: async () => {
    if (!supabase) return
    set({ busy: true, error: null, message: null })
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    })
    set({ busy: false, error: error ? error.message : null })
  },

  signOut: async () => {
    if (!supabase) return
    set({ busy: true })
    await supabase.auth.signOut()
    set({ busy: false, error: null, message: null })
  },

  updateProfile: async ({ name, bio, avatarUrl }) => {
    if (!supabase) return
    const { userId } = get()
    const trimmedName = name !== undefined ? name.trim() : undefined
    const data: Record<string, string> = {}
    // The display name is stored as `custom_display_name` so a later Google login (which rewrites
    // `full_name`) can never overwrite the name the user picked. The avatar is stored as
    // `custom_avatar_url` for the same reason: Google rewrites `avatar_url` / `picture` on login.
    if (trimmedName !== undefined) data.custom_display_name = trimmedName
    if (bio !== undefined) data.bio = bio.trim()
    if (avatarUrl !== undefined) data.custom_avatar_url = avatarUrl.trim()
    const prev = get()
    // Mirror the name and avatar locally too, so they survive even if the metadata write is later
    // rewritten by a future Google login.
    if (trimmedName !== undefined && userId) writeLocalName(userId, trimmedName)
    if (avatarUrl !== undefined && userId) writeLocalAvatar(userId, avatarUrl.trim())
    // Apply the edit optimistically so every view (header, home, profile) updates instantly and
    // never snaps back to a stale name while Supabase persists the change.
    set({
      busy: true,
      error: null,
      message: null,
      name: trimmedName !== undefined ? trimmedName || null : prev.name,
      bio: bio !== undefined ? bio.trim() || null : prev.bio,
      avatarUrl: avatarUrl !== undefined ? avatarUrl.trim() || null : prev.avatarUrl,
      needsName: trimmedName !== undefined ? !trimmedName : prev.needsName,
    })
    const { data: result, error } = await supabase.auth.updateUser({ data })
    if (error) {
      // Roll the optimistic edit back so the form reflects what is actually stored.
      set({
        busy: false,
        error: error.message,
        name: prev.name,
        bio: prev.bio,
        avatarUrl: prev.avatarUrl,
        needsName: prev.needsName,
      })
      return
    }
    // Reconcile with the authoritative metadata the server returns, but never blank a field we
    // just saved in case the response bag momentarily omits it.
    const server = readProfile(result.user?.id ?? userId, result.user?.user_metadata)
    set((s) => ({
      busy: false,
      name: trimmedName !== undefined ? s.name : server.name,
      bio: bio !== undefined ? s.bio : server.bio,
      avatarUrl: avatarUrl !== undefined ? s.avatarUrl : server.avatarUrl,
      needsName: trimmedName !== undefined ? s.needsName : server.needsName,
    }))
  },

  clearFeedback: () => set({ error: null, message: null }),
}))
