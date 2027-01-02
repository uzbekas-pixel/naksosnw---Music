/**
 * Last-resort playback through a hidden YouTube IFrame player.
 *
 * On a datacenter host (Vercel) the direct audio stream is often 403-blocked or gone, which the
 * `<audio>` element reports as "Source not found or not supported". This wrapper loads the official
 * YouTube IFrame Player API in a 1x1 off-screen iframe and plays the `videoId` inside it, so any
 * track that exists on YouTube still produces sound without leaving the page.
 *
 * It mirrors the subset of the audio engine the player store needs — play / pause / seek / volume /
 * duration / ended — and emits plain events those can subscribe to. It is deliberately unaware of
 * the stores (no import cycle): `store/player.ts` and `audio/init.ts` wire it up.
 */

// --- Minimal typings for the IFrame API (no @types package is installed) ------------------------

interface YTPlayerLike {
  playVideo(): void
  pauseVideo(): void
  stopVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  setVolume(volume: number): void
  mute(): void
  unMute(): void
  getCurrentTime(): number
  getDuration(): number
  getPlaybackRate?(): number
  getPlayerState(): number
  loadVideoById(videoId: string, startSeconds?: number): void
  destroy(): void
}

interface YTPlayerEvent {
  data: number
}

interface YTPlayerOptions {
  host?: string
  playerVars?: Record<string, string | number>
  events?: {
    onReady?: () => void
    onStateChange?: (event: YTPlayerEvent) => void
    onError?: (event: YTPlayerEvent) => void
  }
}

interface YTNamespace {
  Player: new (element: HTMLElement, options: YTPlayerOptions) => YTPlayerLike
}

declare global {
  interface Window {
    YT?: YTNamespace
    onYouTubeIframeAPIReady?: () => void
  }
}

// --- Implementation -----------------------------------------------------------------------------

/** Events emitted to the player store / progress. Every one is optional to subscribe to. */
export type YouTubeEvent =
  | 'ready'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'ended'
  | 'timeupdate'
  | 'duration'
  | 'error'

const API_SRC = 'https://www.youtube.com/iframe_api'
/** How often the wrapper samples `getCurrentTime()` for progress; matches a typical `timeupdate`. */
const TICK_MS = 250
/** Give up on the API script if `onYouTubeIframeAPIReady` never fires (blocked / offline). */
const READY_TIMEOUT_MS = 5_000

/** Structured playback diagnostics stay off unless the user enables them. */
const traceEnabled = (): boolean => {
  try {
    return import.meta.env.VITE_PLAYBACK_TRACE === '1' || localStorage.getItem('monolith:debug-playback') === '1'
  } catch {
    return false
  }
}
const trace = (event: string, data: Record<string, unknown>): void => {
  if (!traceEnabled()) return
  console.warn(`[playback-trace] ${event}`, { at: new Date().toISOString(), ...data })
}

/** IFrame player states (see the YouTube IFrame API reference). */
const PLAYING = 1
const PAUSED = 2
const ENDED = 0
const BUFFERING = 3

let silentWavCache: string | null = null

/**
 * A one-second silent WAV as a data URL. It is looped on a hidden audio element owned by the top
 * document, which is what keeps the page's audio session — and with it our Media Session metadata,
 * lock-screen controls and background playback — alive while the actual sound comes from the
 * cross-origin YouTube embed. Mobile browsers otherwise suspend a page whose only audio is an
 * off-screen iframe and hide its "Smart bar" the moment the screen locks.
 */
function silentWavDataUrl(): string {
  if (silentWavCache) return silentWavCache
  const sampleRate = 8000
  const samples = sampleRate // one second of silence
  const bytes = new Uint8Array(44 + samples * 2)
  const view = new DataView(bytes.buffer)
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + samples * 2, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM header size
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  ascii(36, 'data')
  view.setUint32(40, samples * 2, true)
  // The sample block is already all-zero, i.e. a second of silence.
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  silentWavCache = `data:audio/wav;base64,${btoa(binary)}`
  return silentWavCache
}

class YouTubeAudio {
  private player: YTPlayerLike | null = null
  private apiPromise: Promise<YTNamespace | null> | null = null
  private readyPromise: Promise<boolean> | null = null
  private videoId: string | null = null
  /** Bumped on every play/pause/stop, so a late play() can never start a superseded video. */
  private seq = 0
  private tick = 0
  private lastDuration = 0
  private failed = false
  /** True when the last iframe error means the video itself is unplayable (not an init hiccup). */
  private errorPermanent = false
  /** Hidden silent-loop element that holds the page's audio session open while the iframe plays. */
  private keepAlive: HTMLAudioElement | null = null
  private readonly listeners = new Map<YouTubeEvent, Set<() => void>>()

  /** Subscribe to an event; returns an unsubscribe function. */
  on(event: YouTubeEvent, fn: () => void): () => void {
    let set = this.listeners.get(event)
    if (!set) {
      set = new Set()
      this.listeners.set(event, set)
    }
    set.add(fn)
    return () => {
      set.delete(fn)
    }
  }

  private emit(event: YouTubeEvent): void {
    const set = this.listeners.get(event)
    if (!set) return
    // Copy so a listener unsubscribing mid-dispatch can't skip the next one.
    for (const fn of [...set]) {
      try {
        fn()
      } catch {
        /* a listener error must never break playback */
      }
    }
  }

  /** The video currently loaded into the iframe, or null when the fallback is idle. */
  get activeVideoId(): string | null {
    return this.videoId
  }

  get hasFailed(): boolean {
    return this.failed
  }

  /** True when the last iframe error is permanent (video unavailable / embedding disabled). */
  get errorIsPermanent(): boolean {
    return this.errorPermanent
  }

  /** Load the shared IFrame API script on demand (used by the custom clip player). */
  async ensureApi(): Promise<boolean> {
    return Boolean(await this.loadApi())
  }

  get currentTime(): number {
    return this.player?.getCurrentTime() ?? 0
  }

  get duration(): number {
    return this.player?.getDuration() ?? 0
  }

  /** Current iframe playback speed; 1 when the player API is not ready or lacks the getter. */
  get playbackRate(): number {
    try {
      const rate = this.player?.getPlaybackRate?.()
      return typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : 1
    } catch {
      return 1
    }
  }

  /** True unless the iframe reports the PLAYING state. */
  get paused(): boolean {
    return this.player?.getPlayerState() !== PLAYING
  }

  get ended(): boolean {
    return this.player?.getPlayerState() === ENDED
  }

  /**
   * Load `videoId` into the hidden player and (optionally) start it. Resolves once the player has
   * been asked to play — not necessarily once sound is audible (the browser may still be buffering).
   */
  async play(videoId: string, autoplay = true, startAt = 0): Promise<void> {
    const token = ++this.seq
    this.failed = false
    this.errorPermanent = false
    if (!(await this.ensurePlayer())) {
      if (token !== this.seq) return
      // An API / widget init timeout (common on localhost) is transient: the next play() retries.
      trace('iframe:init-failed', { videoId, reason: 'iframe API or player did not initialize in time' })
      this.failed = true
      this.errorPermanent = false
      this.emit('error')
      return
    }
    // Superseded by a newer play, pause or stop while the API was loading.
    if (token !== this.seq) return
    this.videoId = videoId
    try {
      const resumeAt = Number.isFinite(startAt) && startAt > 0 ? startAt : undefined
      this.player?.loadVideoById(videoId, resumeAt)
      if (autoplay) {
        this.player?.playVideo()
        // Request the silent keep-alive element while the user gesture is still warm, so mobile
        // browsers keep the page's audio session alive when the screen turns off.
        this.startKeepAlive()
      } else {
        this.player?.pauseVideo()
        this.stopKeepAlive()
      }
    } catch {
      if (token !== this.seq) return
      trace('iframe:play-failed', { videoId, reason: 'loadVideoById / playVideo threw' })
      this.failed = true
      this.errorPermanent = false
      this.emit('error')
    }
  }

  resume(): void {
    try {
      this.startKeepAlive()
      this.player?.playVideo()
    } catch {
      /* the player may have been torn down */
    }
  }

  /** Re-arm the silent loop after a background/lock-screen transition while the iframe is playing. */
  refreshKeepAlive(): void {
    if (this.videoId && !this.paused) this.startKeepAlive()
  }

  pause(): void {
    this.seq++
    this.stopKeepAlive()
    try {
      this.player?.pauseVideo()
    } catch {
      /* the player may have been torn down */
    }
  }

  seek(seconds: number): void {
    if (!this.player) return
    const max = this.duration > 0 ? this.duration : Number.MAX_SAFE_INTEGER
    this.player.seekTo(Math.min(Math.max(0, seconds), max), true)
    this.emit('timeupdate')
  }

  /** `volume` is 0..1 (the audio engine's scale); the API wants 0..100. */
  setVolume(volume: number): void {
    this.player?.setVolume(Math.round(Math.min(1, Math.max(0, volume)) * 100))
  }

  setMuted(muted: boolean): void {
    if (!this.player) return
    if (muted) this.player.mute()
    else this.player.unMute()
  }

  /** Detach the current video and stop the progress ticker (used when switching to a stream). */
  stop(): void {
    this.seq++
    this.videoId = null
    this.stopTick()
    this.stopKeepAlive()
    try {
      this.player?.stopVideo()
    } catch {
      /* the player may have been torn down */
    }
  }

  /**
   * Start the silent loop that keeps the page's audio session alive while the iframe is the source.
   * The element is separate from the audio engine and never routed through the Web Audio graph, so
   * it cannot colour or interfere with actual playback.
   */
  private startKeepAlive(): void {
    if (!this.keepAlive) {
      try {
        const el = document.createElement('audio')
        el.loop = true
        el.preload = 'auto'
        el.setAttribute('playsinline', '')
        el.setAttribute('webkit-playsinline', '')
        el.setAttribute('aria-hidden', 'true')
        el.hidden = true
        el.src = silentWavDataUrl()
        document.body.appendChild(el)
        this.keepAlive = el
      } catch {
        return
      }
    }
    void this.keepAlive.play().catch(() => undefined)
  }

  private stopKeepAlive(): void {
    this.keepAlive?.pause()
  }

  /** Create the hidden player once, on first use. Resolves false when the API cannot be loaded. */
  private ensurePlayer(): Promise<boolean> {
    if (this.readyPromise) return this.readyPromise
    this.readyPromise = (async () => {
      const yt = await this.loadApi()
      if (!yt) {
        // Transient script failure: allow a later play() to retry instead of staying dead for the
        // whole session.
        this.readyPromise = null
        return false
      }
      return await new Promise<boolean>((resolve) => {
        const host = document.createElement('div')
        // 1x1 pixels, fully transparent, off-screen: rendered (so playback is allowed) but invisible.
        host.style.cssText =
          'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;border:0;'
        document.body.appendChild(host)
        let settled = false
        let player: YTPlayerLike | null = null
        const teardown = () => {
          window.clearTimeout(timer)
          try {
            player?.destroy()
          } catch { /* the widget may never have finished creating */ }
          try {
            host.remove()
          } catch { /* already detached */ }
          if (this.player === player) this.player = null
          player = null
          this.readyPromise = null
        }
        const done = (value: boolean) => {
          if (settled) return
          settled = true
          window.clearTimeout(timer)
          if (!value) teardown()
          resolve(value)
        }
        const timer = window.setTimeout(() => {
          // A slow / blocked IFrame API (or a widget that never answers postMessage on localhost)
          // must not permanently disable the fallback: tear down so the next play() can retry.
          trace('iframe:ready-timeout', { videoId: this.videoId, timeoutMs: READY_TIMEOUT_MS })
          done(false)
        }, READY_TIMEOUT_MS)
        try {
          const instance = new yt.Player(host, {
            // Do not set `host`: the IFrame API then uses its own matching embed host. Setting it
            // made www-widgetapi.js postMessage to the parent page with the wrong target origin.
            playerVars: {
              controls: 0,
              disablekb: 1,
              fs: 0,
              modestbranding: 1,
              rel: 0,
              playsinline: 1,
              iv_load_policy: 3,
              enablejsapi: 1,
              origin: window.location.origin,
            },
            events: {
              onReady: () => {
                if (settled || this.player !== instance) return
                this.emit('ready')
                done(true)
              },
              onStateChange: (event) => {
                // Ignore late messages from a torn-down or replaced widget.
                if (this.player !== instance) return
                this.onStateChange(event.data)
              },
              onError: (event) => {
                // Emit a single terminal error per play attempt so the player cannot loop on a dead
                // embed; the next explicit play() resets the guard. Never leave the widget pending.
                if (this.player !== instance) return
                if (!settled) done(false)
                if (this.failed) return
                const code = typeof event?.data === 'number' ? event.data : 0
                // 100 = video not found, 101 / 150 = embedding disabled: the video is genuinely
                // unplayable. 2 / 5 are player errors that a later retry can recover from.
                this.errorPermanent = code === 100 || code === 101 || code === 150
                trace('iframe:widget-error', {
                  videoId: this.videoId,
                  code,
                  permanent: this.errorPermanent,
                })
                this.failed = true
                this.videoId = null
                this.stopTick()
                this.stopKeepAlive()
                this.emit('error')
              },
            },
          })
          player = instance
          // A newer play()/stop() during construction must not keep a stale widget attached.
          if (settled) {
            try {
              instance.destroy()
            } catch { /* already gone */ }
          } else {
            this.player = instance
          }
        } catch {
          // A constructor that throws (blocked script / bad embed on localhost) resolves false
          // instead of leaving the fallback promise hanging forever.
          trace('iframe:constructor-threw', { videoId: this.videoId })
          done(false)
        }
      })
    })()
    return this.readyPromise
  }

  private onStateChange(state: number): void {
    // Events from a stopped / detached player (stopVideo fires PAUSED / ENDED) must never reach the
    // store: they would flip the new track's status or advance the queue.
    if (!this.videoId) return
    switch (state) {
      case PLAYING:
        // Keep the page's audio session (and the lock-screen controls) alive while the embed plays.
        this.startKeepAlive()
        this.startTick()
        this.emit('playing')
        break
      case PAUSED:
        this.stopKeepAlive()
        this.stopTick()
        this.emit('paused')
        break
      case BUFFERING:
        this.emit('buffering')
        break
      case ENDED:
        this.stopKeepAlive()
        this.stopTick()
        this.emit('ended')
        break
      default:
        // UNSTARTED (-1) / CUED (5): nothing actionable for the store.
        break
    }
  }

  private startTick(): void {
    if (this.tick) return
    this.tick = window.setInterval(() => {
      this.emit('timeupdate')
      const duration = this.duration
      if (duration > 0 && Math.abs(duration - this.lastDuration) > 0.5) {
        this.lastDuration = duration
        this.emit('duration')
      }
    }, TICK_MS)
  }

  private stopTick(): void {
    if (!this.tick) return
    window.clearInterval(this.tick)
    this.tick = 0
  }

  /** Injects the IFrame API script once and resolves with the `YT` namespace (null when it fails). */
  private loadApi(): Promise<YTNamespace | null> {
    if (this.apiPromise) return this.apiPromise
    this.apiPromise = new Promise<YTNamespace | null>((resolve) => {
      if (window.YT?.Player) {
        resolve(window.YT)
        return
      }
      let settled = false
      let poll = 0
      const finish = (value: YTNamespace | null) => {
        if (settled) return
        settled = true
        window.clearTimeout(timer)
        if (poll) window.clearInterval(poll)
        if (!value) this.apiPromise = null
        resolve(value)
      }
      const ready = (): boolean => {
        const yt = window.YT
        if (!yt?.Player) return false
        finish(yt)
        return true
      }
      // The API script can load but never fire its callback (blocked widget script / slow CDN):
      // time out and clear the cached promise so a later play() can retry. Keep the total wait
      // (API + player ready) below the player's startup watchdog.
      const timer = window.setTimeout(() => {
        trace('iframe:api-timeout', { timeoutMs: READY_TIMEOUT_MS })
        finish(null)
      }, READY_TIMEOUT_MS)
      // The API calls this global once it has finished loading; chain any existing handler.
      const previous = window.onYouTubeIframeAPIReady
      window.onYouTubeIframeAPIReady = () => {
        previous?.()
        ready()
      }
      if (!document.querySelector(`script[src="${API_SRC}"]`)) {
        const script = document.createElement('script')
        script.src = API_SRC
        script.async = true
        script.onerror = () => {
          // Let a later play() load the script again instead of caching a permanent miss.
          trace('iframe:api-script-error', { src: API_SRC })
          script.remove()
          finish(null)
        }
        document.head.appendChild(script)
      }
      // The script may already be present (hot reload / earlier attempt) or `YT` may appear before
      // our callback: poll briefly so the fallback never hangs waiting on a callback that already
      // fired, especially on localhost where the widget script loads from a different origin.
      poll = window.setInterval(() => {
        if (ready()) window.clearInterval(poll)
      }, 150)
    })
    return this.apiPromise
  }
}

export const youtubeAudio = new YouTubeAudio()

// Dev only: drop the iframe so a hot reload doesn't stack hidden players.
if (import.meta.hot) import.meta.hot.dispose(() => youtubeAudio.stop())
