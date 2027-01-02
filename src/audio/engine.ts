export type EngineEvent =
  | 'play' | 'playing' | 'pause' | 'ended' | 'timeupdate' | 'loadstart'
  | 'loadedmetadata' | 'durationchange' | 'progress' | 'waiting' | 'stalled'
  | 'canplay' | 'seeked' | 'ratechange' | 'error'

export type PlayResult = 'started' | 'aborted' | 'blocked'

/**
 * A page served over HTTPS cannot load an `http://` media source — the browser blocks it as mixed
 * content before the element receives a single byte, so the track silently fails and is skipped.
 * Public providers (Invidious / Piped instances, a pasted audio link) still hand out plain-HTTP
 * URLs on occasion while serving the identical resource over TLS, so on a secure origin the scheme
 * is upgraded to `https://`. Relative, `blob:` and `data:` URLs — and anything on an insecure page
 * — are returned untouched.
 */
function secureSrc(src: string): string {
  if (window.location.protocol !== 'https:' || !src.startsWith('http://')) return src
  return `https://${src.slice('http://'.length)}`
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
  /** When set, a reload resumes at this many seconds once the new source has metadata. */
  private pendingSeek = 0
  /** Bumped on every load/play/pause, so a late play() promise can never restart a stopped source. */
  private playSeq = 0
  /** Bumped on every source load; lets event handlers ignore stale events from an older source. */
  private generation = 0
  /** True while the element is meant to be playing. */
  private wantPlaying = false

  constructor() {
    const el = document.createElement('audio')
    el.preload = 'auto' // buffer ahead for gapless advance; the app always plays a known next track
    // Inline playback on every mobile browser: the standard attribute for modern Safari/Chrome and
    // the legacy prefixed one older iOS still reads. Without these a locked screen pauses playback.
    el.setAttribute('playsinline', '')
    el.setAttribute('webkit-playsinline', '')
    el.hidden = true
    // Attached to the DOM so browsers treat it as a regular media element.
    document.body.appendChild(el)
    // After load(), stale 'pause' events may fire before 'loadstart'; see isSwitching.
    el.addEventListener('loadstart', () => { this.switching = false })
    // Recover from a dropped/stalled online stream by reloading near the last position instead of
    // restarting the track from 0:00. The seek is applied once the new source reports metadata.
    el.addEventListener('loadedmetadata', () => {
      if (this.pendingSeek <= 0) return
      const target = this.pendingSeek
      this.pendingSeek = 0
      try {
        const max = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : target
        el.currentTime = Math.min(Math.max(target, 0), max)
      } catch { /* metadata may still be settling; ignore */ }
    })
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
  /** Keep the one persistent media element attached to the document across route/view changes. */
  ensureAttached() {
    if (this.el.isConnected) return
    try {
      document.body.appendChild(this.el)
    } catch { /* body may not exist yet; the next call retries */ }
  }

  load(src: string, cors = false, startAt = 0) {
    this.ensureAttached()
    // Bump the playback token and stop the outgoing media before swapping the source, so a stale
    // play() promise or a lingering previous stream can never make sound under the new track.
    this.playSeq++
    this.wantPlaying = false
    this.switching = true
    this.generation++
    this.pendingSeek = Number.isFinite(startAt) && startAt > 0 ? startAt : 0
    try {
      this.el.pause()
    } catch { /* the element may have no source yet */ }
    // Upgrade an insecure plain-HTTP source before it reaches the element (see `secureSrc`).
    const next = secureSrc(src)
    if (this.currentSrc !== next) {
      this.currentSrc = next
      this.el.crossOrigin = cors ? 'anonymous' : null
      this.el.src = next
    } else {
      this.el.load()
    }
    // The element keeps our speed / pitch across track changes rather than snapping back to 1×.
    this.applyRate()
    this.applyPitch()
  }

  /** Never throws. 'blocked' = autoplay policy refused, 'aborted' = superseded or failed (error event handles it). */
  async play(): Promise<PlayResult> {
    this.ensureAttached()
    const token = ++this.playSeq
    this.wantPlaying = true
    try {
      await this.el.play()
      // Paused or switched while play() was pending: only pause when no newer play owns the element.
      if (token !== this.playSeq) {
        if (!this.wantPlaying) this.el.pause()
        return 'aborted'
      }
      return 'started'
    } catch (e) {
      if (token === this.playSeq) this.wantPlaying = false
      if (e instanceof DOMException && e.name === 'NotAllowedError') return 'blocked'
      return 'aborted'
    }
  }

  pause() {
    this.playSeq++
    this.wantPlaying = false
    this.el.pause()
  }

  /**
   * Mark the element as mid-switch so a programmatic `pause()` is not read as a user pause (see
   * `isSwitching`). Used while a new source is being resolved asynchronously, before `load()` runs.
   */
  hold() { this.switching = true }

  /**
   * Clear a held switch state. Used when the pending load is handed to another source (the hidden
   * YouTube iframe) or cancelled, so the element is never left permanently marked mid-switch.
   */
  releaseHold() { this.switching = false }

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
  /** Effective speed of the audio element (falls back to the stored rate before load). */
  get playbackRate() {
    const value = this.el.playbackRate
    return Number.isFinite(value) && value > 0 ? value : this.rate
  }
  /** Monotonic source generation: increases on every `load()` so callers can drop stale events. */
  get loadGeneration() { return this.generation }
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

  /**
   * The `MediaError` code while the element sits on a failed source, else null: 1 = aborted,
   * 2 = network, 3 = decode, 4 = source not supported. Kept as a bare code so the caller can render
   * a localised message — this low-level module ships no user-facing English string.
   */
  get errorCode(): number | null {
    return this.el.error ? this.el.error.code : null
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
    this.playSeq++
    this.wantPlaying = false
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