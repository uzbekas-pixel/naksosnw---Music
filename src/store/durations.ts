import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { engine } from '@/audio/engine'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import type { Track } from '@/data/types'

interface DurationsState {
  bySrc: Record<string, number> // measured seconds, keyed by track.src
  set: (src: string, seconds: number) => void
}

export const useDurations = create<DurationsState>()(
  persist(
    (set) => ({
      bySrc: {},
      set: (src, seconds) =>
        set((s) => {
          if (src.startsWith('blob:')) return s // [6]
          const rounded = Math.round(seconds)
          return s.bySrc[src] === rounded ? s : { bySrc: { ...s.bySrc, [src]: rounded } }
        }),
    }),
    { name: 'monolith:durations', version: 1, partialize: (s) => ({ bySrc: s.bySrc }) },
  ),
)

/** Measured value wins over library.json (it comes from the actual file). */
export function useTrackDuration(track: Track): number | undefined {
  const measured = useDurations((s) => s.bySrc[track.src])
  return measured ?? track.duration
}

const probing = new Set<string>()

function probeOne(src: string): Promise<number | null> {
  return new Promise((resolve) => {
    // A detached element, completely separate from the playback engine.
    const audio = new Audio()
    audio.preload = 'metadata'
    let done = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (seconds: number | null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      audio.removeAttribute('src')
      audio.load()
      resolve(seconds)
    }
    timer = setTimeout(() => finish(null), 10_000)
    audio.addEventListener('loadedmetadata', () => finish(Number.isFinite(audio.duration) ? audio.duration : null), { once: true })
    audio.addEventListener('error', () => finish(null), { once: true })
    audio.src = src
  })
}

async function probeMissing(tracks: Track[], concurrency = 2) {
  const known = useDurations.getState().bySrc
  // Online previews are short remote clips; probing them all would fire one request per track, so
  // they are left to report their duration when actually played.
  const queue = tracks.filter((t) => !t.duration && !t.online && !known[t.src] && !probing.has(t.src))
  queue.forEach((t) => probing.add(t.src))
  const worker = async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      const seconds = await probeOne(t.src)
      probing.delete(t.src)
      if (seconds && seconds > 0) useDurations.getState().set(t.src, seconds)
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker))
}

let started = false

export function initDurations() {
  if (started) return
  started = true

  // Every played track teaches us its exact length.
  engine.on('loadedmetadata', () => {
    const current = usePlayer.getState().current
    if (current && engine.duration > 0) useDurations.getState().set(current.src, engine.duration)
  })

  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if (conn?.saveData) return // respect Data Saver

  const run = () => {
    const { status, tracks } = useLibrary.getState()
    if (status === 'ready' && navigator.onLine) void probeMissing(tracks)
  }
  run()
  useLibrary.subscribe((state, prev) => {
    if (state.status === 'ready' && prev.status !== 'ready') run()
  })
}