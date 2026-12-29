import { engine } from '@/audio/engine'
import { onContextStateChange } from '@/audio/graph'
import { t } from '@/lib/i18n'
import { useLocalTracks } from '@/store/localTracks'
import { usePlayer } from '@/store/player'

/**
 * Audio outputs the browser currently reports, or null when enumeration is unavailable.
 * Device ids stay stable for the session, so a shrinking set means an output disappeared.
 */
async function outputDeviceIds(): Promise<Set<string> | null> {
  const media = navigator.mediaDevices as MediaDevices | undefined
  if (typeof media?.enumerateDevices !== 'function') return null
  try {
    const devices = await media.enumerateDevices()
    return new Set(devices.filter((device) => device.kind === 'audiooutput').map((device) => device.deviceId))
  } catch {
    return null
  }
}

/** Guards against both signals (device list + audio session) reporting the same disconnect. */
let armed = true

/**
 * Pause because the audio output went away: headphones unplugged, Bluetooth dropped, or the OS
 * took over the audio session. Only ever fires while something is actually playing, and it never
 * resumes on its own — reconnecting must not blast audio out of the phone's speaker.
 */
function pauseForOutputLoss() {
  const player = usePlayer.getState()
  const playing = player.status === 'playing' || !engine.paused
  // Pausing here is deliberate: `player.pause()` clears the play intent so the foreground
  // reconcile in audio/init.ts never resumes audio into a disappeared output.
  if (!armed || !player.current || !playing) return
  armed = false
  player.pause()
  useLocalTracks.getState().notify('warn', t('player.deviceDisconnected'))
}

let stop: (() => void) | null = null

/**
 * Watch the audio output and pause playback when it disappears, then re-arm once the user plays
 * again. Returns a teardown function that removes every listener it added.
 */
export function startOutputGuard(): () => void {
  if (stop) return stop

  const cleanups: Array<() => void> = []

  // 1. `devicechange` fires for every input/output change, so the reported list is compared
  //    instead of trusting the event: a *decrease* in outputs means a device was unplugged.
  const media = navigator.mediaDevices as MediaDevices | undefined
  if (typeof media?.addEventListener === 'function') {
    let known: Set<string> | null = null
    void outputDeviceIds().then((ids) => { known = ids })
    const onDeviceChange = () => {
      void outputDeviceIds().then((ids) => {
        if (!ids) return
        const lost = known !== null && ids.size < known.size
        known = ids
        if (lost) pauseForOutputLoss()
      })
    }
    media.addEventListener('devicechange', onDeviceChange)
    cleanups.push(() => media.removeEventListener('devicechange', onDeviceChange))
  }

  // 2. Audio-session interruptions. Gated on visibility: a backgrounded tab suspends its context
  //    routinely, and that must never stop the music (e.g. locking the phone keeps playing).
  let wasRunning = false
  cleanups.push(
    onContextStateChange((state) => {
      const interrupted = state === 'suspended' || state === 'interrupted'
      if (interrupted && wasRunning && document.visibilityState === 'visible') pauseForOutputLoss()
      wasRunning = state === 'running'
    }),
  )

  // 3. Playback starting again re-arms the guard so a later disconnect is still caught.
  cleanups.push(engine.on('play', () => { armed = true }))

  // OS-level transport (lock screen, notification shade, headset button) already routes through
  // the Media Session `pause` handler registered in audio/init.ts.

  stop = () => {
    cleanups.forEach((off) => off())
    stop = null
  }
  return stop
}

// Dev only: initAudio runs once per module instance, so drop the listeners on a hot reload.
if (import.meta.hot) import.meta.hot.dispose(() => stop?.())
