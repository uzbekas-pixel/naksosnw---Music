import { useCallback, useEffect, useRef, useState } from 'react'
import { createAppAudioCapture } from '@/audio/graph'
import type { TKey } from '@/lib/i18n'

export type SessionRecordingStatus = 'idle' | 'requesting' | 'recording' | 'saving' | 'ready' | 'error'
export type SessionAudioSource = 'display' | 'app' | 'mic' | 'none'
export type SessionRecordingError = Extract<TKey, 'chat.recDenied' | 'chat.recUnsupported' | 'chat.recError'>

export interface SessionRecordingResult {
  url: string
  mimeType: string
  size: number
  width: number
  height: number
  audio: SessionAudioSource
  createdAt: number
  durationMs: number
}

const VIDEO_BITS_PER_SECOND = 8_000_000
/** Prefer 256 kbps Opus/AAC; step down to 192 kbps and recorder defaults when unsupported. */
const AUDIO_BIT_RATES = [256_000, 192_000] as const
const MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
  'video/mp4',
]

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined
  try {
    return MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type))
  } catch {
    return undefined
  }
}

function createRecorder(stream: MediaStream, mimeType: string | undefined): MediaRecorder {
  const attempts: Array<MediaRecorderOptions | null> = []
  for (const audioBitsPerSecond of AUDIO_BIT_RATES) {
    attempts.push({
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
      audioBitsPerSecond,
    })
  }
  attempts.push({
    ...(mimeType ? { mimeType } : {}),
    videoBitsPerSecond: VIDEO_BITS_PER_SECOND,
  })
  attempts.push(null)
  let lastError: unknown
  for (const options of attempts) {
    try {
      return options ? new MediaRecorder(stream, options) : new MediaRecorder(stream)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError instanceof Error ? lastError : new Error('MediaRecorder is not supported')
}

function stopStream(stream: MediaStream | null): void {
  try {
    stream?.getTracks().forEach((track) => {
      try {
        track.stop()
      } catch {
        // A track may already be ended by the browser.
      }
    })
  } catch {
    // Ignore stream access failures during cleanup.
  }
}

function startErrorKey(error: unknown): SessionRecordingError {
  if (error instanceof DOMException) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') return 'chat.recDenied'
    if (error.name === 'NotFoundError' || error.name === 'NotSupportedError') return 'chat.recUnsupported'
  }
  return 'chat.recError'
}

/**
 * Stage keepsake recorder. It asks for the current tab/app surface at up to 1080p and prefers
 * captured tab audio. When the browser omits that audio track, it taps the live app audio graph
 * through Web Audio (`MediaStreamAudioDestinationNode`), and only falls back to the microphone when
 * no session audio exists. Audio tracks are mixed through Web Audio when more than one is present.
 * Every stream, audio context, recorder and object URL is released on stop, error and unmount.
 */
export function useSessionRecording() {
  const [status, setStatus] = useState<SessionRecordingStatus>('idle')
  const [error, setError] = useState<SessionRecordingError | null>(null)
  const [result, setResult] = useState<SessionRecordingResult | null>(null)
  const [elapsedMs, setElapsedMs] = useState(0)
  const [audioSource, setAudioSource] = useState<SessionAudioSource>('none')
  const [resolution, setResolution] = useState<{ width: number; height: number }>({ width: 0, height: 0 })

  const mountedRef = useRef(true)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamsRef = useRef<MediaStream[]>([])
  const chunksRef = useRef<Blob[]>([])
  const urlRef = useRef<string | null>(null)
  const timerRef = useRef<number | null>(null)
  const startedAtRef = useRef(0)
  const audioSourceRef = useRef<SessionAudioSource>('none')
  const resolutionRef = useRef<{ width: number; height: number }>({ width: 0, height: 0 })
  const appCaptureCleanupRef = useRef<(() => void) | null>(null)
  const audioContextRef = useRef<AudioContext | null>(null)
  const endedCleanupRef = useRef<(() => void) | null>(null)

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
  }, [])

  const cleanupTracks = useCallback(() => {
    for (const stream of streamsRef.current) stopStream(stream)
    streamsRef.current = []
    if (endedCleanupRef.current) {
      try {
        endedCleanupRef.current()
      } catch {
        // Listener may already be gone with the track.
      }
      endedCleanupRef.current = null
    }
    if (appCaptureCleanupRef.current) {
      try {
        appCaptureCleanupRef.current()
      } catch {
        // Ignore tap teardown errors.
      }
      appCaptureCleanupRef.current = null
    }
    const context = audioContextRef.current
    audioContextRef.current = null
    if (context) {
      try {
        void context.close().catch(() => undefined)
      } catch {
        // Context may already be closed.
      }
    }
  }, [])

  const revokeUrl = useCallback(() => {
    if (urlRef.current) {
      try {
        URL.revokeObjectURL(urlRef.current)
      } catch {
        // Ignore URL teardown errors.
      }
      urlRef.current = null
    }
  }, [])

  const stopTracksAndTimer = useCallback(() => {
    clearTimer()
    cleanupTracks()
  }, [clearTimer, cleanupTracks])

  const start = useCallback(async () => {
    if (status === 'requesting' || status === 'recording' || status === 'saving') return
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getDisplayMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setError('chat.recUnsupported')
      setStatus('error')
      return
    }
    setError(null)
    setElapsedMs(0)
    setStatus('requesting')
    revokeUrl()
    setResult(null)
    chunksRef.current = []

    let display: MediaStream | null = null
    try {
      // Extra picker hints prefer the current tab. Hidden cursor capture is requested as a video
      // constraint first, then retried without it when the browser rejects that constraint.
      const video = {
        width: { ideal: 1920, max: 1920 },
        height: { ideal: 1080, max: 1080 },
        frameRate: { ideal: 30, max: 30 },
      }
      const pickerHints = {
        audio: true,
        preferCurrentTab: true,
        selfBrowserSurface: 'include',
        surfaceSwitching: 'include',
        systemAudio: 'include',
      }
      const attempts: DisplayMediaStreamOptions[] = [
        {
          video: { ...video, cursor: 'never' } as unknown as MediaTrackConstraints,
          ...pickerHints,
        } as DisplayMediaStreamOptions,
        { video, ...pickerHints } as DisplayMediaStreamOptions,
        { video: true, audio: true },
      ]
      let lastError: unknown = null
      for (const options of attempts) {
        try {
          display = await navigator.mediaDevices.getDisplayMedia(options)
          lastError = null
          break
        } catch (error) {
          lastError = error
          const constraintsUnsupported =
            error instanceof TypeError ||
            (error instanceof DOMException &&
              (error.name === 'OverconstrainedError' || error.name === 'ConstraintNotSatisfiedError'))
          if (!constraintsUnsupported) throw error
        }
      }
      if (!display && lastError) throw lastError
    } catch (error) {
      if (!mountedRef.current) return
      setError(startErrorKey(error))
      setStatus('error')
      return
    }

    if (!mountedRef.current) {
      stopStream(display)
      return
    }

    const videoTrack = display?.getVideoTracks()[0]
    if (!display || !videoTrack) {
      stopStream(display)
      setError('chat.recUnsupported')
      setStatus('error')
      return
    }

    streamsRef.current = [display]
    const audioTracks = display.getAudioTracks().filter((track) => track.readyState === 'live')
    let source: SessionAudioSource = audioTracks.length > 0 ? 'display' : 'none'

    // 1. Prefer captured tab/system audio from the picker. If it is missing, tap the live app audio
    //    graph through Web Audio so the song is still recorded. Keep one audio family active to
    //    avoid speaker-to-microphone feedback.
    if (audioTracks.length === 0) {
      const appCapture = createAppAudioCapture()
      if (appCapture) {
        const appTracks = appCapture.stream.getAudioTracks().filter((track) => track.readyState === 'live')
        if (appTracks.length > 0) {
          appCaptureCleanupRef.current = appCapture.cleanup
          audioTracks.push(...appTracks)
          source = 'app'
        } else {
          appCapture.cleanup()
        }
      }
    }

    // 2. Last resort: microphone input (echo-cancelled) only when no session audio is available.
    if (audioTracks.length === 0) {
      try {
        const micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: { ideal: 2 },
          },
          video: false,
        })
        if (!mountedRef.current) {
          stopStream(micStream)
          stopTracksAndTimer()
          return
        }
        const micTracks = micStream.getAudioTracks().filter((track) => track.readyState === 'live')
        if (micTracks.length > 0) {
          streamsRef.current.push(micStream)
          audioTracks.push(...micTracks)
          source = 'mic'
        } else {
          stopStream(micStream)
        }
      } catch {
        // Microphone denied or missing: keep the video recording without audio.
      }
    }

    // 3. Mix multiple audio sources through Web Audio so MediaRecorder receives one clean track.
    let outputAudioTracks = audioTracks
    if (audioTracks.length > 1) {
      let mixed: MediaStreamTrack[] | null = null
      try {
        const AudioContextCtor =
          typeof AudioContext !== 'undefined'
            ? AudioContext
            : (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (AudioContextCtor) {
          const context = new AudioContextCtor()
          audioContextRef.current = context
          if (context.state === 'suspended') {
            await context.resume().catch(() => undefined)
          }
          const destination = context.createMediaStreamDestination()
          for (const track of audioTracks) {
            const trackStream = new MediaStream([track])
            const sourceNode = context.createMediaStreamSource(trackStream)
            const gain = context.createGain()
            gain.gain.value = Math.min(1, 0.9 / Math.max(1, audioTracks.length))
            sourceNode.connect(gain)
            gain.connect(destination)
          }
          mixed = destination.stream.getAudioTracks()
          streamsRef.current.push(destination.stream)
        }
      } catch {
        const context = audioContextRef.current
        audioContextRef.current = null
        if (context) {
          try {
            void context.close().catch(() => undefined)
          } catch {
            // Ignore audio context teardown errors.
          }
        }
        mixed = null
      }
      outputAudioTracks = mixed && mixed.length > 0 ? mixed : [audioTracks[0]]
    }

    const output = new MediaStream([videoTrack, ...outputAudioTracks])
    const settings = videoTrack.getSettings?.() ?? {}
    const width = typeof settings.width === 'number' ? settings.width : 0
    const height = typeof settings.height === 'number' ? settings.height : 0
    const mimeType = pickMimeType()
    let recorder: MediaRecorder
    try {
      recorder = createRecorder(output, mimeType)
    } catch {
      stopTracksAndTimer()
      setError('chat.recUnsupported')
      setStatus('error')
      return
    }

    audioSourceRef.current = source
    resolutionRef.current = { width, height }
    setAudioSource(source)
    setResolution({ width, height })

    // Stopping the browser's share bar should finish the recording instead of leaving a dead file.
    const onTrackEnded = () => {
      const activeRecorder = recorderRef.current
      if (!activeRecorder) return
      if (mountedRef.current) setStatus('saving')
      try {
        if (activeRecorder.state !== 'inactive') activeRecorder.stop()
      } catch {
        // onstop or teardown handles a recorder that already finished.
      }
    }
    try {
      videoTrack.addEventListener('ended', onTrackEnded)
      endedCleanupRef.current = () => videoTrack.removeEventListener('ended', onTrackEnded)
    } catch {
      // The ended listener is optional; recording still stops from the Stop button.
    }

    recorderRef.current = recorder
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunksRef.current.push(event.data)
    }
    recorder.onerror = () => {
      recorderRef.current = null
      stopTracksAndTimer()
      if (!mountedRef.current) return
      setError('chat.recError')
      setStatus('error')
    }
    recorder.onstop = () => {
      recorderRef.current = null
      const durationMs = startedAtRef.current > 0 ? Math.max(0, Date.now() - startedAtRef.current) : 0
      stopTracksAndTimer()
      if (!mountedRef.current) return
      const type = recorder.mimeType || mimeType || 'video/webm'
      const blob = new Blob(chunksRef.current, { type })
      chunksRef.current = []
      if (blob.size === 0) {
        setError('chat.recError')
        setStatus('error')
        return
      }
      revokeUrl()
      let url = ''
      try {
        url = URL.createObjectURL(blob)
      } catch {
        setError('chat.recError')
        setStatus('error')
        return
      }
      urlRef.current = url
      setResult({
        url,
        mimeType: type,
        size: blob.size,
        width: resolutionRef.current.width,
        height: resolutionRef.current.height,
        audio: audioSourceRef.current,
        createdAt: Date.now(),
        durationMs,
      })
      setStatus('ready')
    }

    try {
      recorder.start(1000)
    } catch {
      recorderRef.current = null
      stopTracksAndTimer()
      setError('chat.recError')
      setStatus('error')
      return
    }

    startedAtRef.current = Date.now()
    setStatus('recording')
    clearTimer()
    timerRef.current = window.setInterval(() => {
      if (!mountedRef.current) return
      setElapsedMs(Math.max(0, Date.now() - startedAtRef.current))
    }, 250)
  }, [clearTimer, revokeUrl, status, stopTracksAndTimer])

  const stop = useCallback(() => {
    const recorder = recorderRef.current
    if (!recorder) return
    setStatus('saving')
    try {
      if (recorder.state !== 'inactive') recorder.stop()
      else {
        recorderRef.current = null
        stopTracksAndTimer()
        setStatus('idle')
      }
    } catch {
      recorderRef.current = null
      stopTracksAndTimer()
      setError('chat.recError')
      setStatus('error')
    }
  }, [stopTracksAndTimer])

  const discard = useCallback(() => {
    const recorder = recorderRef.current
    if (recorder) {
      try {
        recorder.onstop = null
        if (recorder.state !== 'inactive') recorder.stop()
      } catch {
        // Ignore stop errors while discarding.
      }
      recorderRef.current = null
    }
    chunksRef.current = []
    stopTracksAndTimer()
    revokeUrl()
    setResult(null)
    setError(null)
    setStatus('idle')
    setElapsedMs(0)
  }, [revokeUrl, stopTracksAndTimer])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearTimer()
      const recorder = recorderRef.current
      recorderRef.current = null
      if (recorder) {
        try {
          recorder.onstop = null
          recorder.ondataavailable = null
          recorder.onerror = null
          if (recorder.state !== 'inactive') recorder.stop()
        } catch {
          // Ignore teardown errors.
        }
      }
      cleanupTracks()
      if (urlRef.current) {
        try {
          URL.revokeObjectURL(urlRef.current)
        } catch {
          // Ignore URL teardown errors.
        }
        urlRef.current = null
      }
    }
  }, [clearTimer, cleanupTracks])

  return {
    status,
    error,
    result,
    elapsedMs,
    audioSource,
    resolution,
    start,
    stop,
    discard,
  }
}
