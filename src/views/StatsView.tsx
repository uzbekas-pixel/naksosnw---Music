import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { PlayIcon } from '@/components/icons'
import { BackIcon, ResetIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import { RecapModal } from '@/components/stats/RecapModal'
import { CoverArt } from '@/components/ui/CoverArt'
import { useArtistImage } from '@/hooks/useArtistImage'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'
import { artistHref } from '@/lib/artists'
import { tCount, useT } from '@/lib/i18n'
import {
  formatRecapPeriod,
  hasSeenRecap,
  latestEndedTarget,
  sumMonths,
  type RecapArtist,
  type RecapKind,
  type RecapTarget,
  type RecapTrack,
} from '@/lib/recap'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useSettings } from '@/store/settings'
import { monthKey, useStats, type PeriodStat } from '@/store/stats'
import type { Track } from '@/data/types'

type Range = 'all' | 'month' | 'year'

const RANGES: readonly { value: Range; label: 'stats.rangeAll' | 'stats.rangeMonth' | 'stats.rangeYear' }[] = [
  { value: 'all', label: 'stats.rangeAll' },
  { value: 'month', label: 'stats.rangeMonth' },
  { value: 'year', label: 'stats.rangeYear' },
]

const EMPTY_PERIOD: PeriodStat = { seconds: 0, plays: 0, tracks: {}, artists: {} }

/** Stable hue from the artist name, so the monogram colour never jumps between renders. */
function hueFrom(value: string): number {
  let hash = 0
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) | 0
  return Math.abs(hash) % 360
}

function monogram(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((word) => word.match(/\p{L}/u)?.[0] ?? '')
    .filter(Boolean)
  if (words.length === 0) return '♪'
  return (words[0] + (words[1] ?? '')).toLocaleUpperCase()
}

/** Verified artist portrait with a clean gradient monogram fallback. */
function ArtistAvatar({ name, className = '' }: { name: string; className?: string }) {
  const { src, onError } = useArtistImage(name)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  if (src && src !== failedSrc) {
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

/** Track cover from the library when the stat still resolves, otherwise a generated cover. */
function StatArtwork({
  track,
  stat,
  className = '',
}: {
  track?: Track
  stat: RecapTrack
  className?: string
}) {
  return (
    <span className={`block shrink-0 overflow-hidden rounded-lg bg-raised-2 ${className}`}>
      {track ? (
        <Artwork track={track} className="h-full w-full" />
      ) : (
        <CoverArt seed={`${stat.title}|${stat.artist}`} className="h-full w-full" />
      )}
    </span>
  )
}

/** "naksosnw - Music Wrapped": local listening metrics with a Story-style recap. */
export function StatsView() {
  const t = useT()
  const language = useSettings((s) => s.language)
  const accent = useSettings((s) => s.accent)
  const seconds = useStats((s) => s.seconds)
  const plays = useStats((s) => s.plays)
  const tracks = useStats((s) => s.tracks)
  const artists = useStats((s) => s.artists)
  const months = useStats((s) => s.months)
  const tracksById = useLibrary((s) => s.tracksById)

  // Fixed "now" per mount, so period keys and day counts stay stable while the page is open.
  const [now] = useState(() => Date.now())
  const [range, setRange] = useState<Range>('all')
  // `null` = lifetime, `YYYY-MM` = one month, `YYYY-` = a whole year.
  const [prefix, setPrefix] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  // Auto-open the recap once when the previous month (or year) has just ended with data.
  const [recap, setRecap] = useState<RecapTarget | null>(() => {
    const ended = latestEndedTarget(months, now)
    return ended && !hasSeenRecap(ended.key) ? ended : null
  })

  const latestEnded = useMemo(() => latestEndedTarget(months, now), [months, now])
  const endedLabel = latestEnded
    ? formatRecapPeriod(latestEnded, language, t('stats.recap.yearPeriod', { year: latestEnded.year }))
    : ''

  const select = (value: Range) => {
    setRange(value)
    const year = new Date(now).getFullYear()
    setPrefix(value === 'all' ? null : value === 'month' ? monthKey(now) : `${year}-`)
  }

  // The active scope: lifetime totals, the current month, or the year summed from its months.
  const scoped = useMemo(() => {
    if (range === 'all' || !prefix) return { seconds, plays, tracks, artists }
    if (range === 'month') return months[prefix] ?? EMPTY_PERIOD
    return sumMonths(months, prefix)
  }, [range, prefix, months, seconds, plays, tracks, artists])

  const rankedTracks = useMemo<RecapTrack[]>(
    () =>
      Object.entries(scoped.tracks)
        .map(([id, stat]) => ({
          id,
          title: stat.title,
          artist: stat.artist,
          plays: stat.plays,
          lastPlayedAt: stat.lastPlayedAt,
        }))
        .sort((a, b) => b.plays - a.plays || b.lastPlayedAt - a.lastPlayedAt),
    [scoped],
  )

  const rankedArtists = useMemo<RecapArtist[]>(
    () =>
      Object.entries(scoped.artists)
        .map(([name, count]) => ({ name, plays: count }))
        .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name)),
    [scoped],
  )

  const topTrack = rankedTracks[0] ?? null
  const topArtist = rankedArtists[0] ?? null
  const topTrackEntity = topTrack ? tracksById[topTrack.id] : undefined

  const hours = Math.floor(scoped.seconds / 3600)
  const minutes = Math.floor((scoped.seconds % 3600) / 60)

  // The selected range maps to a recap kind: "This month" → month, everything else → year.
  const selectedKind: RecapKind = range === 'month' ? 'month' : 'year'

  const openCurrentRecap = () => {
    const d = new Date(now)
    const year = d.getFullYear()
    setRecap(
      selectedKind === 'month'
        ? { kind: 'month', key: monthKey(now), year, month: d.getMonth() + 1 }
        : { kind: 'year', key: String(year), year, month: 0 },
    )
  }

  const playStatTrack = (id: string) => {
    const track = tracksById[id]
    if (!track) return
    usePlayer.getState().playQueue([track], 0, { type: 'library' })
  }

  return (
    <section className="space-y-7 pb-4 pt-5">
      <div className="flex items-center gap-3">
        <Link to="/settings" aria-label={t('stats.back')} className="text-dim transition-colors hover:text-fg">
          <BackIcon size={18} />
        </Link>
        <h2 className="text-2xl font-semibold text-fg">{t('stats.title')}</h2>
      </div>

      <div className="space-y-3">
        <p className="text-sm text-dim">{t('stats.subtitle')}</p>
        <div className="hairline flex items-center gap-1 rounded-full bg-raised p-1">
          {RANGES.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={range === value}
              onClick={() => select(value)}
              className={`flex-1 truncate rounded-full px-3 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                range === value
                  ? 'bg-raised-2 font-medium text-accent ring-1 ring-fg/10'
                  : 'text-dim hover:text-fg'
              }`}
            >
              {t(label)}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={openCurrentRecap}
          className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-on-accent shadow-[0_12px_30px_-14px_var(--color-accent)] transition duration-150 hover:brightness-110 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
        >
          <PlayIcon size={15} />
          {t(selectedKind === 'month' ? 'stats.recap.watchMonth' : 'stats.recap.watchYear')}
        </button>
      </div>

      {latestEnded && (
        <div
          className="hairline relative overflow-hidden rounded-2xl bg-raised p-4 sm:p-5"
          style={{
            backgroundImage: `radial-gradient(120% 160% at 0% 0%, color-mix(in srgb, ${accent} 16%, transparent), transparent 62%)`,
          }}
        >
          <div className="relative flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.2em] text-accent">
                {t('stats.recap.kickerMonth')}
              </p>
              <p className="mt-1 text-sm font-medium text-fg sm:text-base">
                {t('stats.recap.bannerTitle', { period: endedLabel })}
              </p>
              <p className="mt-0.5 text-xs text-dim">{t('stats.recap.bannerHint')}</p>
            </div>
            <button
              type="button"
              onClick={() => setRecap(latestEnded)}
              className="inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-full border border-accent/60 bg-accent/15 px-4 text-sm font-medium text-accent transition-colors hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              <PlayIcon size={13} />
              {t('stats.recap.watch')}
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div
          className="hairline relative overflow-hidden rounded-2xl bg-raised p-4 transition-colors duration-200 hover:bg-raised-2"
          style={{
            backgroundImage: `radial-gradient(110% 120% at 100% 0%, color-mix(in srgb, ${accent} 12%, transparent), transparent 60%)`,
          }}
        >
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{t('stats.listeningTime')}</p>
          <p className="tnum mt-2 text-2xl font-semibold text-fg sm:text-3xl">
            {t('stats.timeValue', { h: hours, m: minutes })}
          </p>
        </div>
        <div className="hairline rounded-2xl bg-raised p-4 transition-colors duration-200 hover:bg-raised-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{t('stats.tracksPlayed')}</p>
          <p className="tnum mt-2 text-2xl font-semibold text-fg sm:text-3xl">{scoped.plays}</p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {/* Top track hero */}
        <div className="hairline rounded-2xl bg-raised p-4 transition-colors duration-200 hover:bg-raised-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{t('stats.mostPlayed')}</p>
          {topTrack ? (
            <div className="mt-3 flex items-center gap-4">
              <StatArtwork track={topTrackEntity} stat={topTrack} className="h-20 w-20 sm:h-24 sm:w-24" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-semibold text-fg">{topTrack.title}</p>
                <p className="truncate text-sm text-dim">{topTrack.artist}</p>
                <p className="tnum mt-1.5 font-mono text-[11px] text-dim">{tCount('count.play', topTrack.plays)}</p>
              </div>
              {topTrackEntity && (
                <button
                  type="button"
                  onClick={() => playStatTrack(topTrack.id)}
                  aria-label={t('stats.playTrack', { title: topTrack.title })}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent text-on-accent shadow-[0_8px_20px_-8px_var(--color-accent)] transition duration-150 hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
                >
                  <PlayIcon size={15} />
                </button>
              )}
            </div>
          ) : (
            <p className="mt-3 text-sm text-dim">{t('stats.none')}</p>
          )}
        </div>

        {/* Top artist hero */}
        <div className="hairline rounded-2xl bg-raised p-4 transition-colors duration-200 hover:bg-raised-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{t('stats.topArtist')}</p>
          {topArtist ? (
            <Link
              to={artistHref(topArtist.name)}
              className="group mt-3 flex items-center gap-4 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
            >
              <span className="h-20 w-20 shrink-0 overflow-hidden rounded-full bg-raised-2 text-2xl ring-1 ring-line sm:h-24 sm:w-24">
                <ArtistAvatar name={topArtist.name} className="h-full w-full" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-semibold text-fg transition-colors group-hover:text-accent">
                  {topArtist.name}
                </span>
                <span className="tnum mt-1 block font-mono text-[11px] text-dim">
                  {tCount('count.play', topArtist.plays)}
                </span>
                <span className="mt-1.5 block text-xs text-accent">{t('stats.openArtist')}</span>
              </span>
            </Link>
          ) : (
            <p className="mt-3 text-sm text-dim">{t('stats.none')}</p>
          )}
        </div>
      </div>

      {/* Mini rankings: Top 5 tracks and Top 5 artists */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section aria-label={t('stats.topTracksTitle')}>
          <h3 className="mb-2 text-sm font-medium text-fg">{t('stats.topTracksTitle')}</h3>
          {rankedTracks.length === 0 ? (
            <p className="text-sm text-dim">{t('stats.none')}</p>
          ) : (
            <ol className="hairline divide-y divide-line overflow-hidden rounded-2xl bg-raised">
              {rankedTracks.slice(0, 5).map((track, index) => {
                const entity = tracksById[track.id]
                const content = (
                  <>
                    <span className="tnum w-4 shrink-0 font-mono text-[11px] text-dim">{index + 1}</span>
                    <StatArtwork track={entity} stat={track} className="h-10 w-10" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-fg">{track.title}</span>
                      <span className="block truncate text-xs text-dim">{track.artist}</span>
                    </span>
                    <span className="tnum hidden shrink-0 font-mono text-[11px] text-dim sm:inline">
                      {tCount('count.play', track.plays)}
                    </span>
                    {entity && (
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-raised-2 text-dim transition-colors group-hover:bg-accent group-hover:text-on-accent">
                        <PlayIcon size={12} />
                      </span>
                    )}
                  </>
                )
                return (
                  <li key={track.id}>
                    {entity ? (
                      <button
                        type="button"
                        onClick={() => playStatTrack(track.id)}
                        aria-label={t('stats.playTrack', { title: track.title })}
                        className="group flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-raised-2 focus-visible:bg-raised-2 focus-visible:outline-none"
                      >
                        {content}
                      </button>
                    ) : (
                      <div className="flex items-center gap-3 px-3 py-2.5">{content}</div>
                    )}
                  </li>
                )
              })}
            </ol>
          )}
        </section>

        <section aria-label={t('stats.topArtistsTitle')}>
          <h3 className="mb-2 text-sm font-medium text-fg">{t('stats.topArtistsTitle')}</h3>
          {rankedArtists.length === 0 ? (
            <p className="text-sm text-dim">{t('stats.none')}</p>
          ) : (
            <ol className="hairline divide-y divide-line overflow-hidden rounded-2xl bg-raised">
              {rankedArtists.slice(0, 5).map((artist, index) => (
                <li key={artist.name}>
                  <Link
                    to={artistHref(artist.name)}
                    className="group flex items-center gap-3 px-3 py-2.5 transition-colors hover:bg-raised-2 focus-visible:bg-raised-2 focus-visible:outline-none"
                  >
                    <span className="tnum w-4 shrink-0 font-mono text-[11px] text-dim">{index + 1}</span>
                    <span className="h-10 w-10 shrink-0 overflow-hidden rounded-full bg-raised-2 text-sm ring-1 ring-line">
                      <ArtistAvatar name={artist.name} className="h-full w-full" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm text-fg transition-colors group-hover:text-accent">
                      {artist.name}
                    </span>
                    <span className="tnum shrink-0 font-mono text-[11px] text-dim">
                      {tCount('count.play', artist.plays)}
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => {
            if (!confirming) {
              setConfirming(true)
              return
            }
            useStats.getState().reset()
            setConfirming(false)
          }}
          onBlur={() => setConfirming(false)}
          className={`hairline inline-flex h-9 items-center gap-2 rounded-sm px-3 text-xs transition-colors hover:bg-raised-2 ${
            confirming ? 'text-fg' : 'text-dim'
          }`}
        >
          <ResetIcon size={14} />
          {confirming ? t('stats.resetConfirm') : t('stats.reset')}
        </button>
      </div>

      {recap && <RecapModal target={recap} onClose={() => setRecap(null)} />}
    </section>
  )
}
