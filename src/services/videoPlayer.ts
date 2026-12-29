import { youtubeAudio } from '@/audio/youtube'

/**
 * Chromeless YouTube IFrame Player wrapper for the in-app clip player. The native chrome, logo,
 * scrubber and "more videos" shelf are disabled; our own React UI drives the player exclusively.
 */

export type ClipPlayerState = 'unstarted' | 'playing' | 'paused' | 'buffering' | 'cued' | 'ended'

export interface ClipPlayerCallbacks {
  onReady?: (duration: number) => void
  onStateChange?: (state: ClipPlayerState) => void
  onError?: () => void
}

interface YTPlayerInstance {
  playVideo(): void
  pauseVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  setVolume(volume: number): void
  mute(): void
  unMute(): void
  getCurrentTime(): number
  getDuration(): number
  getPlayerState(): number
  destroy(): void
}

interface YTNamespaceLike {
  Player: new (
    element: HTMLElement,
    options: {
      videoId?: string
      host?: string
      playerVars?: Record<string, string | number>
      events?: {
        onReady?: () => void
        onStateChange?: (event: { data: number }) => void
        onError?: () => void
      }
    },
  ) => YTPlayerInstance
}

export interface ClipPlayer {
  play(): void
  pause(): void
  seek(seconds: number): void
  setMuted(muted: boolean): void
  getTime(): number
  getDuration(): number
  destroy(): void
}

function mapState(state: number): ClipPlayerState {
  switch (state) {
    case 1:
      return 'playing'
    case 2:
      return 'paused'
    case 3:
      return 'buffering'
    case 5:
      return 'cued'
    case 0:
      return 'ended'
    default:
      return 'unstarted'
  }
}

/** Create a chromeless player inside `host`. Resolves null when the API cannot load. */
export async function createClipPlayer(
  host: HTMLElement,
  videoId: string,
  callbacks: ClipPlayerCallbacks,
): Promise<ClipPlayer | null> {
  if (!(await youtubeAudio.ensureApi())) return null
  const yt = (window as unknown as { YT?: YTNamespaceLike }).YT
  if (!yt?.Player) return null

  const mount = document.createElement('div')
  mount.className = 'h-full w-full'
  host.appendChild(mount)

  let destroyed = false
  let instance: YTPlayerInstance | null = null

  const guard = (fn: () => void) => {
    if (destroyed) return
    try {
      fn()
    } catch {
      /* the iframe may be mid-teardown */
    }
  }

  instance = new yt.Player(mount, {
    videoId,
    host: 'https://www.youtube-nocookie.com',
    playerVars: {
      autoplay: 1,
      controls: 0,
      modestbranding: 1,
      rel: 0,
      iv_load_policy: 3,
      disablekb: 1,
      playsinline: 1,
      fs: 0,
      cc_load_policy: 0,
      autohide: 1,
      showinfo: 0,
      enablejsapi: 1,
      origin: window.location.origin,
    },
    events: {
      onReady: () => {
        if (destroyed) {
          guard(() => instance?.destroy())
          return
        }
        callbacks.onReady?.(instance?.getDuration() ?? 0)
        guard(() => instance?.playVideo())
      },
      onStateChange: (event) => {
        if (destroyed) return
        callbacks.onStateChange?.(mapState(event?.data ?? -1))
      },
      onError: () => {
        if (destroyed) return
        callbacks.onError?.()
      },
    },
  }) as unknown as YTPlayerInstance

  return {
    play: () => guard(() => instance?.playVideo()),
    pause: () => guard(() => instance?.pauseVideo()),
    seek: (seconds: number) => {
      const duration = instance?.getDuration() ?? 0
      const max = duration > 0 ? duration : Number.MAX_SAFE_INTEGER
      const target = Math.min(Math.max(0, Number.isFinite(seconds) ? seconds : 0), max)
      guard(() => instance?.seekTo(target, true))
    },
    setMuted: (muted: boolean) => guard(() => (muted ? instance?.mute() : instance?.unMute())),
    getTime: () => {
      if (destroyed || !instance) return 0
      try {
        const time = instance.getCurrentTime()
        return Number.isFinite(time) && time > 0 ? time : 0
      } catch {
        return 0
      }
    },
    getDuration: () => {
      if (destroyed || !instance) return 0
      try {
        const duration = instance.getDuration()
        return Number.isFinite(duration) && duration > 0 ? duration : 0
      } catch {
        return 0
      }
    },
    destroy: () => {
      if (destroyed) return
      destroyed = true
      try {
        instance?.destroy()
      } catch {
        /* already destroyed */
      }
      instance = null
      try {
        mount.remove()
      } catch {
        /* ignore */
      }
    },
  }
}
