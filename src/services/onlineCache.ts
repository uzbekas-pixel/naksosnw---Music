/**
 * A small stale-while-revalidate (SWR) cache shared by every online lookup — search queries, artist
 * track lists and home discovery feeds all read through it.
 *
 * Two tiers: a module-level `Map` (instant, lives for the tab session) in front of `sessionStorage`
 * (survives a reload or an in-app navigation within the same tab). A cached value is returned
 * immediately, so a repeated query or a revisited artist paints at 0 ms; when the entry is older
 * than the caller's TTL the value is still served, and the caller revalidates it in the background.
 *
 * Only plain JSON values are stored, and every read is defensive: a disabled / full storage or
 * corrupt JSON degrades to a cache miss instead of throwing into the render path.
 *
 * Storage is bounded: past {@link MAX_ENTRIES} entries the oldest are evicted from both tiers, so a
 * long session that touches hundreds of distinct queries can never grow `sessionStorage` — or the
 * in-memory map — without limit.
 */

import { onScopeChange, scopedKey } from '@/lib/accountScope'

/** Namespace so the entries can never collide with the app's other session keys. */
const PREFIX = 'monolith:swr:'

/** Full storage key for one cache entry, namespaced by the active account scope. */
function scopedStorageKey(key: string): string {
  return scopedKey(PREFIX + key)
}

/**
 * Hard cap on the entries kept in `sessionStorage`. A long session can touch a distinct query per
 * discovery wave, artist page and search keystroke; without a bound the store would creep toward its
 * quota. Past the cap the oldest entries are dropped first, so the recent, re-visited queries stay
 * warm instead of the whole store growing forever.
 */
const MAX_ENTRIES = 120

/**
 * Tier 1 keeps one slot per tier-2 entry plus headroom for entries promoted into memory this session
 * but not yet (or no longer) persisted, so the two tiers stay roughly aligned.
 */
const MAX_MEMORY_ENTRIES = MAX_ENTRIES + 40

interface Entry {
  value: unknown
  /** Epoch ms the value was written, used to compute the entry's age. */
  at: number
}

/** Tier 1: process memory. The hot path never touches `sessionStorage` twice for the same key. */
const memory = new Map<string, Entry>()

/** Drop the oldest entries from a map of `at`-stamped records until it holds at most `limit`. */
function trim(map: Map<string, Entry>, limit: number): void {
  if (map.size <= limit) return
  const oldest = [...map.entries()].sort((a, b) => a[1].at - b[1].at)
  for (const [key] of oldest.slice(0, map.size - limit)) map.delete(key)
}

/**
 * Bound the persisted tier the same way: evict the oldest `PREFIX`-namespaced keys until at most
 * {@link MAX_ENTRIES} remain. Wrapped defensively, so a disabled / private-mode storage is a no-op.
 */
function sweepStorage(limit = MAX_ENTRIES): void {
  try {
    const entries: { key: string; at: number }[] = []
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i)
      if (!key || !key.startsWith(PREFIX)) continue
      let at = 0
      try {
        at = (JSON.parse(sessionStorage.getItem(key) ?? '') as Entry | null)?.at ?? 0
      } catch {
        at = 0 // corrupt entry: sort it oldest so it is evicted first
      }
      entries.push({ key, at })
    }
    if (entries.length <= limit) return
    entries.sort((a, b) => a.at - b.at)
    for (const { key } of entries.slice(0, entries.length - limit)) sessionStorage.removeItem(key)
  } catch {
    /* disabled storage: tier 1 still serves this session */
  }
}

/** Tier 1 first, then tier 2 (which is promoted into tier 1 on a hit). `null` on a miss. */
function read(key: string): Entry | null {
  const fullKey = scopedStorageKey(key)
  const hit = memory.get(fullKey)
  if (hit) return hit
  try {
    const raw = sessionStorage.getItem(fullKey)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Entry | null
    if (!parsed || typeof parsed.at !== 'number') return null
    memory.set(fullKey, parsed)
    trim(memory, MAX_MEMORY_ENTRIES)
    return parsed
  } catch {
    return null
  }
}

/** A cached value and whether it has aged past `ttlMs`; `null` on a miss. */
export function peek<T>(key: string, ttlMs: number): { value: T; stale: boolean } | null {
  const entry = read(key)
  if (!entry) return null
  return { value: entry.value as T, stale: Date.now() - entry.at >= ttlMs }
}

/** Store a value in both tiers; a storage failure still leaves the in-memory copy usable. */
export function put<T>(key: string, value: T): void {
  const fullKey = scopedStorageKey(key)
  const entry: Entry = { value, at: Date.now() }
  memory.set(fullKey, entry)
  trim(memory, MAX_MEMORY_ENTRIES)
  try {
    sessionStorage.setItem(fullKey, JSON.stringify(entry))
    sweepStorage()
  } catch {
    // Quota full: evict the oldest half of the persisted tier and retry once, so a full session store
    // still accepts fresh entries instead of silently failing every write.
    try {
      sweepStorage(Math.floor(MAX_ENTRIES / 2))
      sessionStorage.setItem(fullKey, JSON.stringify(entry))
      sweepStorage()
    } catch {
      /* private mode / still full: tier 1 still serves this session */
    }
  }
}

/** Drop one entry from both tiers, so a known-bad value is not served again later. */
export function forget(key: string): void {
  const fullKey = scopedStorageKey(key)
  memory.delete(fullKey)
  try {
    sessionStorage.removeItem(fullKey)
  } catch {
    /* disabled storage: nothing persisted to clear */
  }
}

// A cache entry is namespaced by scope already; drop the in-memory copy on an account switch so the
// previous account's cached queries are not even kept in memory.
onScopeChange(() => {
  memory.clear()
})

/** Drop every cached query/portrait entry from both tiers (used after global artist changes). */
export function clearOnlineCache(): void {
  memory.clear()
  try {
    const doomed: string[] = []
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i)
      if (key && key.includes(PREFIX)) doomed.push(key)
    }
    for (const key of doomed) sessionStorage.removeItem(key)
  } catch {
    /* disabled storage: memory is already cleared */
  }
}
