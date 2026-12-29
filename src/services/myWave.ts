import { buildSmartWave } from '@/services/smartWave'
import { usePlayer } from '@/store/player'
import { useTrackWave } from '@/store/trackWave'

/** Result of a My Wave start request. */
export type MyWaveResult = 'started' | 'empty' | 'aborted'

/** Monotonic token: a newer start or a stop cancels every older in-flight wave build. */
let waveSeq = 0
let waveController: AbortController | null = null

/**
 * Re-anchor playback to the listener's own My Wave. Builds a fresh wave from the user's habits
 * (likes, frequent plays, favorite artists, owned tracks and history), keeps the just-played
 * track out, and swaps the queue through the single player `playQueue` path. A newer call or a
 * track change cancels an in-flight build, so a slow result never hijacks playback.
 */
export async function startMyWave(): Promise<MyWaveResult> {
  const seq = ++waveSeq
  waveController?.abort()
  const controller = new AbortController()
  waveController = controller
  const current = usePlayer.getState().current
  const currentId = current?.id ?? ''
  try {
    const wave = await buildSmartWave(controller.signal, { excludeTrack: current ?? undefined })
    if (controller.signal.aborted || seq !== waveSeq) return 'aborted'
    // The listener moved to another track while the wave was building: do not override it.
    if ((usePlayer.getState().current?.id ?? '') !== currentId) return 'aborted'
    if (wave.length === 0) return 'empty'
    usePlayer.setState({ shuffle: false })
    usePlayer.getState().playQueue(wave, 0, { type: 'library', wave: true })
    useTrackWave.getState().setActive(true)
    return 'started'
  } catch {
    return 'empty'
  } finally {
    if (waveController === controller) waveController = null
  }
}

/** Stop My Wave: cancel a pending build and turn the active wave state off. */
export function stopMyWave(): void {
  waveSeq += 1
  waveController?.abort()
  waveController = null
  useTrackWave.getState().setActive(false)
}
