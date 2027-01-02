import { useCallback, useEffect, useRef, useState } from 'react'
import { CloseIcon, MicIcon, SearchIcon } from '@/components/icons'
import { useT } from '@/lib/i18n'
import { useLibrary } from '@/store/library'
import { useOnlineSearch } from '@/store/search'
import { useSettings, type Language } from '@/store/settings'
import { startMyWave } from '@/services/myWave'
import { useDialogFocus } from '@/hooks/useDialogFocus'

/**
 * Minimal local mirrors of the Web Speech API. The DOM lib does not reliably ship these, so the
 * controller, its events and its results are described here instead of depending on globals.
 */
interface SpeechAlternative {
  transcript: string
}
interface SpeechResult {
  readonly length: number
  [index: number]: SpeechAlternative
}
interface SpeechResultList {
  readonly length: number
  [index: number]: SpeechResult
}
interface SpeechResultEvent {
  results: SpeechResultList
}
interface SpeechErrorEvent {
  error: string
}

interface SpeechRecognitionInstance extends EventTarget {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  start: () => void
  stop: () => void
  abort: () => void
  onend: ((event: Event) => void) | null
  onresult: ((event: SpeechResultEvent) => void) | null
  onerror: ((event: SpeechErrorEvent) => void) | null
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance

/** Chrome only exposes it behind the `webkit` prefix, so both spellings are probed safely. */
function getSpeechRecognition(): SpeechRecognitionConstructor | undefined {
  const scope = window as unknown as Record<string, unknown>
  return (scope.SpeechRecognition ?? scope.webkitSpeechRecognition) as SpeechRecognitionConstructor | undefined
}

/** Whisper the current UI language, so recognition matches what the user reads. */
const SPEECH_LOCALE: Record<Language, string> = { en: 'en-US', uz: 'uz-UZ', ru: 'ru-RU' }

/** How long an error stays on screen before fading out. */
const NOTICE_MS = 6000

/**
 * Optional server-side audio fingerprinter ("Shazam" endpoint). When configured, the mic records a
 * short clip and posts it for exact identification; without it the button falls back to live speech
 * transcription, which runs the same lyrics + track search pipeline on the spoken words.
 */
const RECOGNITION_URL: string | undefined = import.meta.env.VITE_RECOGNITION_URL
const RECOGNITION_KEY: string | undefined = import.meta.env.VITE_RECOGNITION_KEY

/** How long a fingerprint clip is captured before it is posted for identification. */
const RECORD_MS = 8000

/** Pick a recording container the browser can actually produce (Safari wants mp4, Chrome webm). */
function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((type) => MediaRecorder.isTypeSupported(type))
}

interface RecognitionResponse {
  query?: string
  title?: string
  artist?: string
}

export function SearchField() {
  const t = useT()
  const language = useSettings((s) => s.language)
  const query = useLibrary((s) => s.query)
  const setQuery = useLibrary((s) => s.setQuery)
  const ref = useRef<HTMLInputElement>(null)
  const recognition = useRef<SpeechRecognitionInstance | null>(null)
  const recorder = useRef<MediaRecorder | null>(null)
  const recordTimer = useRef<number | undefined>(undefined)
  const [listening, setListening] = useState(false)
  const [identifying, setIdentifying] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const listeningRef = useRef<HTMLDivElement>(null)
  useDialogFocus(listening || identifying, listeningRef)

  // Press "/" anywhere to jump to search (desktop).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        ref.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Landing on the Search section puts the caret straight in the field, so the user can type
  // without a second tap. `preventScroll` keeps mobile browsers from jumping while focusing.
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
  }, [])

  // Errors are friendly but temporary: they clear themselves so the field stays tidy.
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS)
    return () => window.clearTimeout(timer)
  }, [notice])

  /** Release the mic and drop any in-flight clip — used on cancel and on unmount. */
  const stopCapture = useCallback((discardClip: boolean) => {
    if (recordTimer.current !== undefined) {
      window.clearTimeout(recordTimer.current)
      recordTimer.current = undefined
    }
    const active = recorder.current
    if (active) {
      if (discardClip && active.state !== 'inactive') active.onstop = null // cancel, not identify
      if (active.state !== 'inactive') active.stop()
      active.stream.getTracks().forEach((track) => track.stop())
      recorder.current = null
    }
    recognition.current?.abort()
    recognition.current = null
    setListening(false)
  }, [])

  // Leaving the view mid-capture must release the microphone.
  useEffect(() => () => stopCapture(true), [stopCapture])

  /** Post a recorded clip to the fingerprinter and turn its answer into a search query. */
  const identifyClip = useCallback(
    async (blob: Blob) => {
      setIdentifying(true)
      try {
        const headers: Record<string, string> = {}
        if (RECOGNITION_KEY) headers.Authorization = `Bearer ${RECOGNITION_KEY}`
        const form = new FormData()
        form.append('audio', blob, 'sample')
        const res = await fetch(RECOGNITION_URL!, { method: 'POST', body: form, headers })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = (await res.json()) as RecognitionResponse
        const phrase = (data.query ?? [data.artist, data.title].filter(Boolean).join(' ')).trim()
        if (!phrase) throw new Error('no match')
        setQuery(phrase)
        useOnlineSearch.getState().run(phrase)
      } catch {
        setNotice(t('search.recognitionFailed'))
      } finally {
        setIdentifying(false)
      }
    },
    [setQuery, t],
  )

  /** Record a short clip for fingerprinting (only used when a recognition endpoint is configured). */
  const startRecording = useCallback(async () => {
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setNotice(t('search.voiceUnsupported'))
      return
    }
    setNotice(null)
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      setNotice(t('search.voiceBlocked'))
      return
    }
    const mimeType = pickMimeType()
    const instance = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
    const chunks: Blob[] = []
    instance.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data)
    }
    instance.onstop = () => {
      stream.getTracks().forEach((track) => track.stop())
      if (recorder.current === instance) recorder.current = null
      if (recordTimer.current !== undefined) {
        window.clearTimeout(recordTimer.current)
        recordTimer.current = undefined
      }
      setListening(false)
      void identifyClip(new Blob(chunks, { type: instance.mimeType || 'audio/webm' }))
    }
    recorder.current = instance
    setListening(true)
    instance.start()
    recordTimer.current = window.setTimeout(() => instance.stop(), RECORD_MS)
  }, [identifyClip, t])

  /** Transcribe live speech (fallback when no fingerprint endpoint is configured). */
  const startSpeech = useCallback(() => {
    const Ctor = getSpeechRecognition()
    if (!Ctor) {
      setNotice(t('search.voiceUnsupported'))
      return
    }
    setNotice(null)
    const instance = new Ctor()
    instance.lang = SPEECH_LOCALE[language]
    instance.continuous = false
    instance.interimResults = true
    instance.maxAlternatives = 1

    instance.onresult = (event) => {
      // Rebuild the whole transcript so interim words update the query as you speak.
      let text = ''
      for (let i = 0; i < event.results.length; i += 1) text += event.results[i][0].transcript
      const spoken = text.trim()
      setQuery(spoken)
      useOnlineSearch.getState().run(spoken)
    }
    instance.onerror = (event) => {
      setListening(false)
      if (event.error === 'aborted') return
      const blocked = event.error === 'not-allowed' || event.error === 'service-not-allowed'
      setNotice(blocked ? t('search.voiceBlocked') : t('search.voiceError'))
    }
    instance.onend = () => {
      setListening(false)
      recognition.current = null
    }

    recognition.current = instance
    setListening(true)
    try {
      instance.start()
    } catch {
      recognition.current = null
      setListening(false)
      setNotice(t('search.voiceError'))
    }
  }, [language, t, setQuery])

  const talking = listening || identifying
  const toggleVoice = useCallback(() => {
    if (talking) {
      stopCapture(true)
      return
    }
    if (RECOGNITION_URL) void startRecording()
    else startSpeech()
  }, [talking, stopCapture, startRecording, startSpeech])

  return (
    <div>
      <div className="relative">
        <SearchIcon size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-accent/80" />
        <input
          ref={ref}
          type="text"
          data-search
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            // Mirror every keystroke into the online lookup; the store debounces it.
            useOnlineSearch.getState().run(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setQuery('')
              useOnlineSearch.getState().clear()
              e.currentTarget.blur()
            }
          }}
          placeholder={t('search.placeholder')}
          aria-label={t('search.aria')}
          // 16px on mobile prevents iOS from zooming the page on focus.
          className={`h-12 w-full rounded-xl border bg-base/60 pl-10 text-base text-fg outline-none transition-[border-color,box-shadow] placeholder:text-dim md:text-sm ${
            query ? 'pr-[4.75rem]' : 'pr-10'
          } ${talking ? 'border-accent/60 ring-2 ring-accent/20' : 'border-line/70 focus:border-accent/50 focus:ring-2 focus:ring-accent/25'}`}
        />
        {query && (
          <button
            type="button"
            aria-label={t('search.clear')}
            onClick={() => {
              setQuery('')
              useOnlineSearch.getState().clear()
              ref.current?.focus()
              // Dismissing the active search re-anchors playback to My Wave.
              void startMyWave()
            }}
            className="absolute right-10 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.06] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            <CloseIcon size={16} />
          </button>
        )}
        <button
          type="button"
          aria-label={talking ? t('search.cancel') : t('search.listen')}
          title={talking ? t('search.cancel') : t('search.listen')}
          aria-pressed={talking}
          onClick={toggleVoice}
          className={`absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
            talking ? 'bg-accent/15 text-accent' : 'text-dim hover:bg-fg/[0.06] hover:text-fg'
          }`}
        >
          {/* Glow ring pulses only while the mic is live. */}
          {talking && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 animate-ping rounded-full bg-accent/25 motion-reduce:animate-none"
            />
          )}
          <MicIcon size={16} className="relative" />
        </button>
      </div>

      {notice && (
        <div role="status" aria-live="polite" className="animate-fade mt-2 rounded-xl border border-line/70 bg-raised/70 px-3 py-2 text-xs text-dim">
          {notice}
        </div>
      )}

      {/* Shazam-style listening surface: concentric rings around the mic, plus a cancel escape. */}
      {talking && (
        <div ref={listeningRef} className="fixed inset-0 z-[70] grid place-items-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-md" onClick={() => stopCapture(true)} aria-hidden="true" />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('search.listen')}
            className="glass animate-fade relative flex w-full max-w-xs flex-col items-center gap-5 rounded-2xl border border-line/70 px-6 py-8 text-center"
          >
            <span className="relative grid h-28 w-28 place-items-center">
              <span className="absolute inset-0 animate-ping rounded-full bg-accent/20 motion-reduce:animate-none" />
              <span className="absolute inset-3 rounded-full border border-accent/40" />
              <span
                aria-hidden="true"
                className="absolute inset-0 animate-ping rounded-full border border-accent/30 [animation-delay:0.6s] motion-reduce:animate-none"
              />
              <span className="relative grid h-16 w-16 place-items-center rounded-full bg-accent text-on-accent shadow-[var(--shadow-float)]">
                {identifying ? (
                  <span className="h-6 w-6 animate-spin rounded-full border-2 border-on-accent/40 border-t-on-accent motion-reduce:animate-none" />
                ) : (
                  <MicIcon size={26} />
                )}
              </span>
            </span>

            <div className="space-y-1">
              <p className="text-sm font-medium text-fg">{identifying ? t('search.identifying') : t('search.listening')}</p>
              {!identifying && <p className="text-xs text-dim">{t('search.identifyHint')}</p>}
            </div>

            <button
              type="button"
              onClick={() => stopCapture(true)}
              className="rounded-full border border-line/70 bg-raised/70 px-4 py-2 text-sm font-medium text-fg transition-colors hover:border-accent/50 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              {t('search.cancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
