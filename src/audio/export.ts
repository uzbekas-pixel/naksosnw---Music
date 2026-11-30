import { createReverbImpulse } from '@/audio/graph'

/** Strip characters that are illegal in file names so the download never fails on save. */
function safeFileName(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim()
  return cleaned || 'track'
}

/** 16-bit PCM WAV container around a rendered AudioBuffer. */
function encodeWav(buffer: AudioBuffer): Blob {
  const channels = Math.max(1, Math.min(2, buffer.numberOfChannels))
  const frames = buffer.length
  const sampleRate = buffer.sampleRate
  const bytesPerSample = 2
  const blockAlign = channels * bytesPerSample
  const dataSize = frames * blockAlign
  const view = new DataView(new ArrayBuffer(44 + dataSize))

  const writeString = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }

  writeString(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeString(8, 'WAVE')
  writeString(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, 8 * bytesPerSample, true)
  writeString(36, 'data')
  view.setUint32(40, dataSize, true)

  const data: Float32Array[] = []
  for (let c = 0; c < channels; c++) data.push(buffer.getChannelData(c))

  let offset = 44
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const sample = Math.max(-1, Math.min(1, data[c][i]))
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
      offset += 2
    }
  }

  return new Blob([view.buffer], { type: 'audio/wav' })
}

export interface RenderOptions {
  src: string
  /** Track title, used to build the download file name. */
  title: string
  /** Playback speed multiplier (1 = unchanged). */
  rate: number
  /** Reverb wet amount, 0..1. */
  reverbMix: number
}

/**
 * Render the track through an OfflineAudioContext with the playback speed and reverb applied, then
 * save it as a WAV. Speed is applied by resampling the buffer source, which lowers the pitch as it
 * slows down (and raises it as it speeds up) — the same tape-style behaviour as Slowed / Nightcore.
 */
export async function renderModifiedTrack({ src, title, rate, reverbMix }: RenderOptions): Promise<string> {
  const response = await fetch(src)
  if (!response.ok) throw new Error(`Could not load the audio (${response.status})`)
  const encoded = await response.arrayBuffer()

  // Decode up front so the output length (and thus the offline buffer) is known before rendering.
  const decodeContext = new AudioContext()
  let decoded: AudioBuffer
  try {
    decoded = await decodeContext.decodeAudioData(encoded)
  } finally {
    void decodeContext.close()
  }

  const speed = Number.isFinite(rate) && rate > 0 ? rate : 1
  const mix = Math.min(1, Math.max(0, reverbMix))
  const channels = Math.max(1, Math.min(2, decoded.numberOfChannels))
  const outputLength = Math.max(1, Math.ceil(decoded.length / speed))

  const offline = new OfflineAudioContext(channels, outputLength, decoded.sampleRate)
  const source = offline.createBufferSource()
  source.buffer = decoded
  source.playbackRate.value = speed

  if (mix > 0) {
    // Mirror the live graph: a dry path plus a convolver-driven wet path summed at the output.
    const dry = offline.createGain()
    dry.gain.value = 1 - mix
    const convolver = offline.createConvolver()
    convolver.buffer = createReverbImpulse(offline)
    const wet = offline.createGain()
    wet.gain.value = mix
    source.connect(dry)
    dry.connect(offline.destination)
    source.connect(convolver)
    convolver.connect(wet)
    wet.connect(offline.destination)
  } else {
    source.connect(offline.destination)
  }

  source.start(0)
  const rendered = await offline.startRendering()

  const name = `${safeFileName(title)} (${speed.toFixed(2)}x).wav`
  const url = URL.createObjectURL(encodeWav(rendered))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  // Give the browser time to start the download before releasing the blob.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return name
}
