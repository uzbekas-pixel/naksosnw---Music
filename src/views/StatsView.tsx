import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { BackIcon, ResetIcon } from '@/components/icons-extra'
import { useT, type TKey } from '@/lib/i18n'
import { monthKey, useStats, type PeriodStat } from '@/store/stats'

type Range = 'all' | 'month' | 'year'

const RANGES: readonly { value: Range; label: TKey }[] = [
  { value: 'all', label: 'stats.rangeAll' },
  { value: 'month', label: 'stats.rangeMonth' },
  { value: 'year', label: 'stats.rangeYear' },
]

const EMPTY_PERIOD: PeriodStat = { seconds: 0, plays: 0, tracks: {}, artists: {} }

/** Month / year bucket prefix for the period beginning now. Called from handlers, never in render. */
function prefixFor(range: Exclude<Range, 'all'>): string {
  const now = new Date()
  return range === 'month' ? monthKey(now.getTime()) : `${now.getFullYear()}-`
}

/** Merge every monthly bucket whose key starts with `prefix` (e.g. `2026-`) into one period. */
function sumMonths(months: Record<string, PeriodStat>, prefix: string): PeriodStat {
  const out: PeriodStat = { seconds: 0, plays: 0, tracks: {}, artists: {} }
  for (const [key, month] of Object.entries(months)) {
    if (!key.startsWith(prefix)) continue
    out.seconds += month.seconds
    out.plays += month.plays
    for (const [id, stat] of Object.entries(month.tracks)) {
      const prev = out.tracks[id]
      out.tracks[id] = prev
        ? { ...stat, plays: prev.plays + stat.plays, lastPlayedAt: Math.max(prev.lastPlayedAt, stat.lastPlayedAt) }
        : { ...stat }
    }
    for (const [name, count] of Object.entries(month.artists)) {
      out.artists[name] = (out.artists[name] ?? 0) + count
    }
  }
  return out
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="hairline rounded-md bg-raised p-4">
      <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{label}</p>
      <p className="tnum mt-2 text-3xl font-semibold text-fg">{value}</p>
    </div>
  )
}

function Highlight({ label, primary, secondary }: { label: string; primary: string; secondary?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 p-4">
      <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{label}</p>
      <p className="truncate text-sm text-fg">{primary}</p>
      {secondary && <p className="truncate text-xs text-dim">{secondary}</p>}
    </div>
  )
}

/** "naksosnw - Music Wrapped": local listening metrics, persisted on this device. */
export function StatsView() {
  const t = useT()
  const seconds = useStats((s) => s.seconds)
  const plays = useStats((s) => s.plays)
  const tracks = useStats((s) => s.tracks)
  const artists = useStats((s) => s.artists)
  const months = useStats((s) => s.months)
  const [range, setRange] = useState<Range>('all')
  // The active bucket: `null` for lifetime, an exact `YYYY-MM` for the month, an `YYYY-` prefix for the year.
  // Resolved when a tab is picked — never during render — so no impure `Date` read happens there.
  const [prefix, setPrefix] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)

  const select = (value: Range) => {
    setRange(value)
    setPrefix(value === 'all' ? null : prefixFor(value))
  }

  // The active scope: lifetime totals, the current month, or the year summed from its months.
  const scoped = useMemo(() => {
    if (range === 'all' || !prefix) return { seconds, plays, tracks, artists }
    if (range === 'month') return months[prefix] ?? EMPTY_PERIOD
    return sumMonths(months, prefix)
  }, [range, prefix, months, seconds, plays, tracks, artists])

  const mostPlayed = useMemo(() => {
    let best: { title: string; artist: string; plays: number } | null = null
    for (const stat of Object.values(scoped.tracks)) {
      if (!best || stat.plays > best.plays) best = stat
    }
    return best
  }, [scoped])

  const topArtist = useMemo(() => {
    let best: { name: string; plays: number } | null = null
    for (const [name, count] of Object.entries(scoped.artists)) {
      if (!best || count > best.plays) best = { name, plays: count }
    }
    return best
  }, [scoped])

  const hours = Math.floor(scoped.seconds / 3600)
  const minutes = Math.floor((scoped.seconds % 3600) / 60)

  return (
    <section className="space-y-8 pb-4 pt-5">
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
              className={`flex-1 truncate rounded-full px-3 py-1.5 text-xs transition-colors ${
                range === value
                  ? 'bg-raised-2 font-medium text-accent ring-1 ring-fg/10'
                  : 'text-dim hover:text-fg'
              }`}
            >
              {t(label)}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <StatCard label={t('stats.listeningTime')} value={t('stats.timeValue', { h: hours, m: minutes })} />
        <StatCard label={t('stats.tracksPlayed')} value={String(scoped.plays)} />
      </div>

      <div className="hairline divide-y divide-line rounded-md bg-raised">
        <Highlight
          label={t('stats.mostPlayed')}
          primary={mostPlayed?.title ?? t('stats.none')}
          secondary={mostPlayed?.artist}
        />
        <Highlight label={t('stats.topArtist')} primary={topArtist?.name ?? t('stats.none')} />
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
    </section>
  )
}
