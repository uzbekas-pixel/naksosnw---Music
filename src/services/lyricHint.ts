/**
 * Remembers, once per user, that the "accurate artist & title → better lyrics" tip has been shown.
 * Kept in its own module so both the local- and online-track flows can consult it without importing
 * one store from another (which would form a cycle).
 */
const STORAGE_KEY = 'monolith:lyric-hint-shown'

/** In-memory fast path, and the fallback when localStorage is unavailable (e.g. private mode). */
let shown = false

/** True the first time it is called for this user; remembers the fact so it never fires again. */
export function claimLyricHint(): boolean {
  if (shown) return false
  shown = true
  try {
    if (localStorage.getItem(STORAGE_KEY)) return false
    localStorage.setItem(STORAGE_KEY, '1')
  } catch {
    // Storage blocked: the in-memory flag still limits the tip to once per session.
  }
  return true
}
