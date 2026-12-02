import { useCallback, useEffect, useRef, useState } from 'react'
import { CloseIcon, MicIcon, SearchIcon } from '@/components/icons'
import { useT } from '@/lib/i18n'
import { useLibrary } from '@/store/library'
import { useOnlineSearch } from '@/store/search'
import { useSettings, type Language } from '@/store/settings'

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

export function SearchField() {
  const t = useT()
  const language = useSettings((s) => s.language)
  const query = useLibrary((s) => s.query)
  const setQuery = useLibrary((s) => s.setQuery)
  const ref = useRef<HTMLInputElement>(null)
  const recognition = useRef<SpeechRecognitionInstance | null>(null)
  const [listening, setListening] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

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

  // Errors are friendly but temporary: they clear themselves so the field stays tidy.
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS)
    return () => window.clearTimeout(timer)
  }, [notice])

  // Leaving the view mid-capture must release the microphone.
  useEffect(() => () => recognition.current?.abort(), [])

  const toggleVoice = useCallback(() => {
    if (listening) {
      recognition.current?.stop()
      return
    }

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
  }, [listening, language, t, setQuery])

  return (
    <div>
      <div className="relative">
        <SearchIcon size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim" />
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
          className={`h-10 w-full rounded-sm border bg-raised pl-9 text-[16px] text-fg placeholder:text-dim md:text-sm ${
            query ? 'pr-[4.75rem]' : 'pr-10'
          } ${
            listening ? 'border-red-500/60 ring-2 ring-red-500/20' : 'border-line focus:border-line-strong'
          }`}
        />
        {query && (
          <button
            type="button"
            aria-label={t('search.clear')}
            onClick={() => {
              setQuery('')
              useOnlineSearch.getState().clear()
              ref.current?.focus()
            }}
            className="absolute right-10 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center text-dim hover:text-fg"
          >
            <CloseIcon size={16} />
          </button>
        )}
        <button
          type="button"
          aria-label={listening ? t('search.voiceStop') : t('search.voice')}
          title={listening ? t('search.voiceStop') : t('search.voice')}
          aria-pressed={listening}
          onClick={toggleVoice}
          className={`absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-sm transition-colors ${
            listening ? 'text-red-400' : 'text-dim hover:text-fg'
          }`}
        >
          {/* Glow ring pulses only while the mic is live. */}
          {listening && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 animate-ping rounded-full bg-red-500/25 motion-reduce:animate-none"
            />
          )}
          <MicIcon size={16} className="relative" />
        </button>
      </div>

      {(listening || notice) && (
        <div
          role="status"
          aria-live="polite"
          className="animate-fade mt-2 flex items-center gap-2 rounded-sm border border-line bg-raised px-3 py-2 text-xs"
        >
          {listening ? (
            <>
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75 motion-reduce:animate-none" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-red-500" />
              </span>
              <span className="text-fg">{t('search.listening')}</span>
            </>
          ) : (
            <span className="text-dim">{notice}</span>
          )}
        </div>
      )}
    </div>
  )
}
