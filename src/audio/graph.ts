import { engine } from '@/audio/engine'
import { useLibrary } from '@/store/library'

/** Center frequencies (Hz) of the five EQ bands, low to high. */
export const EQ_FREQUENCIES = [60, 230, 910, 3600, 14000] as const
export const EQ_MIN_DB = -12
export const EQ_MAX_DB = 12

/** Set to false to never attach an analyser (the visualizer then falls back to CSS bars). */
const ENABLE_ANALYSER = true

/** Length of the synthesized reverb tail, in seconds. */
const REVERB_SECONDS = 2.2

let ctx: AudioContext | null = null
let bands: BiquadFilterNode[] = []
let mainGain: GainNode | null = null
let crossGain: GainNode | null = null
let fadeGain: GainNode | null = null
let analyser: AnalyserNode | null = null
let reverbDry: GainNode | null = null
let reverbWet: GainNode | null = null
// Canonical post-EQ chain: Soft Mono Downmix -> Stereo Balance -> Trim/Outro Fade Gain.
let monoSum: GainNode | null = null
let monoBypass: GainNode | null = null
let balanceNode: StereoPannerNode | null = null
let trimGain: GainNode | null = null
let pendingMono = false
let pendingBalance = 0
let pendingTrim = 1
let setup: Promise<boolean> | null = null
/**
 * True once `createMediaElementSource` has taken ownership of the element. That call may only ever
 * happen once per element, so from that point on the graph can never be rebuilt or retried.
 */
let graphLocked = false
let pendingGains: number[] = EQ_FREQUENCIES.map(() => 0)
/** Persisted between graph rebuilds: the wet amount, 0 (dry) .. 1 (fully wet). */
let pendingReverb = 0

/** Reused FFT scratch buffer; sized to the analyser's bin count the moment it is attached. */
let spectrum = new Uint8Array(0)
/** Scratch buffer for the optional silence detector (RMS energy). */
let timeDomain = new Float32Array(0)
let fadePrevVolume: number | null = null

/**
 * Synthesize a short, warm stereo impulse response: decaying noise that is gently low-passed so
 * the tail reads as reverb rather than as hiss. Generating it avoids shipping an audio asset.
 * Shared by the live graph and the offline export so both sound identical.
 */
export function createReverbImpulse(context: BaseAudioContext, seconds = REVERB_SECONDS): AudioBuffer {
  const rate = context.sampleRate
  const length = Math.max(1, Math.floor(rate * seconds))
  const buffer = context.createBuffer(2, length, rate)
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel)
    let smoothed = 0
    for (let i = 0; i < length; i++) {
      const decay = (1 - i / length) ** 2.6
      smoothed = smoothed * 0.72 + (Math.random() * 2 - 1) * 0.28
      data[i] = smoothed * decay
    }
  }
  return buffer
}

/** Listeners for AudioContext state transitions; see `onContextStateChange`. */
const stateListeners = new Set<(state: string) => void>()

function isIOSLike(): boolean {
  const ua = navigator.userAgent
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

function isDesktopClass(): boolean {
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches && !isIOSLike()
}

/** Phones / touch-first devices, where Web Audio can be suspended when the screen locks. */
function isMobileLike(): boolean {
  if (isIOSLike()) return true
  try {
    return window.matchMedia('(pointer: coarse)').matches
  } catch {
    return false
  }
}

/** Tracks whether the engine should currently be producing sound (used to re-arm the graph). */
let wantPlaying = false

const clampDb = (db: number) => Math.min(EQ_MAX_DB, Math.max(EQ_MIN_DB, db))

/**
 * Cross-origin audio is silenced when routed through Web Audio *unless* the element fetched it in
 * CORS mode. Discovered preview tracks are marked `online` (their CDN answers with
 * `Access-Control-Allow-Origin: *`) and are loaded with `crossOrigin="anonymous"` (see
 * `engine.load`), so they may pass through the graph too — everything else must be same-origin.
 */
export function audioGraphAllowed(): boolean {
  // On phones/tablets the OS can suspend an AudioContext when the screen goes off. Keeping the
  // media element on the direct output path is the reliable way to keep local and online streams
  // playing through lock-screen / background playback; desktop still gets EQ, reverb and analyser.
  if (isMobileLike()) return false
  return useLibrary.getState().tracks.every((track) => {
    if (track.online) return true
    try {
      return new URL(track.src, location.href).origin === location.origin
    } catch {
      return false
    }
  })
}

/**
 * Build the single shared Web Audio graph: element → EQ bands → fade gain → (analyser) → output.
 * `createMediaElementSource` may only be called once per element, so the equalizer, the sleep-timer
 * fade and the visualizer all reuse this one graph instead of each wiring their own.
 */
export function ensureGraph(allowed: boolean): Promise<boolean> {
  if (setup) return setup
  if (!allowed || typeof AudioContext === 'undefined') return Promise.resolve(false)

  // Tracked outside the try so a half-built context can be closed if setup fails early.
  let opened: AudioContext | null = null

  setup = (async () => {
    try {
      // 'playback' trades interactive latency for larger internal buffers: the EQ, reverb and
      // analyser all run on the audio thread, and this is what keeps that chain from underrunning.
      const context = new AudioContext({ latencyHint: 'playback' })
      opened = context
      if (context.state !== 'running') await context.resume().catch(() => undefined)
      if (context.state !== 'running') {
        // Connecting a suspended context would silence the audio. Back off and retry on a gesture.
        void context.close()
        setup = null
        return false
      }

      // Build every node BEFORE taking ownership of the element: `createMediaElementSource` may
      // only be called once per element, so it must be the last fallible step. Creating nodes first
      // means a failure here is cleanly retryable and never leaves the element routed to a dead graph.
      const main = context.createGain()
      main.gain.value = 1

      const createdBands = EQ_FREQUENCIES.map((freq, i) => {
        const band = context.createBiquadFilter()
        band.type = 'peaking'
        band.frequency.value = freq
        band.Q.value = 1
        band.gain.value = pendingGains[i]
        return band
      })
      const gain = context.createGain()
      gain.gain.value = 1

      // Soft mono downmix: split L/R, sum through a 0.5 gain so single-earbud listening keeps
      // both sides without clipping. A parallel bypass gain keeps true stereo when mono is off.
      const splitter = context.createChannelSplitter(2)
      const monoSumNode = context.createGain()
      monoSumNode.gain.value = pendingMono ? 0.5 : 0
      const monoBypassNode = context.createGain()
      monoBypassNode.gain.value = pendingMono ? 0 : 1
      const pannerNode = typeof context.createStereoPanner === 'function' ? context.createStereoPanner() : null
      if (pannerNode) pannerNode.pan.value = pendingBalance
      // Trim / outro fade gain sits right before the output.
      const trimNode = context.createGain()
      trimNode.gain.value = pendingTrim

      // Reverb: split the EQ output into a dry path and a convolver-driven wet path that recombine
      // at the fade gain, so the visualizer and sleep-timer fade keep seeing one summed signal.
      const dry = context.createGain()
      dry.gain.value = 1 - pendingReverb
      const convolver = context.createConvolver()
      convolver.buffer = createReverbImpulse(context)
      const wet = context.createGain()
      wet.gain.value = pendingReverb

      let analyserNode: AnalyserNode | null = null
      if (ENABLE_ANALYSER && isDesktopClass()) {
        analyserNode = context.createAnalyser()
        analyserNode.fftSize = 64
        analyserNode.smoothingTimeConstant = 0.82
      }

      // Past this line the element belongs to this context for the rest of the page's life.
      const source = context.createMediaElementSource(engine.el)
      graphLocked = true

      source.connect(main)
      let node: AudioNode = main
      for (const band of createdBands) {
        node.connect(band)
        node = band
      }
      // Canonical order: EQ bands -> Soft Mono Downmix -> Stereo Balance -> Reverb/fade -> trim.
      const balanceOut: AudioNode = pannerNode ?? monoBypassNode
      if (pannerNode) {
        node.connect(splitter)
        splitter.connect(monoSumNode, 0)
        splitter.connect(monoSumNode, 1)
        monoSumNode.connect(pannerNode)
        node.connect(monoBypassNode)
        monoBypassNode.connect(pannerNode)
      }
      balanceOut.connect(dry)
      dry.connect(gain)
      balanceOut.connect(convolver)
      convolver.connect(wet)
      wet.connect(gain)

      gain.connect(trimNode)
      let tail: AudioNode = trimNode
      if (analyserNode) {
        trimNode.connect(analyserNode)
        tail = analyserNode
      }
      tail.connect(context.destination)

      bands = createdBands
      ctx = context
      mainGain = main
      fadeGain = gain
      reverbDry = dry
      reverbWet = wet
      monoSum = monoSumNode
      monoBypass = monoBypassNode
      balanceNode = pannerNode
      trimGain = trimNode
      analyser = analyserNode
      // Allocate once, to the exact bin count, so the visualizer loop never reallocates or reads
      // past the end of its scratch buffer.
      spectrum = new Uint8Array(analyserNode ? analyserNode.frequencyBinCount : 0)
      timeDomain = new Float32Array(analyserNode ? analyserNode.fftSize : 0)

      context.onstatechange = () => {
        for (const listener of stateListeners) listener(context.state)
        // A background/lock-screen interruption can suspend the context. If playback is still
        // meant to be running, ask the browser to resume it instead of letting the song fall silent.
        if (context.state !== 'running' && wantPlaying && !engine.paused && !engine.ended) {
          void context.resume().catch(() => undefined)
        }
      }

      const wake = () => {
        if (context.state !== 'running') void context.resume().catch(() => undefined)
      }
      engine.on('play', () => {
        wantPlaying = true
        wake()
      })
      engine.on('playing', wake)
      engine.on('pause', () => { wantPlaying = false })
      engine.on('ended', () => { wantPlaying = false })
      engine.on('error', () => { wantPlaying = false })
      document.addEventListener('visibilitychange', wake)
      return true
    } catch {
      // Before the source is created, tear the half-built context down and allow a later retry.
      // Afterwards the graph is permanently locked to this element, so just report failure once.
      if (!graphLocked) {
        if (opened) void opened.close().catch(() => undefined)
        setup = null
      }
      return false
    }
  })()

  return setup
}

/** Build the graph if the whole library can safely be routed through Web Audio. */
export function activateAudioGraph(): Promise<boolean> {
  return ensureGraph(audioGraphAllowed())
}

/** Whether FFT data is available (true only when the graph was built on a desktop-class device). */
export function hasAnalyser(): boolean {
  return analyser !== null
}

/**
 * Observe AudioContext state transitions. Mobile browsers interrupt the context (iOS names the
 * state "interrupted") when the output device disappears or another app takes the audio session,
 * which is a signal the UI can act on. Returns an unsubscribe function.
 */
export function onContextStateChange(listener: (state: string) => void): () => void {
  stateListeners.add(listener)
  return () => {
    stateListeners.delete(listener)
  }
}

/** Apply per-band gains in dB. Safe before the graph exists: values are remembered and applied on attach. */
export function setEqGains(gains: number[]): void {
  pendingGains = EQ_FREQUENCIES.map((_, i) => clampDb(gains[i] ?? 0))
  if (!bands.length || !ctx) return
  const now = ctx.currentTime
  bands.forEach((band, i) => {
    try {
      band.gain.cancelScheduledValues(now)
      // Smooth ~300 ms ramp: reaches the target gently with no clicks or pops.
      band.gain.setTargetAtTime(pendingGains[i], now, 0.1)
    } catch {
      band.gain.value = pendingGains[i]
    }
  })
}

/** Soft mono downmix toggle. Safe before the graph exists: remembered and applied on attach. */
export function setMonoNode(enabled: boolean): void {
  pendingMono = enabled
  if (!ctx || !monoSum || !monoBypass) return
  const now = ctx.currentTime
  try {
    monoSum.gain.cancelScheduledValues(now)
    monoBypass.gain.cancelScheduledValues(now)
    monoSum.gain.setTargetAtTime(enabled ? 0.5 : 0, now, 0.04)
    monoBypass.gain.setTargetAtTime(enabled ? 0 : 1, now, 0.04)
  } catch {
    monoSum.gain.value = enabled ? 0.5 : 0
    monoBypass.gain.value = enabled ? 0 : 1
  }
}

/** Stereo balance -1..+1 through a StereoPannerNode. Bypassed when Web Audio is unavailable. */
export function setBalanceNode(balance: number): void {
  pendingBalance = Math.min(1, Math.max(-1, Number.isFinite(balance) ? balance : 0))
  if (!ctx || !balanceNode) return
  const now = ctx.currentTime
  try {
    balanceNode.pan.cancelScheduledValues(now)
    balanceNode.pan.setTargetAtTime(pendingBalance, now, 0.05)
  } catch {
    balanceNode.pan.value = pendingBalance
  }
}

/** Outro/trim gain (1 = normal, 0 = silent). Falls back to element volume when no graph exists. */
export function setTrimGain(value: number, seconds = 0.08): void {
  pendingTrim = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 1))
  if (!ctx || !trimGain) return
  const now = ctx.currentTime
  try {
    trimGain.gain.cancelScheduledValues(now)
    trimGain.gain.setTargetAtTime(pendingTrim, now, Math.max(0.01, seconds / 3))
  } catch {
    trimGain.gain.value = pendingTrim
  }
}

export function hasTrimGraph(): boolean {
  return trimGain !== null && ctx !== null
}

export function resetTrimGain(): void {
  pendingTrim = 1
  if (!ctx || !trimGain) return
  const now = ctx.currentTime
  try {
    trimGain.gain.cancelScheduledValues(now)
    trimGain.gain.setValueAtTime(1, now)
  } catch {
    trimGain.gain.value = 1
  }
}

/** Apply the reverb wet amount (0 = dry, 1 = fully wet). Safe before the graph exists: remembered for attach. */
export function setReverbMix(amount: number): void {
  pendingReverb = Math.min(1, Math.max(0, amount))
  if (!ctx || !reverbDry || !reverbWet) return
  const now = ctx.currentTime
  try {
    reverbDry.gain.cancelScheduledValues(now)
    reverbDry.gain.setTargetAtTime(1 - pendingReverb, now, 0.02)
    reverbWet.gain.cancelScheduledValues(now)
    reverbWet.gain.setTargetAtTime(pendingReverb, now, 0.02)
  } catch {
    reverbDry.gain.value = 1 - pendingReverb
    reverbWet.gain.value = pendingReverb
  }
}

/** RMS energy of the current output (0..1), or null when no analyser is available. */
export function readEnergy(): number | null {
  if (!analyser || timeDomain.length === 0) return null
  try {
    analyser.getFloatTimeDomainData(timeDomain)
    let sum = 0
    for (let i = 0; i < timeDomain.length; i++) sum += timeDomain[i] * timeDomain[i]
    return Math.sqrt(sum / timeDomain.length)
  } catch {
    return null
  }
}

/** Fills `out` with 0..1 levels (low to mid frequencies). Returns false if no analyser is attached. */
export function readLevels(out: number[]): boolean {
  if (!analyser || spectrum.length === 0) return false
  analyser.getByteFrequencyData(spectrum)
  const usable = Math.floor(spectrum.length * 0.7) // top bins are mostly empty
  const per = usable / out.length
  for (let i = 0; i < out.length; i++) {
    const from = Math.floor(i * per)
    const to = Math.max(from + 1, Math.floor((i + 1) * per))
    let sum = 0
    for (let j = from; j < to; j++) sum += spectrum[j]
    out[i] = Math.min(1, (sum / (to - from) / 255) * 1.25)
  }
  return true
}

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms))

// Bumped on every fade (and on reset), so an in-flight element-volume fade can tell it was cancelled.
let fadeToken = 0

/** Ramp the output to silence over `seconds`, using the graph gain node when available. */
export async function fadeOutAudio(seconds: number): Promise<void> {
  const my = ++fadeToken
  if (fadeGain && ctx) {
    const now = ctx.currentTime
    try {
      fadeGain.gain.cancelScheduledValues(now)
      fadeGain.gain.setValueAtTime(fadeGain.gain.value, now)
      fadeGain.gain.linearRampToValueAtTime(0, now + seconds)
    } catch {
      fadeGain.gain.value = 0
    }
    await wait(seconds * 1000)
    return
  }
  // No graph (cross-origin audio, unsupported browser or a suspended context): ramp the element volume.
  const el = engine.el
  const from = el.volume
  fadePrevVolume = from
  const steps = Math.max(1, Math.round(seconds * 20))
  for (let i = 1; i <= steps; i++) {
    if (my !== fadeToken) return // cancelled (resetAudioGain bumped the token): stop touching the volume
    el.volume = Math.max(0, from * (1 - i / steps))
    await wait((seconds * 1000) / steps)
  }
  if (my !== fadeToken) return
  el.volume = 0
}

/** Restore full output after a fade (also used when the timer is cancelled mid-fade). */
export function resetAudioGain(): void {
  fadeToken++ // abort any in-flight element-volume fade so it can't keep lowering the volume
  if (fadeGain && ctx) {
    const now = ctx.currentTime
    try {
      fadeGain.gain.cancelScheduledValues(now)
      fadeGain.gain.setValueAtTime(1, now)
    } catch {
      fadeGain.gain.value = 1
    }
  }
  if (fadePrevVolume !== null) {
    engine.el.volume = fadePrevVolume
    fadePrevVolume = null
  }
}


/**
 * Tap the live post-EQ/fade output of the shared Web Audio graph into a MediaStream, so session
 * recordings can capture the song even when the browser did not offer tab/system audio in the
 * display picker. Returns null when the graph is not active; the caller must call `cleanup`
 * after the recording ends so the tap node never leaks.
 */
export function createAppAudioCapture(): { stream: MediaStream; cleanup: () => void } | null {
  if (!ctx || !trimGain || ctx.state !== 'running') return null
  try {
    const destination = ctx.createMediaStreamDestination()
    try {
      destination.channelCount = 2
      destination.channelCountMode = 'explicit'
    } catch {
      // Older browsers keep their default channel layout.
    }
    // Dedicated tap gain keeps the capture path separate from the graph rebuilds, and a
    // transparent limiter prevents boosted EQ peaks from clipping the recorded stream.
    const tap = ctx.createGain()
    tap.gain.value = 1
    const limiter = ctx.createDynamicsCompressor()
    limiter.threshold.value = -1
    limiter.knee.value = 0
    limiter.ratio.value = 20
    limiter.attack.value = 0.003
    limiter.release.value = 0.1
    trimGain.connect(tap)
    tap.connect(limiter)
    limiter.connect(destination)
    const stream = destination.stream
    return {
      stream,
      cleanup: () => {
        try {
          trimGain?.disconnect(tap)
        } catch {
          // The graph may already be rebuilt; the tap is already gone in that case.
        }
        try {
          tap.disconnect()
          limiter.disconnect()
        } catch {
          // Nodes may already be torn down with the context.
        }
        stopStreamTracks(stream)
      },
    }
  } catch {
    return null
  }
}

function stopStreamTracks(stream: MediaStream): void {
  try {
    stream.getTracks().forEach((track) => {
      try {
        track.stop()
      } catch {
        // Track may already be ended.
      }
    })
  } catch {
    // Ignore teardown errors on an already-closed stream.
  }
}

/**
 * Route a second audio element into the shared graph through its own gain node, so a crossfade
 * can blend it with the primary element. Returns the gain node, or null when Web Audio is
 * unavailable (cross-origin audio, a suspended context). The element's own volume still applies.
 */
export function attachSecondaryElement(el: HTMLAudioElement): GainNode | null {
  if (!ctx || !bands.length) return null
  if (crossGain) return crossGain
  try {
    const source = ctx.createMediaElementSource(el)
    const gain = ctx.createGain()
    gain.gain.value = 0
    source.connect(gain)
    gain.connect(bands[0])
    crossGain = gain
    return gain
  } catch {
    return null
  }
}

/**
 * Start a crossfade: the secondary element (the outgoing track's tail) jumps to full while the
 * primary (the incoming track) starts silent, then both ramp over `seconds`. Call right before
 * advancing the primary to the next track.
 */
export function beginCrossfade(seconds: number): void {
  if (!ctx || !mainGain || !crossGain) return
  const now = ctx.currentTime
  try {
    crossGain.gain.cancelScheduledValues(now)
    crossGain.gain.setValueAtTime(1, now)
    mainGain.gain.cancelScheduledValues(now)
    mainGain.gain.setValueAtTime(0, now)
    crossGain.gain.linearRampToValueAtTime(0, now + seconds)
    mainGain.gain.linearRampToValueAtTime(1, now + seconds)
  } catch {
    crossGain.gain.value = 0
    mainGain.gain.value = 1
  }
}

/** Reset the mix bus to the primary element at full output (after a crossfade, or when aborted). */
export function endCrossfade(): void {
  if (!ctx) return
  const now = ctx.currentTime
  if (mainGain) {
    try {
      mainGain.gain.cancelScheduledValues(now)
      mainGain.gain.setValueAtTime(1, now)
    } catch {
      mainGain.gain.value = 1
    }
  }
  if (crossGain) {
    try {
      crossGain.gain.cancelScheduledValues(now)
      crossGain.gain.setValueAtTime(0, now)
    } catch {
      crossGain.gain.value = 0
    }
  }
}
