import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import { Link } from 'react-router-dom'
import { ChevronRightIcon, CloseIcon, PlayIcon } from '@/components/icons'
import { DownloadIcon, ShareIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import { canvasToPngBlob, downloadBlob, loadArtwork, shareCardFile } from '@/components/share/lyricsCard'
import { CoverArt } from '@/components/ui/CoverArt'
import { useArtistImage } from '@/hooks/useArtistImage'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'
import { useArtworkPalette } from '@/hooks/useArtworkPalette'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useSwipe } from '@/hooks/useSwipe'
import { artistHref } from '@/lib/artists'
import { tCount, useT, type Translator } from '@/lib/i18n'
import { buildRecap, formatMonthName, markRecapSeen, type RecapTarget, type RecapTrack } from '@/lib/recap'
import { renderRecapCard } from '@/lib/recapCard'
import { resolveArtwork } from '@/services/defaultCovers'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useSettings } from '@/store/settings'
import { useStats } from '@/store/stats'
import type { Track } from '@/data/types'

/** How long each slide stays on screen before the story advances (ms). */
const SLIDE_DURATIONS = [5200, 6800, 7200, 7200, 9000]
const SLIDE_COUNT = SLIDE_DURATIONS.length
/** Equalizer bar heights (percent), for the intro slide. */
const EQ_BARS = [38, 78, 56, 96, 68, 100, 52, 84, 44]

/** Animate a number from 0 to `target`; jumps straight to the value when motion is reduced. */
function useCountUp(target: number, duration = 1200): number {
  const [value, setValue] = useState(0)
  useEffect(() => {
    const reduce =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    const start = performance.now()
    const tick = (now: number) => {
      if (reduce || target <= 0) {
        setValue(target)
        return
      }
      const p = Math.min(1, (now - start) / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      setValue(Math.round(target * eased))
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [target, duration])
  return value
}

/** Stable hue from the artist name, so the monogram colour never jumps between renders. */
function hueFrom(value: string): number {
  let hash = 0
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) | 0
  return Math.abs(hash) % 360
}

/** Up to two clean initials for the monogram fallback. */
function monogram(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((word) => word.match(/\p{L}/u)?.[0] ?? '')
    .filter(Boolean)
  if (words.length === 0) return '♪'
  return (words[0] + (words[1] ?? '')).toLocaleUpperCase()
}

/** Verified artist portrait (manual override → catalog portrait) with a clean monogram fallback. */
function ArtistPortrait({ name, className = '' }: { name: string; className?: string }) {
  const { src, onError } = useArtistImage(name)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const show = Boolean(src && src !== failedSrc)
  if (show && src) {
    return (
      <img
        src={imageSrc(src)}
        alt=""
        draggable={false}
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={(event) => {
          if (isProxyFailure(event.currentTarget, src)) {
            setFailedSrc(src)
            onError()
          }
        }}
        onError={() => {
          setFailedSrc(src)
          onError()
        }}
        className={`object-cover object-[center_20%] ${className}`}
      />
    )
  }
  const hue = hueFrom(name)
  return (
    <span
      aria-hidden="true"
      className={`grid place-items-center font-semibold tracking-tight text-white/95 ${className}`}
      style={{ backgroundImage: `linear-gradient(135deg, hsl(${hue} 46% 34%), hsl(${(hue + 38) % 360} 42% 16%))` }}
    >
      {monogram(name)}
    </span>
  )
}

/** Dynamic slide backdrop: accent + cover-palette light pools, no blur filters (cheap on phones). */
function slideBackground(accent: string, colors: string[], variant: number): CSSProperties {
  const first = variant % 2 === 0 ? accent : colors[variant % colors.length] ?? accent
  const second = colors[(variant + 1) % colors.length] ?? accent
  return {
    backgroundColor: '#0A0A0D',
    backgroundImage: [
      `radial-gradient(120% 90% at 12% 0%, color-mix(in srgb, ${first} 42%, transparent) 0%, transparent 62%)`,
      `radial-gradient(105% 85% at 96% 100%, color-mix(in srgb, ${second} 32%, transparent) 0%, transparent 58%)`,
      'linear-gradient(160deg, #121217 0%, #09090C 55%, #050507 100%)',
    ].join(', '),
  }
}

interface SlideProps {
  t: Translator
  recap: ReturnType<typeof buildRecap>
  periodTitle: string
  accent: string
  colors: string[]
  tracksById: Record<string, Track>
  onClose: () => void
  onPlay: (id: string) => void
}

function Kicker({ children }: { children: ReactNode }) {
  return (
    <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.22em] text-white/65">{children}</p>
  )
}

function IntroSlide({ t, recap, periodTitle }: SlideProps) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 text-center">
      <Kicker>{t(recap.kind === 'month' ? 'stats.recap.kickerMonth' : 'stats.recap.kickerYear')}</Kicker>
      <div aria-hidden="true" className="flex h-16 items-end gap-1.5">
        {EQ_BARS.map((height, i) => (
          <span
            key={i}
            className="recap-eq-bar w-1.5 rounded-full bg-white/85"
            style={{
              height: `${height}%`,
              animationDelay: `${i * -0.17}s`,
              animationDuration: `${0.8 + (i % 3) * 0.2}s`,
            }}
          />
        ))}
      </div>
      <h2 className="max-w-[16rem] text-balance text-4xl font-bold leading-tight sm:max-w-sm sm:text-5xl">
        {periodTitle}
      </h2>
      <p className="max-w-xs text-sm leading-relaxed text-white/70">{t('stats.recap.introSubtitle')}</p>
    </div>
  )
}

function TotalSlide({ t, recap }: SlideProps) {
  const minutes = Math.round(recap.period.seconds / 60)
  const shownMinutes = useCountUp(minutes, 1400)
  const shownPlays = useCountUp(recap.period.plays, 1400)
  const hours = Math.floor(shownMinutes / 60)
  const mins = shownMinutes % 60
  const avgMinutes = recap.period.seconds > 0 ? Math.max(1, Math.round(minutes / Math.max(1, recap.dayCount))) : 0
  return (
    <div className="flex h-full flex-col justify-center gap-7">
      <Kicker>{t('stats.recap.timeTitle')}</Kicker>
      <div>
        <p className="tnum text-5xl font-bold leading-none sm:text-6xl">
          {t('stats.timeValue', { h: hours, m: mins })}
        </p>
        <p className="mt-3 text-sm text-white/70">{t('stats.recap.avgPerDay', { m: avgMinutes })}</p>
      </div>
      <div aria-hidden="true" className="h-px w-full bg-white/10" />
      <div>
        <Kicker>{t('stats.recap.playsTitle')}</Kicker>
        <p className="tnum mt-2 text-5xl font-bold leading-none sm:text-6xl">{shownPlays}</p>
        <p className="mt-3 text-sm text-white/70">
          {t('stats.recap.avgTracks', { n: Math.round(recap.period.plays / Math.max(1, recap.dayCount)) })}
        </p>
      </div>
    </div>
  )
}

function TopTrackSlide({ t, recap, tracksById, onPlay }: SlideProps) {
  const top = recap.topTrack
  const plays = useCountUp(top?.plays ?? 0, 1000)
  if (!top) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <Kicker>{t('stats.recap.topTrackKicker')}</Kicker>
        <p className="text-sm text-white/70">{t('stats.recap.emptySlide')}</p>
      </div>
    )
  }
  const track = tracksById[top.id]
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
      <div className="w-full max-w-[15rem] overflow-hidden rounded-3xl shadow-[0_26px_60px_-22px_rgba(0,0,0,0.85)] ring-1 ring-white/10 sm:max-w-[17rem]">
        {track ? (
          <Artwork track={track} className="aspect-square w-full" />
        ) : (
          <CoverArt seed={`${top.title}|${top.artist}`} className="aspect-square w-full" />
        )}
      </div>
      <Kicker>{t('stats.recap.topTrackKicker')}</Kicker>
      <h2 className="max-w-[18rem] text-balance text-2xl font-bold leading-snug sm:text-3xl">{top.title}</h2>
      <p className="max-w-[18rem] truncate text-sm text-white/70">{top.artist}</p>
      <p className="tnum font-mono text-xs text-white/60">{tCount('count.play', plays)}</p>
      {track && (
        <button
          type="button"
          onClick={() => onPlay(top.id)}
          className="mt-1 inline-flex h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-semibold text-black transition-transform duration-150 hover:brightness-95 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black motion-reduce:transition-none"
        >
          <PlayIcon size={16} />
          {t('stats.recap.listen')}
        </button>
      )}
    </div>
  )
}

function ArtistTrackRow({
  track,
  rank,
  t,
  tracksById,
  onPlay,
}: {
  track: RecapTrack
  rank: number
  t: Translator
  tracksById: Record<string, Track>
  onPlay: (id: string) => void
}) {
  const playable = Boolean(tracksById[track.id])
  const content = (
    <>
      <span className="tnum w-4 shrink-0 font-mono text-[11px] text-white/50">{rank}</span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-sm text-white">{track.title}</span>
        <span className="block truncate text-xs text-white/55">{tCount('count.play', track.plays)}</span>
      </span>
      {playable && (
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/15 text-white">
          <PlayIcon size={13} />
        </span>
      )}
    </>
  )
  if (!playable) {
    return <li className="flex items-center gap-3 rounded-xl px-2 py-1.5">{content}</li>
  }
  return (
    <li>
      <button
        type="button"
        onClick={() => onPlay(track.id)}
        aria-label={t('stats.playTrack', { title: track.title })}
        className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
      >
        {content}
      </button>
    </li>
  )
}

function TopArtistSlide({ t, recap, periodTitle, tracksById, onPlay, onClose }: SlideProps) {
  const top = recap.topArtist
  if (!top) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <Kicker>{t('stats.recap.topArtistKicker')}</Kicker>
        <p className="text-sm text-white/70">{t('stats.recap.emptySlide')}</p>
      </div>
    )
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
      <div className="h-36 w-36 overflow-hidden rounded-full shadow-[0_22px_50px_-20px_rgba(0,0,0,0.85)] ring-1 ring-white/15 sm:h-40 sm:w-40">
        <ArtistPortrait name={top.name} className="h-full w-full text-5xl" />
      </div>
      <Kicker>{t('stats.recap.topArtistKicker')}</Kicker>
      <h2 className="max-w-[18rem] text-balance text-3xl font-bold leading-tight">{top.name}</h2>
      <p className="tnum font-mono text-xs text-white/60">{tCount('count.play', top.plays)}</p>
      <Link
        to={artistHref(top.name)}
        onClick={onClose}
        className="text-xs font-medium text-white/80 underline decoration-white/30 underline-offset-4 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
      >
        {t('stats.recap.openArtist')}
      </Link>
      {recap.topArtistTracks.length > 0 && (
        <div className="mt-2 w-full max-w-xs">
          <p className="mb-1.5 text-left font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-white/55">
            {t('stats.recap.topTracksBy', { name: top.name })}
          </p>
          <ul className="space-y-0.5 text-left">
            {recap.topArtistTracks.map((track, i) => (
              <ArtistTrackRow
                key={track.id}
                track={track}
                rank={i + 1}
                t={t}
                tracksById={tracksById}
                onPlay={onPlay}
              />
            ))}
          </ul>
        </div>
      )}
      <span className="sr-only">{periodTitle}</span>
    </div>
  )
}

function SummarySlide({
  t,
  recap,
  periodTitle,
  accent,
  coverUrl,
  tracksById,
  onClose,
}: SlideProps & { coverUrl?: string }) {
  const [busy, setBusy] = useState<'share' | 'download' | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const timeValue = t('stats.timeValue', {
    h: Math.floor(recap.period.seconds / 3600),
    m: Math.floor((recap.period.seconds % 3600) / 60),
  })
  const topArtist = recap.topArtist?.name ?? t('stats.none')
  const topTrack = recap.topTrack?.title ?? t('stats.none')
  const topTrackArtist = recap.topTrack?.artist ?? ''
  const filename = `naksosnw-recap-${recap.key}.png`
  const summaryText = `${periodTitle} — ${t('stats.recap.timeTitle')}: ${timeValue}, ${t('stats.recap.playsTitle')}: ${recap.period.plays}, ${t('stats.recap.topArtistKicker')}: ${topArtist}, ${t('stats.recap.topTrackKicker')}: ${topTrack} · naksosnw - Music`

  const buildBlob = async (): Promise<Blob | null> => {
    const cover = coverUrl ? await loadArtwork(coverUrl) : null
    const canvas = renderRecapCard({
      periodTitle,
      kicker: t(recap.kind === 'month' ? 'stats.recap.kickerMonth' : 'stats.recap.kickerYear'),
      brand: t('stats.recap.brand'),
      accent,
      timeLabel: t('stats.recap.timeTitle'),
      timeValue,
      tracksLabel: t('stats.recap.playsTitle'),
      tracksValue: String(recap.period.plays),
      topArtistLabel: t('stats.recap.topArtistKicker'),
      topArtist,
      topTrackLabel: t('stats.recap.topTrackKicker'),
      topTrack,
      topTrackArtist,
      cover,
      footer: 'naksosnw - Music',
    })
    return canvasToPngBlob(canvas)
  }

  const copySummary = async (): Promise<boolean> => {
    try {
      if (!navigator.clipboard?.writeText) return false
      await navigator.clipboard.writeText(summaryText)
      return true
    } catch {
      return false
    }
  }

  const onShare = async () => {
    if (busy) return
    setBusy('share')
    setStatus(null)
    try {
      const blob = await buildBlob()
      if (blob) {
        const result = await shareCardFile(blob, { title: periodTitle, text: summaryText, filename })
        if (result === 'shared') {
          setStatus(t('stats.recap.shared'))
          return
        }
        if (result === 'failed') return
      }
      setStatus(t((await copySummary()) ? 'stats.recap.shareCopied' : 'stats.recap.failed'))
    } catch {
      setStatus(t('stats.recap.failed'))
    } finally {
      setBusy(null)
    }
  }

  const onDownload = async () => {
    if (busy) return
    setBusy('download')
    setStatus(null)
    try {
      const blob = await buildBlob()
      if (!blob) {
        setStatus(t('stats.recap.failed'))
        return
      }
      downloadBlob(blob, filename)
      setStatus(t('stats.recap.downloaded'))
    } catch {
      setStatus(t('stats.recap.failed'))
    } finally {
      setBusy(null)
    }
  }

  const rows: { label: string; value: string; sub?: string }[] = [
    { label: t('stats.recap.timeTitle'), value: timeValue },
    { label: t('stats.recap.playsTitle'), value: String(recap.period.plays) },
    { label: t('stats.recap.topArtistKicker'), value: topArtist },
    { label: t('stats.recap.topTrackKicker'), value: topTrack, sub: topTrackArtist },
  ]

  return (
    <div className="flex h-full flex-col justify-center gap-4">
      <Kicker>{t('stats.recap.summaryKicker')}</Kicker>
      <div className="overflow-hidden rounded-3xl border border-white/12 bg-white/[0.07] p-4 shadow-[0_24px_55px_-28px_rgba(0,0,0,0.9)] sm:p-5">
        <div className="flex items-center gap-3">
          <span className="min-w-0 flex-1 text-lg font-bold leading-tight">{periodTitle}</span>
          {recap.topTrack &&
            (tracksById[recap.topTrack.id] ? (
              <span className="h-11 w-11 shrink-0 overflow-hidden rounded-xl ring-1 ring-white/15">
                <Artwork track={tracksById[recap.topTrack.id]} className="h-full w-full" />
              </span>
            ) : (
              <span className="h-11 w-11 shrink-0 overflow-hidden rounded-xl ring-1 ring-white/15">
                <CoverArt
                  seed={`${recap.topTrack.title}|${recap.topTrack.artist}`}
                  className="h-full w-full"
                />
              </span>
            ))}
        </div>
        <div aria-hidden="true" className="my-3 h-px bg-white/10" />
        <dl className="space-y-2.5">
          {rows.map((row) => (
            <div key={row.label} className="flex items-baseline justify-between gap-3">
              <dt className="shrink-0 font-mono text-[10px] uppercase tracking-[0.16em] text-white/55">
                {row.label}
              </dt>
              <dd className="min-w-0 text-right">
                <span className="tnum block truncate text-sm font-medium text-white">{row.value}</span>
                {row.sub && <span className="block truncate text-[11px] text-white/55">{row.sub}</span>}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => void onShare()}
          disabled={busy !== null}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-white px-5 text-sm font-semibold text-black transition duration-150 hover:brightness-95 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 focus-visible:ring-offset-2 focus-visible:ring-offset-black disabled:opacity-60 motion-reduce:transition-none"
        >
          <ShareIcon size={15} />
          {t('stats.recap.share')}
        </button>
        <button
          type="button"
          onClick={() => void onDownload()}
          disabled={busy !== null}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full border border-white/20 bg-white/10 px-5 text-sm font-medium text-white transition duration-150 hover:bg-white/15 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-60 motion-reduce:transition-none"
        >
          <DownloadIcon size={15} />
          {t('stats.recap.download')}
        </button>
        <p role="status" aria-live="polite" className="min-h-4 text-center text-xs text-white/70">
          {status ?? ''}
        </p>
      </div>
      <button
        type="button"
        onClick={onClose}
        className="mx-auto text-xs text-white/65 underline decoration-white/25 underline-offset-4 transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
      >
        {t('stats.recap.close')}
      </button>
    </div>
  )
}

export interface RecapModalProps {
  target: RecapTarget
  onClose: () => void
}

/**
 * Full-screen Story-style recap: five slides with animated progress bars, auto-advance, tap zones,
 * swipe, hold-to-pause, arrow keys and Escape. Works on phones and desktop.
 */
export function RecapModal({ target, onClose }: RecapModalProps) {
  const t = useT()
  const months = useStats((s) => s.months)
  const accent = useSettings((s) => s.accent)
  const language = useSettings((s) => s.language)
  const tracksById = useLibrary((s) => s.tracksById)
  const albumsById = useLibrary((s) => s.albumsById)
  const [now] = useState(() => Date.now())
  const recap = useMemo(() => buildRecap(months, target, now), [months, target, now])
  const periodTitle = useMemo(
    () =>
      recap.kind === 'month'
        ? t('stats.recap.monthTitle', {
            month: formatMonthName(recap.year, recap.month, language),
            year: recap.year,
          })
        : t('stats.recap.yearTitle', { year: recap.year }),
    [recap, language, t],
  )

  const topTrackEntity = recap.topTrack ? tracksById[recap.topTrack.id] : undefined
  const topTrackAlbum = topTrackEntity?.albumId ? albumsById[topTrackEntity.albumId] : undefined
  const coverUrl = resolveArtwork(topTrackEntity?.artwork ?? topTrackAlbum?.artwork, accent)
  const paletteSeed = recap.topTrack ? `${recap.topTrack.title}|${recap.topTrack.artist}` : recap.key
  const colors = useArtworkPalette(coverUrl, paletteSeed, accent)

  const [slide, setSlide] = useState(0)
  const [dir, setDir] = useState<'next' | 'prev'>('next')
  const [holding, setHolding] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const holdTimer = useRef<number | null>(null)
  const held = useRef(false)
  const suppressClick = useRef(false)

  useDialogFocus(true, panelRef)

  // Mark the period as seen once the recap is shown, so it does not auto-open again.
  useEffect(() => {
    markRecapSeen(target.key)
  }, [target.key])

  // Lock page scroll while the story is open.
  useEffect(() => {
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = previous
      if (holdTimer.current) window.clearTimeout(holdTimer.current)
    }
  }, [])

  const goNext = useCallback(() => {
    setDir('next')
    setSlide((i) => Math.min(i + 1, SLIDE_COUNT - 1))
  }, [])

  const goPrev = useCallback(() => {
    setDir('prev')
    setSlide((i) => Math.max(i - 1, 0))
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        goNext()
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        goPrev()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [goNext, goPrev, onClose])

  const { onTouchStart, onTouchEnd, takeSwipe } = useSwipe({
    axis: 'horizontal',
    canStart: (target) => !(target instanceof Element && target.closest('button, a')),
    onSwipe: (direction) => {
      if (direction === 'left') goNext()
      else goPrev()
    },
  })

  const endHold = () => {
    if (holdTimer.current) {
      window.clearTimeout(holdTimer.current)
      holdTimer.current = null
    }
    if (held.current) {
      held.current = false
      setHolding(false)
      suppressClick.current = true
    }
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('button, a, input, textarea')) return
    suppressClick.current = false
    held.current = false
    if (holdTimer.current) window.clearTimeout(holdTimer.current)
    holdTimer.current = window.setTimeout(() => {
      held.current = true
      setHolding(true)
    }, 180)
  }

  const onStageClick = (event: MouseEvent<HTMLDivElement>) => {
    if (takeSwipe()) return
    if ((event.target as HTMLElement).closest('button, a, input, textarea, [role="button"]')) return
    if (suppressClick.current) {
      suppressClick.current = false
      return
    }
    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    if (event.clientX - rect.left < rect.width * 0.3) goPrev()
    else goNext()
  }

  const onPlay = (id: string) => {
    const track = tracksById[id]
    if (!track) return
    usePlayer.getState().playQueue([track], 0, { type: 'library' })
    onClose()
  }

  const slideProps: SlideProps = {
    t,
    recap,
    periodTitle,
    accent,
    colors,
    tracksById,
    onClose,
    onPlay,
  }

  const renderSlide = () => {
    switch (slide) {
      case 0:
        return <IntroSlide {...slideProps} />
      case 1:
        return <TotalSlide {...slideProps} />
      case 2:
        return <TopTrackSlide {...slideProps} />
      case 3:
        return <TopArtistSlide {...slideProps} />
      default:
        return <SummarySlide {...slideProps} coverUrl={coverUrl} />
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={periodTitle}
      className={`recap-dialog fixed inset-0 z-[95] flex items-center justify-center bg-black/85 p-0 sm:p-6 ${
        holding ? 'recap-paused' : ''
      }`}
    >
      <div
        ref={panelRef}
        style={slideBackground(accent, colors, slide)}
        className="relative flex h-full w-full max-w-[30rem] flex-col overflow-hidden text-white shadow-[0_30px_90px_rgba(0,0,0,0.7)] sm:aspect-[9/15] sm:h-auto sm:max-h-[min(94vh,54rem)] sm:rounded-[1.75rem] sm:border sm:border-white/10"
      >
        {/* Lightweight floating light pools: radial gradients moved by transform only. */}
        <span
          aria-hidden="true"
          className="recap-glow pointer-events-none absolute -left-1/4 top-[-10%] h-[70%] w-[90%] rounded-full"
          style={{ background: `radial-gradient(closest-side, color-mix(in srgb, ${accent} 30%, transparent), transparent 72%)` }}
        />
        <span
          aria-hidden="true"
          className="recap-glow recap-glow-slow pointer-events-none absolute -right-1/3 bottom-[-15%] h-[75%] w-[95%] rounded-full"
          style={{ background: `radial-gradient(closest-side, color-mix(in srgb, ${colors[1] ?? accent} 26%, transparent), transparent 72%)` }}
        />

        {/* Progress bars + close button */}
        <div className="relative z-20 flex items-center gap-3 px-4 pb-2 pt-4 sm:px-6">
          <div className="flex flex-1 items-center gap-1.5" role="progressbar" aria-valuemin={1} aria-valuemax={SLIDE_COUNT} aria-valuenow={slide + 1}>
            {SLIDE_DURATIONS.map((duration, i) => (
              <span key={i} className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/20">
                {i < slide && <span className="block h-full w-full rounded-full bg-white" />}
                {i === slide && (
                  <span
                    className="recap-progress-fill block h-full w-full rounded-full bg-white"
                    style={{ '--recap-duration': `${duration}ms` } as CSSProperties}
                    onAnimationEnd={() => {
                      if (i < SLIDE_COUNT - 1) goNext()
                    }}
                  />
                )}
              </span>
            ))}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('stats.recap.close')}
            title={t('action.close')}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/15 bg-black/25 text-white/85 transition-colors hover:bg-black/45 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/75"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        {/* Story stage: tap zones, swipe, hold to pause */}
        <div
          ref={stageRef}
          className="relative z-10 flex min-h-0 flex-1 touch-pan-y select-none"
          onPointerDown={onPointerDown}
          onPointerUp={endHold}
          onPointerCancel={endHold}
          onPointerLeave={endHold}
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
          onClick={onStageClick}
        >
          <div
            key={slide}
            className={`flex min-h-0 w-full flex-col overflow-y-auto overscroll-contain px-5 pb-8 pt-2 sm:px-8 ${
              dir === 'next' ? 'recap-slide-next' : 'recap-slide-prev'
            }`}
          >
            {renderSlide()}
          </div>

          <button
            type="button"
            onClick={goPrev}
            disabled={slide === 0}
            aria-label={t('stats.recap.prev')}
            className="absolute left-2 top-1/2 z-20 hidden h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-white/12 bg-black/25 text-white/80 transition hover:bg-black/45 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-0 sm:grid"
          >
            <ChevronRightIcon size={18} className="rotate-180" />
          </button>
          <button
            type="button"
            onClick={goNext}
            disabled={slide === SLIDE_COUNT - 1}
            aria-label={t('stats.recap.next')}
            className="absolute right-2 top-1/2 z-20 hidden h-10 w-10 -translate-y-1/2 place-items-center rounded-full border border-white/12 bg-black/25 text-white/80 transition hover:bg-black/45 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-0 sm:grid"
          >
            <ChevronRightIcon size={18} />
          </button>
        </div>

        {holding && (
          <span className="pointer-events-none absolute bottom-5 left-1/2 z-30 -translate-x-1/2 rounded-full border border-white/15 bg-black/60 px-3 py-1 font-mono text-[10px] uppercase tracking-[0.18em] text-white/85">
            {t('stats.recap.paused')}
          </span>
        )}
      </div>
    </div>
  )
}
