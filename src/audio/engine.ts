export type EngineEvent =
  | 'play' | 'playing' | 'pause' | 'ended' | 'timeupdate' | 'loadstart'
  | 'loadedmetadata' | 'durationchange' | 'progress' | 'waiting'
  | 'canplay' | 'seeked' | 'ratechange' | 'error'

export type PlayResult = 'started' | 'aborted' | 'blocked'

const ERROR_MESSAGES: Record<number, string> = {
  1: 'Playback aborted',
  2: 'Network error',
  3: 'Decoding error',
  4: 'Source not found or not supported',
}

class AudioEngine {
  readonly el: HTMLAudioElement
  private switching = false
  // Re-applied on every load, since the load algorithm resets playbackRate to defaultPlaybackRate.
  private rate = 1
  private preservePitch = true
  /**
   * The active media URL, held strongly for as long as it plays. Keeping our own reference means a
   * GC pass between `load()` and the first decoded frame can never drop the stream — a freshly
   * created `blob:` source is otherwise referenced only by the element's own attribute.
   */
  private currentSrc: string | null = null

  constructor() {
    const el = document.createElement('audio')
    el.preload = 'auto' // buffer ahead for gapless advance; the app always plays a known next track
    el.setAttribute('playsinline', '')
    el.hidden = true
    // Attached to the DOM so browsers treat it as a regular media element.
    document.body.appendChild(el)
    // After load(), stale 'pause' events may fire before 'loadstart'; see isSwitching.
    el.addEventListener('loadstart', () => { this.switching = false })
    this.el = el
  }

  /**
   * Swap the source on the SAME element (keeps iOS background-playback permission). Assigning `src`
   * already runs the load algorithm, so `load()` is only called when the URL is unchanged (a replay
   * or a retry) — the old double-load aborted the in-flight fetch and could stall the first frames.
   *
   * `cors` requests the resource in CORS mode. Cross-origin previews are only audible through the
   * Web Audio graph when they are loaded that way, so online tracks pass `true`; every same-origin
   * source stays in the default (opaque) mode.
   */
  load(src: string, cors = false) {
    this.switching = true
    if (this.currentSrc !== src) {
      this.currentSrc = src
      this.el.crossOrigin = cors ? 'anonymous' : null
      this.el.src = src
    } else {
      this.el.load()
    }
    // The element keeps our speed / pitch across track changes rather than snapping back to 1×.
    this.applyRate()
    this.applyPitch()
  }

  /** Never throws. 'blocked' = autoplay policy refused, 'aborted' = superseded or failed (error event handles it). */
  async play(): Promise<PlayResult> {
    try {
      await this.el.play()
      return 'started'
    } catch (e) {
      if (e instanceof DOMException && e.name === 'NotAllowedError') return 'blocked'
      return 'aborted'
    }
  }

  pause() { this.el.pause() }

  /**
   * Mark the element as mid-switch so a programmatic `pause()` is not read as a user pause (see
   * `isSwitching`). Used while a new source is being resolved asynchronously, before `load()` runs.
   */
  hold() { this.switching = true }

  seek(seconds: number) {
    const max = this.duration || Number.MAX_SAFE_INTEGER
    this.el.currentTime = Math.min(Math.max(seconds, 0), max)
  }

  setVolume(v: number) { this.el.volume = Math.min(1, Math.max(0, v)) } // iOS ignores this (hardware buttons only)
  setMuted(m: boolean) { this.el.muted = m }
  /** Native looping is more reliable than manual restart when the screen is locked. */
  setLoop(loop: boolean) { this.el.loop = loop }

  /** Speed only; kept on the element so it survives source swaps (see `load`). */
  setPlaybackRate(v: number) {
    // HTMLMediaElement clamps this to its own supported range anyway; keep it finite here.
    this.rate = Number.isFinite(v) ? v : 1
    this.applyRate()
  }

  /** When false the pitch shifts with the speed (vinyl/tape feel); when true the pitch is locked. */
  setPreservesPitch(preserve: boolean) {
    this.preservePitch = preserve
    this.applyPitch()
  }

  private applyRate() {
    try {
      // defaultPlaybackRate is what the load algorithm restores playbackRate to; keep both in sync.
      this.el.defaultPlaybackRate = this.rate
    } catch { /* older browsers may not expose it */ }
    this.el.playbackRate = this.rate
  }

  private applyPitch() {
    const el = this.el as HTMLAudioElement & {
      webkitPreservesPitch?: boolean
      mozPreservesPitch?: boolean
    }
    el.preservesPitch = this.preservePitch
    // Older Safari/WebKit/Firefox builds only expose a prefixed flag; best-effort mirror it.
    if ('webkitPreservesPitch' in el) el.webkitPreservesPitch = this.preservePitch
    if ('mozPreservesPitch' in el) el.mozPreservesPitch = this.preservePitch
  }

  get currentTime() { return this.el.currentTime }
  get duration() { return Number.isFinite(this.el.duration) ? this.el.duration : 0 }
  get paused() { return this.el.paused }
  get ended() { return this.el.ended }
  get isSwitching() { return this.switching }

  get bufferedEnd() {
    const b = this.el.buffered
    const t = this.el.currentTime
    for (let i = 0; i < b.length; i++) {
      if (t >= b.start(i) && t <= b.end(i)) return b.end(i)
    }
    return 0
  }

  get errorMessage(): string | null {
    const err = this.el.error
    return err ? (ERROR_MESSAGES[err.code] ?? 'Playback error') : null
  }

  /**
   * True when the element is sitting on a failed source — a network / CORS / decode error. A failed
   * load also emits 'pause', so callers must not mistake that for a user pause (see the player's
   * `pause` handler): the element is dead, not paused, and silently skipping from it would loop.
   */
  get failed(): boolean {
    return this.el.error !== null
  }

  on(event: EngineEvent, fn: () => void): () => void {
    this.el.addEventListener(event, fn)
    return () => this.el.removeEventListener(event, fn)
  }

  destroy() {
    this.el.pause()
    this.el.removeAttribute('src')
    this.el.load()
    this.currentSrc = null
    this.el.remove()
  }
}

export const engine = new AudioEngine()

// Dev only: don't leave an orphaned <audio> playing after a hot reload.
if (import.meta.hot) import.meta.hot.dispose(() => engine.destroy())