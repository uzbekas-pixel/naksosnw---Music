import { createJSONStorage, type StateStorage } from 'zustand/middleware'

/**
 * Per-account storage scope. Signed-out (guest) data lives under the `guest` scope; each signed-in
 * account lives under its own Supabase user id. Every user-data store keys its storage through
 * this module, so Account A, Account B and guest data on the same device never share or overwrite
 * each other.
 */
const GUEST = 'guest'

/** The active scope: `guest` when signed out, otherwise the active `user.id`. */
let scope = GUEST
/**
 * True while the scope listeners reset and rehydrate the stores. Writes are suppressed during that
 * window so a store's in-memory reset cannot overwrite the new account's saved data before it is
 * read back.
 */
let reloadingScope = false
const listeners = new Set<(next: string, prev: string) => void>()

export function currentScope(): string {
  return scope
}

export function isGuestScope(): boolean {
  return scope === GUEST
}

/** `<base>:<scope>` — the storage key for the active account (or guest when signed out). */
export function scopedKey(base: string, target: string = scope): string {
  return `${base}:${target}`
}

/** Keys that hold per-account data and may exist in the pre-scope (unscoped) format. */
const LOCAL_BASES = [
  'monolith:likes',
  'monolith:playlists',
  'monolith:online-tracks-v1',
  'monolith:player',
  'monolith:recent-searches',
  'monolith:settings',
  'monolith:shortcuts',
  'monolith:stats',
  'monolith:history',
] as const
const SESSION_BASES = ['monolith:history'] as const

/** Marks a guest key that was copied from an older unscoped key. */
const legacyFlag = (base: string) => `monolith-scope:legacy:${base}`
/** Remembers which account claimed the pre-scope data, so later accounts stay isolated. */
const LEGACY_CLAIM = 'monolith-scope:legacy-claimed'

/**
 * Copy an older unscoped key to its scoped guest key once. The old key is kept as a read-only
 * backup so an existing account can recover it on sign-in; new writes only touch the guest key.
 */
function migrateLegacyGuest(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>, base: string): void {
  try {
    const legacy = storage.getItem(base)
    if (legacy === null) return
    const target = scopedKey(base, GUEST)
    if (storage.getItem(target) === null) storage.setItem(target, legacy)
    storage.setItem(legacyFlag(base), '1')
  } catch {
    // Storage unavailable / private mode: there is nothing to migrate.
  }
}

/**
 * Give pre-scope data to the first signed-in account that loads after the scope change, so existing
 * users keep their saved tracks, playlists, history and preferences. The claim marker keeps any
 * other account on the same device isolated. Existing keys in the target scope are never replaced.
 */
function recoverLegacyForStorage(uid: string, storage: Storage, bases: readonly string[]): void {
  try {
    const claimedBy = storage.getItem(LEGACY_CLAIM)
    if (claimedBy !== null && claimedBy !== uid) return
    let recovered = false
    for (const base of bases) {
      const target = scopedKey(base, uid)
      if (storage.getItem(target) !== null) continue
      let legacy = storage.getItem(base)
      if (legacy === null && storage.getItem(legacyFlag(base)) !== null) {
        legacy = storage.getItem(scopedKey(base, GUEST))
      }
      if (legacy === null) continue
      storage.setItem(target, legacy)
      recovered = true
    }
    if (recovered && claimedBy === null) storage.setItem(LEGACY_CLAIM, uid)
  } catch {
    // Storage unavailable: nothing can be recovered.
  }
}

/** Raw string read of the scoped key; `null` when missing or storage is blocked. */
export function readScopedRaw(base: string, getStorage: () => Storage = () => localStorage): string | null {
  try {
    const storage = getStorage()
    if (scope === GUEST) migrateLegacyGuest(storage, base)
    return storage.getItem(scopedKey(base))
  } catch {
    return null
  }
}

/** Raw string write of the scoped key. Returns false when storage is full / blocked. */
export function writeScopedRaw(base: string, value: string, getStorage: () => Storage = () => localStorage): boolean {
  if (reloadingScope) return false
  try {
    getStorage().setItem(scopedKey(base), value)
    return true
  } catch {
    return false
  }
}

export function removeScopedRaw(base: string, getStorage: () => Storage = () => localStorage): void {
  try {
    getStorage().removeItem(scopedKey(base))
  } catch {
    // Storage unavailable: nothing to remove.
  }
}

const scopedStateStorage = (getStorage: () => Storage): StateStorage => ({
  getItem: (name) => readScopedRaw(name, getStorage),
  setItem: (name, value) => {
    writeScopedRaw(name, value, getStorage)
  },
  removeItem: (name) => {
    removeScopedRaw(name, getStorage)
  },
})

/** A zustand `persist` storage backed by `localStorage` / `sessionStorage` and the active scope. */
export function createScopedStorage<S = unknown>(getStorage: () => Storage = () => localStorage) {
  return createJSONStorage<S>(() => scopedStateStorage(getStorage))
}

/** Switch the active account scope and notify every registered store to reload its data. */
export function setAccountScope(userId: string | null): void {
  const next = userId || GUEST
  if (next === scope) return
  const prev = scope
  scope = next
  if (next !== GUEST && typeof window !== 'undefined') {
    // Recover pre-scope data into this account's own keys before any store rehydrates.
    try {
      recoverLegacyForStorage(next, window.localStorage, LOCAL_BASES)
    } catch {
      // Storage blocked: skip recovery.
    }
    try {
      recoverLegacyForStorage(next, window.sessionStorage, SESSION_BASES)
    } catch {
      // Storage blocked: skip recovery.
    }
  }
  reloadingScope = true
  try {
    for (const listener of [...listeners]) {
      try {
        listener(next, prev)
      } catch (err) {
        console.warn('[scope] reload listener failed', err)
      }
    }
  } finally {
    reloadingScope = false
  }
}

/** Register a callback that runs whenever the active account changes. */
export function onScopeChange(fn: (next: string, prev: string) => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
