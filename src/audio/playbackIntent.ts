/**
 * The listener's playback intent, kept separate from the player store's `status`.
 *
 * An OS-level interruption (screen lock, incoming call, audio-focus loss) pauses the media element
 * and fires its `pause` event, which sets `status: 'paused'`. That is not a user pause: the intent
 * to keep playing is still set, so returning to the foreground can resume the same source. Only an
 * explicit pause / stop / queue-end clears the intent.
 */
let wanted = false

export function armPlaybackIntent(): void {
  wanted = true
}

export function clearPlaybackIntent(): void {
  wanted = false
}

export function isPlaybackWanted(): boolean {
  return wanted
}
