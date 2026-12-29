import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AmbientVideoMatch } from '@/services/ambientVideo'
import { livePlaybackPaused, livePlaybackTime, usePlayer } from '@/store/player'

/** How often the background player checks play/pause state and audio drift. */
const SYNC_INTERVAL_MS = 250
/** Drift smaller than this is ignored so the background video never stutters. */
const DRIFT_TOLERANCE_SECONDS = 1.75
/** An embed that never reports itself alive (or never starts while audio plays) is dropped. */
const START_TIMEOUT_MS = 8000
/** While the video should be playing, its time must move at least this often or it is rejected. */
const STUCK_TIMEOUT_MS = 6000
/** Smallest currentTime change that counts as real playback progress. */
const PROGRESS_EPSILON_SECONDS = 0.15

interface PlayerSample {
  alive: boolean
  playing: boolean
  time: number
  at: number
}

const YT_ORIGIN = /^https:\/\/(?:www\.|m\.)?(?:youtube(?:-nocookie)?\.com)$/i

/**
 * Muted, control-free YouTube clip that sits behind the Lyrics View. It talks to the embedded
 * player with postMessage (no extra library), stays in step with the main audio player, and fades
 * in only once the video actually plays. Any embed failure calls `onUnavailable` so the Lyrics View
 * can fall back to its clean gradient background.
 */
export function AmbientVideoPlayer({
  match,
  onUnavailable,
}: {
  match: AmbientVideoMatch
  onUnavailable: () => void
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const sampleRef = useRef<PlayerSample>({ alive: false, playing: false, time: 0, at: 0 })
  const unavailableRef = useRef(false)
  const startTimerRef = useRef<number>(0)
  const progressRef = useRef({ started: false, lastTime: 0, lastAt: 0 })
  const stalledSinceRef = useRef<number | null>(null)
  const [visible, setVisible] = useState(false)

  const markUnavailable = useCallback(() => {
    if (unavailableRef.current) return
    unavailableRef.current = true
    window.clearTimeout(startTimerRef.current)
    // Hide the frozen / cover-like frame at once, then let the gradient/mesh layer stand in.
    setVisible(false)
    onUnavailable()
  }, [onUnavailable])

  const post = useCallback((func: string, args: unknown[] = []) => {
    const target = iframeRef.current?.contentWindow
    if (!target) return
    target.postMessage(JSON.stringify({ event: 'command', func, args }), '*')
  }, [])

  const src = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    const params = new URLSearchParams({
      autoplay: '1',
      mute: '1',
      controls: '0',
      disablekb: '1',
      modestbranding: '1',
      rel: '0',
      playsinline: '1',
      enablejsapi: '1',
      fs: '0',
      iv_load_policy: '3',
      // Keep captions / subtitles off and hide the player's own chrome while it sits behind lyrics.
      cc_load_policy: '0',
      cc_lang_pref: 'xx',
      autohide: '1',
      showinfo: '0',
      loop: '1',
      playlist: match.videoId,
    })
    if (origin) params.set('origin', origin)
    return `https://www.youtube.com/embed/${encodeURIComponent(match.videoId)}?${params.toString()}`
  }, [match.videoId])

  // Read YouTube's state / time messages. The clip stays invisible until a real playing state.
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!YT_ORIGIN.test(event.origin)) return
      let data: unknown = event.data
      if (typeof data === 'string') {
        try {
          data = JSON.parse(data)
        } catch {
          return
        }
      }
      if (!data || typeof data !== 'object') return
      const msg = data as { event?: string; info?: unknown }
      if (msg.event === 'onError') {
        markUnavailable()
        return
      }
      const markState = (state: number) => {
        sampleRef.current.alive = true
        sampleRef.current.playing = state === 1
        if (state !== 1) {
          // Paused, buffering or ended: hide the embed at once so YouTube's pause overlay, end-screen
          // recommendation cards and "more videos" shelf never show through the lyrics backdrop.
          stalledSinceRef.current = null
          progressRef.current.lastAt = performance.now()
          setVisible(false)
          if (state === 0) {
            // Loop cleanly ourselves: rewind and restart before the end screen can take over.
            post('seekTo', [0, true])
            post('playVideo')
          }
          return
        }
        const now = performance.now()
        stalledSinceRef.current = null
        progressRef.current.started = true
        progressRef.current.lastTime = sampleRef.current.time
        progressRef.current.lastAt = now
        setVisible(true)
      }
      if (msg.event === 'onStateChange' && typeof msg.info === 'number') {
        markState(msg.info)
        return
      }
      const info = (msg.info && typeof msg.info === 'object' ? msg.info : data) as {
        playerState?: number
        currentTime?: number
      }
      if (typeof info.currentTime === 'number') {
        sampleRef.current.time = info.currentTime
        sampleRef.current.at = performance.now()
        const progress = progressRef.current
        if (
          progress.started &&
          (Math.abs(info.currentTime - progress.lastTime) >= PROGRESS_EPSILON_SECONDS ||
            info.currentTime < progress.lastTime - 1)
        ) {
          progress.lastTime = info.currentTime
          progress.lastAt = performance.now()
        }
      }
      if (typeof info.playerState === 'number') markState(info.playerState)
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [markUnavailable, post])

  // Sync play/pause with the audio player, only seek on large drift, and reject a video whose
  // currentTime stays frozen (or that never starts) while the song is playing.
  useEffect(() => {
    const tick = window.setInterval(() => {
      const iframe = iframeRef.current
      const sample = sampleRef.current
      if (!iframe || unavailableRef.current) return
      if (!sample.alive) return
      const now = performance.now()
      const progress = progressRef.current
      const player = usePlayer.getState()
      const audioPlaying = player.status === 'playing' && !livePlaybackPaused()

      if (!audioPlaying) {
        stalledSinceRef.current = null
        progress.lastAt = now
        progress.lastTime = sample.time
        if (sample.playing) post('pauseVideo')
        return
      }

      if (!sample.playing) {
        post('playVideo')
        progress.lastAt = now
        progress.lastTime = sample.time
        if (stalledSinceRef.current === null) stalledSinceRef.current = now
        else if (now - stalledSinceRef.current > STUCK_TIMEOUT_MS) markUnavailable()
        return
      }

      stalledSinceRef.current = null
      if (!progress.started) {
        progress.started = true
        progress.lastTime = sample.time
        progress.lastAt = now
        return
      }

      // Freeze guard: a playing video whose reported time has not moved for several seconds is
      // stuck or a static cover frame — drop it and fall back to the gradient background.
      if (now - progress.lastAt > STUCK_TIMEOUT_MS) {
        markUnavailable()
        return
      }

      if (sample.at > 0 && now - sample.at < 3000) {
        const audioTime = livePlaybackTime()
        const drift = sample.time - audioTime
        if (Math.abs(drift) > DRIFT_TOLERANCE_SECONDS) {
          const target = Math.max(0, audioTime)
          post('seekTo', [target, true])
          progress.lastTime = target
          progress.lastAt = now
        }
      }
    }, SYNC_INTERVAL_MS)
    return () => window.clearInterval(tick)
  }, [post, markUnavailable])

  // Never leave timers or a late message behind after this candidate is aborted/unmounted.
  useEffect(
    () => () => {
      unavailableRef.current = true
      window.clearTimeout(startTimerRef.current)
    },
    [],
  )

  const onLoad = () => {
    const sendListening = () => {
      const target = iframeRef.current?.contentWindow
      if (!target) return
      target.postMessage(
        JSON.stringify({ event: 'listening', id: 'monolith-ambient', channel: 'widget' }),
        '*',
      )
    }
    sendListening()
    // Ask the embedded player to drop its captions module too (belt-and-braces with cc_load_policy=0).
    const hideCaptions = () => post('unloadModule', ['captions'])
    hideCaptions()
    window.setTimeout(sendListening, 400)
    window.setTimeout(hideCaptions, 500)
    window.setTimeout(sendListening, 1200)
    window.setTimeout(hideCaptions, 1400)
    window.clearTimeout(startTimerRef.current)
    startTimerRef.current = window.setTimeout(() => {
      const sample = sampleRef.current
      const audioPlaying = usePlayer.getState().status === 'playing'
      if (!sample.playing && (!sample.alive || audioPlaying)) markUnavailable()
    }, START_TIMEOUT_MS)
  }

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden bg-black transition-opacity duration-700 ease-out motion-reduce:transition-none ${
        visible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {/* 16:9 wrapper with CSS cover math: fills any screen ratio edge-to-edge, no black bars. */}
      <div
        className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
        style={{ width: 'max(100vw, 177.7778dvh)', height: 'max(100dvh, 56.25vw)' }}
      >
        <iframe
          ref={iframeRef}
          src={src}
          title=""
          tabIndex={-1}
          allow="autoplay; encrypted-media"
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={onLoad}
          onError={markUnavailable}
          inert
          className="pointer-events-none h-full w-full border-0"
          style={{ filter: 'blur(14px) brightness(0.45) saturate(0.92)', transform: 'scale(1.24)', pointerEvents: 'none' }}
        />
      </div>
      {/* Balanced dark vignette keeps white controls and synced lyrics crisp over bright scenes. */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: 'radial-gradient(ellipse at center, rgba(0,0,0,0.56) 0%, rgba(0,0,0,0.8) 100%)',
        }}
      />
      {/* Soft inner shadow masks the iframe edges where player corner cards could peek in. */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{ boxShadow: 'inset 0 0 140px 48px rgba(0,0,0,0.72)' }}
      />
    </div>
  )
}
