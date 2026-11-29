import { useCallback, useEffect, useRef, useState } from 'react'
import { randomIndex, shuffled } from '@/audio/queue'
import { CloseIcon, PlayIcon } from '@/components/icons'
import { CheckIcon, GamepadIcon, ResetIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import type { QueueContext, Track } from '@/data/types'
import { useT } from '@/lib/i18n'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useUi } from '@/store/ui'

const ROUNDS = 10
const SNIPPET_S = 4
const SNIPPET_MS = SNIPPET_S * 1000
const REVEAL_MS = 1500
const HIGH_KEY = 'monolith:guessGame'
const LIBRARY_CONTEXT: QueueContext = { type: 'library' }

type Phase = 'playing' | 'revealed' | 'summary'

interface HighScores {
  best: number
  bestStreak: number
}

function loadHighScores(): HighScores {
  try {
    const raw = localStorage.getItem(HIGH_KEY)
    if (!raw) return { best: 0, bestStreak: 0 }
    const parsed = JSON.parse(raw) as Partial<HighScores>
    return { best: Number(parsed.best) || 0, bestStreak: Number(parsed.bestStreak) || 0 }
  } catch {
    return { best: 0, bestStreak: 0 }
  }
}

/** A snippet start between 20% and 75% of the track, kept inside the audio's length. */
function snippetStart(duration: number): number {
  if (!Number.isFinite(duration) || duration <= SNIPPET_S) return 0
  const low = duration * 0.2
  const high = Math.max(low, Math.min(duration * 0.75, duration - SNIPPET_S))
  return low + Math.random() * (high - low)
}

/** Resolve once the element knows its duration, or fail fast on error / timeout. */
function waitForMetadata(el: HTMLAudioElement, timeout = 5000): Promise<boolean> {
  return new Promise((resolve) => {
    if (el.readyState >= 1 && Number.isFinite(el.duration) && el.duration > 0) {
      resolve(true)
      return
    }
    let settled = false
    let timer = 0
    function finish(ok: boolean) {
      if (settled) return
      settled = true
      el.removeEventListener('loadedmetadata', onMeta)
      el.removeEventListener('error', onError)
      window.clearTimeout(timer)
      resolve(ok)
    }
    function onMeta() { finish(true) }
    function onError() { finish(false) }
    timer = window.setTimeout(() => finish(false), timeout)
    el.addEventListener('loadedmetadata', onMeta)
    el.addEventListener('error', onError)
  })
}

/** One target plus three decoys from the library; never repeats the previous target. */
function buildRound(tracks: Track[], excludeId?: string): { target: Track; options: Track[] } {
  const pool = tracks.filter((t) => t.id !== excludeId)
  const source = pool.length >= 4 ? pool : tracks
  const target = source[randomIndex(source.length)] ?? tracks[0]
  const decoys = shuffled(source.filter((t) => t.id !== target.id)).slice(0, 3)
  return { target, options: shuffled([target, ...decoys]) }
}

/** A ring that drains over the snippet length, restarted whenever `token` changes. */
function CountdownRing({ token, size }: { token: number; size: number }) {
  const stroke = 4
  const r = (size - stroke) / 2 - 1
  const c = 2 * Math.PI * r
  const ringRef = useRef<SVGCircleElement | null>(null)

  useEffect(() => {
    const ring = ringRef.current
    if (!ring || !token) return
    const animation = ring.animate(
      [{ strokeDashoffset: 0 }, { strokeDashoffset: c }],
      { duration: SNIPPET_MS, easing: 'linear', fill: 'forwards' },
    )
    return () => animation.cancel()
  }, [token, c])

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
    >
      <circle cx="50%" cy="50%" r={r} fill="none" stroke="var(--color-line-strong)" strokeWidth={stroke} />
      <circle
        ref={ringRef}
        cx="50%"
        cy="50%"
        r={r}
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={0}
      />
    </svg>
  )
}

export function GuessGame() {
  const t = useT()
  const open = useUi((s) => s.gameOpen)
  const close = useUi((s) => s.closeGame)

  const [phase, setPhase] = useState<Phase>('playing')
  const [round, setRound] = useState(1)
  const [score, setScore] = useState(0)
  const [streak, setStreak] = useState(0)
  const [bestStreak, setBestStreak] = useState(0)
  const [high, setHigh] = useState<HighScores>(loadHighScores)
  const [target, setTarget] = useState<Track | null>(null)
  const [options, setOptions] = useState<Track[]>([])
  const [picked, setPicked] = useState<string | null>(null)
  // Locked in the moment a guess is made, so a later round change can never re-derive the
  // feedback from the next target (which briefly showed the wrong message in red).
  const [result, setResult] = useState<{ correct: boolean; name: string } | null>(null)
  const [ringToken, setRingToken] = useState(0)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const snippetTimer = useRef(0)
  // Bumped by every `stopSnippet`, so an in-flight snippet can never resume once cancelled.
  const playSeq = useRef(0)
  const wasOpen = useRef(false)
  // Refs mirror the latest state so handlers/effects never read stale closures.
  const targetRef = useRef<Track | null>(null)
  const streakRef = useRef(0)
  const bestStreakRef = useRef(0)
  const scoreRef = useRef(0)

  useEffect(() => { targetRef.current = target }, [target])
  useEffect(() => { streakRef.current = streak }, [streak])
  useEffect(() => { bestStreakRef.current = bestStreak }, [bestStreak])
  useEffect(() => { scoreRef.current = score }, [score])

  // Stop the snippet and, optionally, release the source entirely.
  const stopSnippet = useCallback((release = false) => {
    // Cancel any in-flight playSnippet: its awaits re-check this token and bail, so a snippet
    // that was stopped mid-load can never resume and bleed into the next round.
    playSeq.current += 1
    const el = audioRef.current
    if (el) {
      el.pause()
      if (release) {
        el.removeAttribute('src')
        try { el.load() } catch { /* element may already be torn down */ }
      }
    }
    if (snippetTimer.current) {
      window.clearTimeout(snippetTimer.current)
      snippetTimer.current = 0
    }
  }, [])

  const playSnippet = useCallback(async (track: Track) => {
    const el = audioRef.current
    if (!el) return
    stopSnippet()
    // Captured after the reset above: if anything stops the snippet again (a guess, a new round,
    // closing the sheet) this token goes stale and the awaits below bail instead of resuming.
    const seq = playSeq.current
    el.src = track.src
    el.load()
    if (!(await waitForMetadata(el)) || seq !== playSeq.current) return
    const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : (track.duration ?? 0)
    try { el.currentTime = snippetStart(duration) } catch { /* not seekable yet */ }
    if (seq !== playSeq.current) return
    setRingToken((n) => n + 1)
    try { await el.play() } catch { /* autoplay policy or decode error */ }
    // Arm the auto-stop only while this snippet is still the live one.
    if (seq !== playSeq.current) return
    snippetTimer.current = window.setTimeout(() => stopSnippet(), SNIPPET_MS)
  }, [stopSnippet])

  const startRound = useCallback((excludeId?: string) => {
    const tracks = useLibrary.getState().tracks
    if (tracks.length < 4) return
    const next = buildRound(tracks, excludeId)
    setTarget(next.target)
    setOptions(next.options)
    setPicked(null)
    // `result` is deliberately NOT reset here: it stays on the previous round's locked-in outcome
    // so the feedback paragraph keeps its original text/colour while it fades out. Nulling it would
    // swap the copy to the "wrong" branch mid-fade, which is exactly the red flash we are fixing.
    setPhase('playing')
    void playSnippet(next.target)
  }, [playSnippet])

  const startSession = useCallback(() => {
    setRound(1)
    setScore(0)
    setStreak(0)
    setBestStreak(0)
    // A brand-new session starts with no feedback at all (never visible here, so it cannot flash).
    setResult(null)
    startRound()
  }, [startRound])

  const finishSession = useCallback(() => {
    setPhase('summary')
    setHigh((prev) => {
      const next = {
        best: Math.max(prev.best, scoreRef.current),
        bestStreak: Math.max(prev.bestStreak, bestStreakRef.current),
      }
      if (next.best !== prev.best || next.bestStreak !== prev.bestStreak) {
        try { localStorage.setItem(HIGH_KEY, JSON.stringify(next)) } catch { /* storage may be full */ }
      }
      return next
    })
  }, [])

  // Open: pause any playback and deal a fresh session. Close: release the snippet audio.
  useEffect(() => {
    if (open && !wasOpen.current) {
      usePlayer.getState().pause()
      startSession()
    }
    if (!open) stopSnippet(true)
    wasOpen.current = open
  }, [open, startSession, stopSnippet])

  // Release the snippet element on unmount.
  useEffect(() => () => stopSnippet(true), [stopSnippet])

  // After a guess, hold on the reveal for a beat, then advance.
  useEffect(() => {
    if (!open || phase !== 'revealed') return
    const id = window.setTimeout(() => {
      if (round >= ROUNDS) {
        finishSession()
      } else {
        setRound((r) => r + 1)
        startRound(targetRef.current?.id)
      }
    }, REVEAL_MS)
    return () => window.clearTimeout(id)
  }, [open, phase, round, startRound, finishSession])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  const guess = useCallback((id: string) => {
    if (phase !== 'playing' || !target) return
    const correct = id === target.id
    setPicked(id)
    // Lock the outcome to the track that was on screen when the guess was made, so the feedback
    // can never be re-derived from the incoming next-round target.
    setResult({ correct, name: target.title })
    setPhase('revealed')
    stopSnippet()
    if (correct) {
      const next = streakRef.current + 1
      setScore((s) => s + 1)
      setStreak(next)
      setBestStreak((b) => Math.max(b, next))
    } else {
      setStreak(0)
    }
  }, [phase, target, stopSnippet])

  const playThisTrack = useCallback(() => {
    const track = targetRef.current
    if (!track) return
    const tracks = useLibrary.getState().tracks
    const index = tracks.findIndex((t) => t.id === track.id)
    usePlayer.getState().playQueue(tracks, index >= 0 ? index : 0, LIBRARY_CONTEXT)
    close()
  }, [close])

  const revealed = phase === 'revealed'
  const summary = phase === 'summary'

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('game.title')}
      inert={!open}
      className={`fixed inset-0 z-[70] grid place-items-center p-4 ${open ? '' : 'pointer-events-none'}`}
    >
      <div
        onClick={close}
        aria-hidden="true"
        className={`absolute inset-0 bg-black/70 backdrop-blur-sm transition-opacity duration-300 motion-reduce:transition-none ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
      />

      <div
        className={`hairline relative z-10 flex max-h-[92dvh] w-full max-w-md flex-col overflow-y-auto rounded-md bg-raised p-4 shadow-float transition-all duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
          open ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
        }`}
      >
        {/* Header */}
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-medium uppercase tracking-wider text-fg">
            <GamepadIcon size={18} className="text-accent" />
            {t('game.title')}
          </h2>
          <button
            type="button"
            aria-label={t('action.close')}
            title={t('action.close')}
            onClick={close}
            className="grid h-8 w-8 place-items-center rounded-sm text-dim transition-colors hover:bg-raised-2 hover:text-fg"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        {summary ? (
          <div className="flex flex-col items-center gap-4 py-4 text-center">
            <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-accent">{t('game.summary.title')}</p>
            <p className="tnum text-4xl font-semibold text-fg">
              {score}
              <span className="text-xl text-dim"> / {ROUNDS}</span>
            </p>
            <p className="text-sm text-dim">{t('game.summary.score', { score, total: ROUNDS })}</p>
            <div className="flex gap-6 text-xs text-dim">
              <span>{t('game.summary.streak', { n: bestStreak })}</span>
              <span>{t('game.summary.high', { n: high.best })}</span>
            </div>
            <div className="mt-2 flex w-full flex-col gap-2">
              <button
                type="button"
                onClick={startSession}
                className="h-11 w-full rounded-sm bg-accent text-sm font-medium text-on-accent transition-opacity hover:opacity-90"
              >
                {t('game.playAgain')}
              </button>
              <button
                type="button"
                onClick={playThisTrack}
                className="hairline flex h-11 w-full items-center justify-center gap-2 rounded-sm text-sm text-fg transition-colors hover:bg-raised-2"
              >
                <PlayIcon size={14} />
                {t('game.playThis')}
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Score strip */}
            <div className="mb-3 flex items-center justify-between font-mono text-[11px] uppercase tracking-[0.14em] text-dim">
              <span>{t('game.round', { n: round, total: ROUNDS })}</span>
              <span className="flex gap-3">
                <span>
                  {t('game.score')} <span className="text-fg">{score}</span>
                </span>
                <span>
                  {t('game.streak')} <span className={streak > 0 ? 'text-accent' : 'text-fg'}>{streak}</span>
                </span>
                <span>
                  {t('game.best')} <span className="text-fg">{high.best}</span>
                </span>
              </span>
            </div>

            {/* Snippet: countdown ring wrapping a hidden cover disc */}
            <div className="relative mx-auto mb-3 grid h-28 w-28 place-items-center">
              <CountdownRing token={ringToken} size={112} />
              <div className="hairline grid h-24 w-24 place-items-center rounded-full bg-raised-2 text-dim">
                <GamepadIcon size={36} />
              </div>
            </div>

            <button
              type="button"
              onClick={() => target && void playSnippet(target)}
              className="mx-auto mb-3 flex items-center gap-2 rounded-full border border-line px-4 py-1.5 text-xs text-dim transition-colors hover:border-accent/40 hover:text-accent"
            >
              <ResetIcon size={13} />
              {t('game.replay')}
            </button>

            <p className="mb-2 text-center text-sm text-fg">{t('game.which')}</p>

            {/* Options */}
            <div className="flex flex-col gap-1.5">
              {options.map((option) => {
                const isTarget = revealed && option.id === target?.id
                const isWrongPick = revealed && option.id === picked && option.id !== target?.id
                const tone = isTarget
                  ? 'border-green-500/60 bg-green-500/10'
                  : isWrongPick
                    ? 'border-red-500/60 bg-red-500/10'
                    : 'border-line bg-raised-2/40 hover:bg-raised-2'
                return (
                  <button
                    key={option.id}
                    type="button"
                    disabled={revealed}
                    onClick={() => guess(option.id)}
                    className={`flex w-full items-center gap-3 rounded-sm border px-3 py-2 text-left transition-all duration-300 motion-reduce:transition-none disabled:cursor-default ${
                      revealed && !isTarget && !isWrongPick ? 'opacity-50' : ''
                    } ${tone}`}
                  >
                    {revealed ? (
                      <Artwork track={option} className="h-9 w-9 shrink-0" />
                    ) : (
                      <span className="hairline grid h-9 w-9 shrink-0 place-items-center rounded-sm bg-raised text-dim">
                        <GamepadIcon size={16} />
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className={`block truncate text-sm ${isTarget ? 'text-green-400' : 'text-fg'}`}>
                        {option.title}
                      </span>
                      <span className="block truncate text-xs text-dim">{option.artist}</span>
                    </span>
                    {isTarget && <CheckIcon size={16} className="shrink-0 text-green-400" />}
                    {isWrongPick && <CloseIcon size={16} className="shrink-0 text-red-400" />}
                  </button>
                )
              })}
            </div>

            {/* Feedback */}
            <p
              className={`mt-2 h-5 text-center text-sm transition-opacity duration-200 ${
                revealed && result ? 'opacity-100' : 'opacity-0'
              } ${result?.correct ? 'text-green-400' : 'text-red-400'}`}
            >
              {result?.correct
                ? t('game.correct')
                : t('game.wrong', { name: result?.name ?? '' })}
            </p>
          </>
        )}
      </div>

      <audio ref={audioRef} preload="auto" hidden />
    </div>
  )
}
