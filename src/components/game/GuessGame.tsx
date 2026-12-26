import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { randomIndex, shuffled } from '@/audio/queue'
import { CloseIcon, PlayIcon } from '@/components/icons'
import { CheckIcon, GamepadIcon, ResetIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import type { QueueContext, Track } from '@/data/types'
import { useT } from '@/lib/i18n'
import { isGeneratedCover } from '@/services/defaultCovers'
import { trackMeta, useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useUi } from '@/store/ui'

const ROUNDS = 10
/** Snippet length, counted in real playback time once the needle drops on the start point. */
const SNIPPET_S = 4
const REVEAL_MS = 1500
const HIGH_KEY = 'monolith:guessGame'
const LIBRARY_CONTEXT: QueueContext = { type: 'library' }
/** How long to wait for `loadedmetadata` before treating the track as unplayable. */
const METADATA_TIMEOUT_MS = 5000
/**
 * A hidden tab throttles `requestAnimationFrame`, so the audio-time stop would never fire; this
 * wall-clock net guarantees the snippet still ends even then.
 */
const SNIPPET_SAFETY_MS = (SNIPPET_S + 4) * 1000
/** Consecutive dead tracks tolerated before giving up, so a broken library cannot loop forever. */
const MAX_FALLBACKS = 6
/** The snippet window, as a fraction of the track, leaving at least `MIN_REMAINING_S` after it. */
const START_FRACTION = 0.15
const END_FRACTION = 0.7
const MIN_REMAINING_S = 10

/** Ring geometry, shared so the parent can drive the dash offset from real playback progress. */
const RING_SIZE = 112
const RING_STROKE = 4
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2 - 1
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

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

/**
 * A random point to drop the needle on, so a round never gives the answer away with the opening bars:
 * somewhere 15%–70% in, clamped to leave at least 10s of track after it (short previews land
 * proportionally earlier). Returns 0 when the track is too short to seek into meaningfully.
 */
function snippetStart(duration: number): number {
  if (!Number.isFinite(duration) || duration <= 0) return 0
  const min = duration * START_FRACTION
  const max = Math.min(duration * END_FRACTION, duration - MIN_REMAINING_S)
  // A short preview can push the window past the end; clamp to whatever the track actually has.
  const floor = Math.max(0, Math.min(min, duration - SNIPPET_S))
  if (max <= floor) return floor
  return floor + Math.random() * (max - floor)
}

/** Resolve once the element knows its duration, or fail fast on error / timeout. */
function waitForMetadata(el: HTMLAudioElement, timeout = METADATA_TIMEOUT_MS): Promise<boolean> {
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

/**
 * One target plus three decoys. The target is drawn from tracks not yet asked this session, so a
 * 10-round game never repeats a question while the library holds 10+ tracks; below that the pool
 * simply wraps, still skipping the track just played so it never repeats back to back.
 */
function buildRound(
  tracks: Track[],
  used: ReadonlySet<string>,
  excludeId?: string,
): { target: Track; options: Track[] } {
  const fresh = tracks.filter((t) => !used.has(t.id))
  const wrap = tracks.filter((t) => t.id !== excludeId)
  const source = fresh.length > 0 ? fresh : wrap.length > 0 ? wrap : tracks
  const target = source[randomIndex(source.length)] ?? tracks[0]
  // Decoys stay as varied as the target: unused tracks first, then the already-asked ones, so the
  // four options never feel like the same handful of names.
  const others = tracks.filter((t) => t.id !== target.id)
  const decoys = [
    ...shuffled(others.filter((t) => !used.has(t.id))),
    ...shuffled(others.filter((t) => used.has(t.id))),
  ].slice(0, 3)
  return { target, options: shuffled([target, ...decoys]) }
}

/**
 * Warm the browser's image cache for a round's option covers while the reveal pause is on screen,
 * so the four thumbnails paint instantly instead of popping in as the new round starts.
 */
function preloadCovers(round: { target: Track; options: Track[] }) {
  for (const track of round.options) {
    const { artwork } = trackMeta(track)
    // A built-in generated cover is an inline data URL, already resolved at render; nothing to fetch.
    if (!artwork || isGeneratedCover(artwork)) continue
    const img = new Image()
    img.src = artwork
  }
}

/**
 * Presentational ring around the hidden disc. Its dash offset is written imperatively by the parent
 * from the audio's real `currentTime`, so it stalls while the track buffers instead of desyncing.
 */
function CountdownRing({ circleRef }: { circleRef: RefObject<SVGCircleElement | null> }) {
  return (
    <svg
      viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full -rotate-90"
    >
      <circle cx="50%" cy="50%" r={RING_RADIUS} fill="none" stroke="var(--color-line-strong)" strokeWidth={RING_STROKE} />
      <circle
        ref={circleRef}
        cx="50%"
        cy="50%"
        r={RING_RADIUS}
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth={RING_STROKE}
        strokeLinecap="round"
        strokeDasharray={RING_CIRCUMFERENCE}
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
  // True when the browser blocked autoplay: the round is armed and waiting for a user tap.
  const [needsTap, setNeedsTap] = useState(false)

  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(open, dialogRef)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const ringRef = useRef<SVGCircleElement | null>(null)
  const rafRef = useRef(0)
  const stopTimer = useRef(0)
  // Removes the per-attempt audio listeners the instant the snippet stops (AbortController handle).
  const listenersRef = useRef<AbortController | null>(null)
  // Bumped by every `stopSnippet`, so an in-flight snippet can never resume once cancelled.
  const playSeq = useRef(0)
  const wasOpen = useRef(false)
  // The next round dealt the moment a guess lands, so its audio/covers can be warmed during the
  // reveal pause; consumed when the round advances to make the switch instant.
  const pendingRef = useRef<{ target: Track; options: Track[] } | null>(null)
  // Track ids already asked this session, so a 10-round game never repeats a question while the
  // library is big enough to avoid it.
  const usedRef = useRef<Set<string>>(new Set())
  // The source currently sitting in the <audio> element, so a primed round is never fetched twice.
  const primedSrc = useRef<string | null>(null)
  // Where this snippet started, so progress = `currentTime - snippetStart`.
  const snippetStartRef = useRef(0)
  // Consecutive unplayable tracks; reset as soon as one loads, so a broken song is skipped silently.
  const failRef = useRef(0)
  // Refs mirror the latest state so handlers/effects never read stale closures.
  const targetRef = useRef<Track | null>(null)
  const roundRef = useRef(1)
  const streakRef = useRef(0)
  const bestStreakRef = useRef(0)
  const scoreRef = useRef(0)
  // Always the latest `startRound`, so the audio-error listener can recover without a stale closure.
  const startRoundRef = useRef<() => void>(() => {})

  useEffect(() => { targetRef.current = target }, [target])
  useEffect(() => { roundRef.current = round }, [round])
  useEffect(() => { streakRef.current = streak }, [streak])
  useEffect(() => { bestStreakRef.current = bestStreak }, [bestStreak])
  useEffect(() => { scoreRef.current = score }, [score])

  // Stop the snippet: pause, rewind, drop its listeners, and (optionally) release the source. This
  // is the single choke point that guarantees no two snippets ever overlap or leave a frozen ring.
  const stopSnippet = useCallback((release = false) => {
    // Cancel any in-flight playSnippet: its awaits re-check this token and bail, so a snippet that
    // was stopped mid-load can never resume and bleed into the next round.
    playSeq.current += 1
    listenersRef.current?.abort()
    listenersRef.current = null
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
    }
    const el = audioRef.current
    if (el) {
      el.pause()
      try { el.currentTime = 0 } catch { /* not seekable yet */ }
      if (release) {
        el.removeAttribute('src')
        primedSrc.current = null
        try { el.load() } catch { /* element may already be torn down */ }
      }
    }
    if (stopTimer.current) {
      window.clearTimeout(stopTimer.current)
      stopTimer.current = 0
    }
  }, [])

  const resetRing = useCallback(() => {
    if (ringRef.current) ringRef.current.style.strokeDashoffset = '0'
  }, [])

  // Drive the ring from the element's own clock: a buffering track stalls the ring instead of
  // desyncing it, and the snippet ends at 4s of real audio rather than 4s of wall-clock time.
  const startRing = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    const tick = () => {
      const el = audioRef.current
      if (!el) return
      const elapsed = el.currentTime - snippetStartRef.current
      const progress = Math.max(0, Math.min(1, elapsed / SNIPPET_S))
      if (ringRef.current) ringRef.current.style.strokeDashoffset = String(progress * RING_CIRCUMFERENCE)
      if (progress >= 1 || el.ended) {
        stopSnippet()
        return
      }
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [stopSnippet])

  // A track with no playable stream/duration: count the miss and deal another round, unless the
  // library is dead all the way through — then just stop cleanly.
  const recover = useCallback(() => {
    failRef.current += 1
    if (failRef.current > MAX_FALLBACKS) {
      stopSnippet()
      return
    }
    startRoundRef.current()
  }, [stopSnippet])

  // Start (or resume) the snippet's audio and, on success, kick off the ring + safety stop.
  const beginPlayback = useCallback(async (seq: number) => {
    const el = audioRef.current
    if (!el) return
    try {
      await el.play()
    } catch (err) {
      if (seq !== playSeq.current) return
      // Autoplay policy blocked us: arm the round and let the user start it with a tap.
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        setNeedsTap(true)
        return
      }
      recover()
      return
    }
    if (seq !== playSeq.current) return
    setNeedsTap(false)
    startRing()
    stopTimer.current = window.setTimeout(() => stopSnippet(), SNIPPET_SAFETY_MS)
  }, [recover, startRing, stopSnippet])

  const playSnippet = useCallback(async (track: Track) => {
    const el = audioRef.current
    if (!el) return
    stopSnippet()
    // A fresh attempt is never waiting on a tap; the flag is re-armed only if `play()` is refused.
    setNeedsTap(false)
    // Captured after the reset above: if anything stops the snippet again (a guess, a new round,
    // closing the sheet) this token goes stale and the awaits below bail instead of resuming.
    const seq = playSeq.current
    // Reuse the element's source when it was already primed for this track (the next round is
    // pre-loaded during the reveal pause), so playback starts at once instead of re-fetching.
    if (primedSrc.current !== track.src) {
      primedSrc.current = track.src
      el.src = track.src
      el.load()
    } else if (el.error) {
      // The primed source already failed while it sat idle — skip it without a metadata timeout.
      recover()
      return
    }
    // Tie these listeners to this attempt; `stopSnippet` aborts them so they never fire for a later
    // round (which is exactly what used to leak an old track's error into the new one).
    const controller = new AbortController()
    listenersRef.current = controller
    el.addEventListener('error', () => { if (seq === playSeq.current) recover() }, { signal: controller.signal })
    // Wait for metadata before seeking — setting `currentTime` earlier is ignored and froze the round.
    if (el.readyState < 1) {
      if (!(await waitForMetadata(el))) {
        if (seq === playSeq.current) recover()
        return
      }
    }
    if (seq !== playSeq.current) return
    const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : (track.duration ?? 0)
    if (!Number.isFinite(duration) || duration <= 0) {
      recover()
      return
    }
    // A real, seekable track: clear the miss counter and drop the needle on a random phrase.
    failRef.current = 0
    snippetStartRef.current = snippetStart(duration)
    resetRing()
    try { el.currentTime = snippetStartRef.current } catch { /* not seekable yet */ }
    if (seq !== playSeq.current) return
    await beginPlayback(seq)
  }, [beginPlayback, recover, resetRing, stopSnippet])

  const startRound = useCallback((pending?: { target: Track; options: Track[] }) => {
    if (!open) return
    const tracks = useLibrary.getState().tracks
    if (tracks.length < 4) return
    // A round dealt during the previous reveal pause is reused as-is; otherwise deal a fresh one,
    // never re-asking a track already heard this session (unless the library has run dry).
    const next = pending ?? buildRound(tracks, usedRef.current, targetRef.current?.id)
    usedRef.current.add(next.target.id)
    setTarget(next.target)
    setOptions(next.options)
    setPicked(null)
    // `result` is deliberately NOT reset here: it stays on the previous round's locked-in outcome
    // so the feedback paragraph keeps its original text/colour while it fades out. Nulling it would
    // swap the copy to the "wrong" branch mid-fade, which is exactly the red flash we are fixing.
    setPhase('playing')
    void playSnippet(next.target)
  }, [open, playSnippet])

  useEffect(() => { startRoundRef.current = startRound }, [startRound])

  const startSession = useCallback(() => {
    setRound(1)
    setScore(0)
    setStreak(0)
    setBestStreak(0)
    // A brand-new session starts with no feedback at all (never visible here, so it cannot flash).
    setResult(null)
    pendingRef.current = null
    usedRef.current = new Set()
    failRef.current = 0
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

  // Open: pause the main player (so two streams never fight) and deal a fresh session.
  // Close: release the snippet audio entirely.
  useEffect(() => {
    if (open && !wasOpen.current) {
      usePlayer.getState().pause()
      startSession()
    }
    if (!open) {
      stopSnippet(true)
      pendingRef.current = null
    }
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
        // Round already dealt (and its audio warmed) when the guess landed in `guess()`.
        const pending = pendingRef.current
        pendingRef.current = null
        startRound(pending ?? undefined)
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
    // Pre-deal the next round and warm its snippet audio + option covers during the reveal pause,
    // so advancing to it is instant. Skipped on the final round, which leads to the summary.
    if (roundRef.current < ROUNDS) {
      const tracks = useLibrary.getState().tracks
      if (tracks.length >= 4) {
        const next = buildRound(tracks, usedRef.current, target.id)
        pendingRef.current = next
        preloadCovers(next)
        const el = audioRef.current
        if (el) {
          primedSrc.current = next.target.src
          el.src = next.target.src
          try { el.load() } catch { /* element may already be torn down */ }
        }
      }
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
      ref={dialogRef}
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
        className={`backdrop-glass hairline relative z-10 flex max-h-[92dvh] w-full max-w-md flex-col overflow-y-auto rounded-md bg-raised p-4 shadow-float transition-all duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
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

            {/* Snippet: progress ring wrapping a hidden cover disc */}
            <div className="relative mx-auto mb-3 grid h-28 w-28 place-items-center">
              <CountdownRing circleRef={ringRef} />
              <div className="hairline grid h-24 w-24 place-items-center rounded-full bg-raised-2 text-dim">
                <GamepadIcon size={36} />
              </div>
              {needsTap && (
                <button
                  type="button"
                  onClick={() => void beginPlayback(playSeq.current)}
                  className="absolute inset-0 grid place-items-center rounded-full bg-base/75 backdrop-blur-sm transition-colors hover:text-accent"
                >
                  <span className="flex flex-col items-center gap-1 text-[11px] font-medium uppercase tracking-wider text-accent">
                    <PlayIcon size={22} />
                    {t('game.tapToPlay')}
                  </span>
                </button>
              )}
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
                    <Artwork track={option} className="h-9 w-9 shrink-0" />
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
