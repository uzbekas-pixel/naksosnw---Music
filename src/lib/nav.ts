import type { NavigateFunction } from 'react-router-dom'

/**
 * Back-navigation helper. A list records where it sent the user via React Router's location `state`,
 * so a detail view's back button can return to that exact view instead of guessing from the browser
 * history stack — which has no entry at all for a deep link or a cold start.
 */

/** Location state an origin view attaches when it opens a detail view. */
export interface FromState {
  /** Path of the view the user was on, e.g. `/albums` or `/my-playlists/abc`. */
  from?: string
}

/** The path recorded by the origin view, if it advertised one. */
export function fromPath(state: unknown): string | undefined {
  const from = (state as FromState | null | undefined)?.from
  return typeof from === 'string' && from.length > 0 ? from : undefined
}

/**
 * Leave a detail view. The origin recorded in `location.state` wins, otherwise step back one history
 * entry, and only as a last resort — a cold start or a directly-opened URL with no history — the given
 * fallback route.
 */
export function navigateBack(
  navigate: NavigateFunction,
  location: { state: unknown; key: string },
  fallback: string,
): void {
  const from = fromPath(location.state)
  if (from) navigate(from)
  else if (location.key !== 'default') navigate(-1)
  else navigate(fallback)
}
