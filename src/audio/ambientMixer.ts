import { onScopeChange, readScopedRaw, writeScopedRaw } from '@/lib/accountScope'
import { createEmitter, parseJson } from '@/services/trackKeys'
import { usePlayer } from '@/store/player'

/**
 * Procedural focus ambience, synthesized purely with the Web Audio API (no audio downloads).
 * Runs on its own lightweight AudioContext + gain bus, gated by play/pause state, so it never
 * touches the main audio graph or its play generation tokens. Turning it off suspends and releases
 * every node to save mobile battery.
 */

export type AmbienceScene = 'rain' | 'city' | 'vinyl'

export interface AmbientMixerState {
  enabled: boolean
  followMusic: boolean
  master: number
  scenes: Record<AmbienceScene, number>
}

const STORAGE_KEY = 'monolith:ambient-mixer'
const DEFAULT_STATE: AmbientMixerState = {
  enabled: false,
  followMusic: true,
  master: 0.6,
  scenes: { rain: 22, city: 16, vinyl: 14 },
}
const emitter = createEmitter()
let state: AmbientMixerState | null = null
let initialised = false

interface SceneNodes {
  gain: GainNode
  sources: AudioScheduledSourceNode[]
  lfos: OscillatorNode[]
}

let ctx: AudioContext | null = null
let masterGain: GainNode | null = null
let nodes: Partial<Record<AmbienceScene, SceneNodes>> = {}
let noiseBuffer: AudioBuffer | null = null
let crackleBuffer: AudioBuffer | null = null
let fadeTimer = 0

function load(): AmbientMixerState {
  if (state) return state
  const raw = parseJson<Partial<AmbientMixerState>>(readScopedRaw(STORAGE_KEY), {})
  const scenes = { ...DEFAULT_STATE.scenes }
  if (raw.scenes && typeof raw.scenes === 'object') {
    for (const scene of ['rain', 'city', 'vinyl'] as AmbienceScene[]) {
      const value = raw.scenes[scene]
      if (typeof value === 'number' && Number.isFinite(value)) scenes[scene] = Math.min(100, Math.max(0, value))
    }
  }
  state = {
    enabled: raw.enabled === true,
    followMusic: typeof raw.followMusic === 'boolean' ? raw.followMusic : true,
    master: typeof raw.master === 'number' && Number.isFinite(raw.master) ? Math.min(1, Math.max(0, raw.master)) : 0.6,
    scenes,
  }
  return state
}

function persist(): void {
  writeScopedRaw(STORAGE_KEY, JSON.stringify(load()))
  emitter.emit()
}

export function getAmbientMixerState(): AmbientMixerState {
  return load()
}

export function subscribeAmbientMixer(listener: () => void): () => void {
  return emitter.subscribe(listener)
}

function makeNoise(context: AudioContext, seconds = 4): AudioBuffer {
  const length = Math.floor(context.sampleRate * seconds)
  const buffer = context.createBuffer(1, length, context.sampleRate)
  const data = buffer.getChannelData(0)
  let brown = 0
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1
    // Blend white with a slow brown component for a soft, non-harsh noise bed.
    brown = (brown + 0.02 * white) / 1.02
    data[i] = white * 0.55 + brown * 3.2
  }
  return buffer
}

function makeCrackle(context: AudioContext, seconds = 3): AudioBuffer {
  const length = Math.floor(context.sampleRate * seconds)
  const buffer = context.createBuffer(1, length, context.sampleRate)
  const data = buffer.getChannelData(0)
  // Sparse, gentle vinyl crackle impulses with a short decay.
  const pops = Math.floor(seconds * 7)
  for (let p = 0; p < pops; p++) {
    const at = Math.floor(Math.random() * length)
    const amp = (Math.random() * 0.5 + 0.15) * (Math.random() > 0.5 ? 1 : -1)
    const len = Math.min(length - at, Math.floor(context.sampleRate * 0.012))
    for (let i = 0; i < len; i++) data[at + i] += amp * (1 - i / len) ** 2
  }
  // Faint tape hiss underneath the pops.
  for (let i = 0; i < length; i++) data[i] += (Math.random() * 2 - 1) * 0.018
  return buffer
}

function sceneVolume(scene: AmbienceScene): number {
  const current = load()
  return (current.scenes[scene] / 100) * current.master
}

function applySceneVolumes(): void {
  if (!ctx) return
  const now = ctx.currentTime
  for (const scene of Object.keys(nodes) as AmbienceScene[]) {
    const entry = nodes[scene]
    if (!entry) continue
    try {
      entry.gain.gain.cancelScheduledValues(now)
      entry.gain.gain.setTargetAtTime(sceneVolume(scene), now, 0.15)
    } catch {
      entry.gain.gain.value = sceneVolume(scene)
    }
  }
}

function shouldSound(): boolean {
  const current = load()
  if (!current.enabled) return false
  if (!current.followMusic) return true
  const player = usePlayer.getState()
  // Ambient wakes on real playback only, never on loading or a paused/ended track.
  return player.status === 'playing' && !player.loading
}

function applyMaster(): void {
  if (!ctx || !masterGain) return
  const now = ctx.currentTime
  const target = shouldSound() ? 1 : 0
  try {
    masterGain.gain.cancelScheduledValues(now)
    masterGain.gain.setTargetAtTime(target, now, 0.25)
  } catch {
    masterGain.gain.value = target
  }
}

function buildRain(context: AudioContext, out: AudioNode): SceneNodes {
  const gain = context.createGain()
  gain.gain.value = sceneVolume('rain')
  const source = context.createBufferSource()
  source.buffer = noiseBuffer
  source.loop = true
  const high = context.createBiquadFilter()
  high.type = 'highpass'
  high.frequency.value = 320
  const low = context.createBiquadFilter()
  low.type = 'lowpass'
  low.frequency.value = 3200
  low.Q.value = 0.6
  // Slow filter modulation gives the rain a breathing, natural movement.
  const lfo = context.createOscillator()
  lfo.frequency.value = 0.07
  const lfoGain = context.createGain()
  lfoGain.gain.value = 900
  lfo.connect(lfoGain)
  lfoGain.connect(low.frequency)
  source.connect(high)
  high.connect(low)
  low.connect(gain)
  gain.connect(out)
  source.start()
  lfo.start()
  return { gain, sources: [source], lfos: [lfo] }
}

function buildCity(context: AudioContext, out: AudioNode): SceneNodes {
  const gain = context.createGain()
  gain.gain.value = sceneVolume('city')
  const wash = context.createBufferSource()
  wash.buffer = noiseBuffer
  wash.loop = true
  const washFilter = context.createBiquadFilter()
  washFilter.type = 'bandpass'
  washFilter.frequency.value = 420
  washFilter.Q.value = 0.5
  const washGain = context.createGain()
  washGain.gain.value = 0.35
  wash.connect(washFilter)
  washFilter.connect(washGain)
  washGain.connect(gain)
  // Warm low-frequency hum: two close, quiet oscillators.
  const hum = context.createOscillator()
  hum.type = 'sine'
  hum.frequency.value = 58
  const humGain = context.createGain()
  humGain.gain.value = 0.12
  const hum2 = context.createOscillator()
  hum2.type = 'triangle'
  hum2.frequency.value = 87
  const hum2Gain = context.createGain()
  hum2Gain.gain.value = 0.05
  hum.connect(humGain)
  humGain.connect(gain)
  hum2.connect(hum2Gain)
  hum2Gain.connect(gain)
  gain.connect(out)
  wash.start()
  hum.start()
  hum2.start()
  return { gain, sources: [wash, hum, hum2], lfos: [] }
}

function buildVinyl(context: AudioContext, out: AudioNode): SceneNodes {
  const gain = context.createGain()
  gain.gain.value = sceneVolume('vinyl')
  const hiss = context.createBufferSource()
  hiss.buffer = noiseBuffer
  hiss.loop = true
  const hissFilter = context.createBiquadFilter()
  hissFilter.type = 'highpass'
  hissFilter.frequency.value = 1800
  const hissGain = context.createGain()
  hissGain.gain.value = 0.22
  hiss.connect(hissFilter)
  hissFilter.connect(hissGain)
  hissGain.connect(gain)
  const crackle = context.createBufferSource()
  crackle.buffer = crackleBuffer
  crackle.loop = true
  const crackleGain = context.createGain()
  crackleGain.gain.value = 0.7
  crackle.connect(crackleGain)
  crackleGain.connect(gain)
  gain.connect(out)
  hiss.start()
  crackle.start()
  return { gain, sources: [hiss, crackle], lfos: [] }
}

function teardown(): void {
  if (fadeTimer) {
    window.clearTimeout(fadeTimer)
    fadeTimer = 0
  }
  for (const scene of Object.keys(nodes) as AmbienceScene[]) {
    const entry = nodes[scene]
    if (!entry) continue
    for (const source of entry.sources) {
      try {
        source.stop()
      } catch {
        /* already stopped */
      }
      try {
        source.disconnect()
      } catch {
        /* ignore */
      }
    }
    for (const lfo of entry.lfos) {
      try {
        lfo.stop()
      } catch {
        /* already stopped */
      }
    }
    try {
      entry.gain.disconnect()
    } catch {
      /* ignore */
    }
  }
  nodes = {}
  masterGain = null
  const closing = ctx
  ctx = null
  noiseBuffer = null
  crackleBuffer = null
  if (closing) void closing.close().catch(() => undefined)
}

function ensureContext(): boolean {
  if (ctx) return true
  if (typeof AudioContext === 'undefined') return false
  try {
    const context = new AudioContext({ latencyHint: 'playback' })
    ctx = context
    masterGain = context.createGain()
    masterGain.gain.value = 0
    masterGain.connect(context.destination)
    noiseBuffer = makeNoise(context)
    crackleBuffer = makeCrackle(context)
    nodes = {
      rain: buildRain(context, masterGain),
      city: buildCity(context, masterGain),
      vinyl: buildVinyl(context, masterGain),
    }
    applySceneVolumes()
    void context.resume().catch(() => undefined)
    return true
  } catch {
    teardown()
    return false
  }
}

function startIfNeeded(): void {
  if (!load().enabled) return
  if (!ensureContext()) return
  if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => undefined)
  applyMaster()
}

function requestTeardown(): void {
  if (!ctx || !masterGain) return
  const now = ctx.currentTime
  try {
    masterGain.gain.cancelScheduledValues(now)
    masterGain.gain.setTargetAtTime(0, now, 0.12)
  } catch {
    masterGain.gain.value = 0
  }
  if (fadeTimer) window.clearTimeout(fadeTimer)
  fadeTimer = window.setTimeout(() => {
    fadeTimer = 0
    if (!load().enabled) teardown()
  }, 500)
}

export function setAmbientEnabled(enabled: boolean): void {
  const current = load()
  state = { ...current, enabled }
  persist()
  if (enabled) startIfNeeded()
  else requestTeardown()
}

export function setAmbientFollowMusic(followMusic: boolean): void {
  state = { ...load(), followMusic }
  persist()
  applyMaster()
}

export function setAmbientMaster(master: number): void {
  state = { ...load(), master: Math.min(1, Math.max(0, Number.isFinite(master) ? master : 0.6)) }
  persist()
  applySceneVolumes()
  applyMaster()
}

export function setAmbientSceneVolume(scene: AmbienceScene, value: number): void {
  const current = load()
  state = {
    ...current,
    scenes: { ...current.scenes, [scene]: Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0)) },
  }
  persist()
  applySceneVolumes()
}

/** Wire the mixer to the player status (follow-music gating). Call once at startup. */
export function initAmbientMixer(): void {
  if (initialised) return
  initialised = true
  load()
  usePlayer.subscribe((next, prev) => {
    if (next.status === prev.status && next.loading === prev.loading) return
    if (load().enabled) applyMaster()
  })
  if (load().enabled) startIfNeeded()
  window.addEventListener('pagehide', () => {
    if (!load().enabled) teardown()
  })
}

onScopeChange(() => {
  if (ctx) teardown()
  state = null
  emitter.emit()
})
