import type { NavigateFunction } from 'react-router-dom'

/**
 * Back-navigation helper. A detail view leaves through the real in-app history first, so the
 * browser/router history entry it came from is popped (and its own state, such as the view before
 * it, stays intact). Only when the app was opened directly on the view — no earlier in-app entry —
 * does it replace the current entry with the recorded origin or the fallback route.
 */

/** Location state an origin view attaches when it opens a detail view. */
export interface FromState {
  /** Path of the view the user was on, e.g. `/albums` or `/my-playlists/abc`. */
  from?: string
}

/** React Router tags every history entry with a numeric index in `window.history.state`. */
interface HistoryIndexState {
  idx?: number
}

function historyIndex(): number | null {
  if (typeof window === 'undefined') return null
  const state = window.history.state as HistoryIndexState | null
  return typeof state?.idx === 'number' ? state.idx : null
}

/** The path recorded by the origin view, if it advertised one. */
export function fromPath(state: unknown): string | undefined {
  const from = (state as FromState | null | undefined)?.from
  return typeof from === 'string' && from.length > 0 ? from : undefined
}

/**
 * Leave a detail view. When an earlier in-app history entry exists, step back to it with
 * `navigate(-1)` — pushing a route instead would grow the stack and make repeated back presses
 * bounce between the two views. A direct/cold-start arrival gets the recorded origin, or the
 * given fallback route, as a replacement entry.
 */
export function navigateBack(
  navigate: NavigateFunction,
  location: { state: unknown; key: string },
  fallback: string,
): void {
  const idx = historyIndex()
  // React Router's `idx` is the most reliable signal (it survives a reload); without it,
  // `location.key === 'default'` marks the first entry of the session.
  const hasInAppHistory = idx !== null ? idx > 0 : location.key !== 'default'
  if (hasInAppHistory) {
    navigate(-1)
    return
  }
  const target = fromPath(location.state) ?? fallback
  navigate(target, { replace: true })
}
