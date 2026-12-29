import { artistKey, parseArtists } from '@/lib/artists'
import { monthKey, type PeriodStat } from '@/store/stats'

/** Which recap is shown: one calendar month or one calendar year. */
export type RecapKind = 'month' | 'year'

/** One ranked entry from a period's stats. */
export interface RecapTrack {
  id: string
  title: string
  artist: string
  plays: number
  lastPlayedAt: number
}

export interface RecapArtist {
  name: string
  plays: number
}

/** Identifies the period whose recap is open. `key` is `YYYY-MM` (month) or `YYYY` (year). */
export interface RecapTarget {
  kind: RecapKind
  key: string
  year: number
  /** 1–12 for a month recap, 0 for a year recap. */
  month: number
}

/** Everything a recap slide needs, computed once from the monthly buckets. */
export interface RecapData extends RecapTarget {
  period: PeriodStat
  tracks: RecapTrack[]
  artists: RecapArtist[]
  topTrack: RecapTrack | null
  topArtist: RecapArtist | null
  /** Top tracks credited to the top artist. */
  topArtistTracks: RecapTrack[]
  /** Days used for the "average per day" comparison. */
  dayCount: number
}

const emptyPeriod = (): PeriodStat => ({ seconds: 0, plays: 0, tracks: {}, artists: {} })

/** Merge every monthly bucket whose key starts with `prefix` (e.g. `2026-`) into one period. */
export function sumMonths(months: Record<string, PeriodStat>, prefix: string): PeriodStat {
  const out = emptyPeriod()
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

/** The bucket for a recap target: the exact month, or the year summed from its months. */
export function periodFor(months: Record<string, PeriodStat>, target: RecapTarget): PeriodStat {
  if (target.kind === 'month') return months[target.key] ?? emptyPeriod()
  return sumMonths(months, `${target.year}-`)
}

function rankTracks(period: PeriodStat): RecapTrack[] {
  return Object.entries(period.tracks)
    .map(([id, stat]) => ({ id, title: stat.title, artist: stat.artist, plays: stat.plays, lastPlayedAt: stat.lastPlayedAt }))
    .sort((a, b) => b.plays - a.plays || b.lastPlayedAt - a.lastPlayedAt)
}

function rankArtists(period: PeriodStat): RecapArtist[] {
  return Object.entries(period.artists)
    .map(([name, plays]) => ({ name, plays }))
    .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name))
}

/** Number of days in a period, capped at today for the period that is still running. */
export function periodDayCount(target: RecapTarget, now: number): number {
  const current = new Date(now)
  if (target.kind === 'month') {
    const daysInMonth = new Date(target.year, target.month, 0).getDate()
    if (current.getFullYear() === target.year && current.getMonth() + 1 === target.month) {
      return Math.max(1, current.getDate())
    }
    return daysInMonth
  }
  const isLeap = (target.year % 4 === 0 && target.year % 100 !== 0) || target.year % 400 === 0
  const daysInYear = isLeap ? 366 : 365
  if (current.getFullYear() === target.year) {
    const start = new Date(target.year, 0, 1).getTime()
    return Math.max(1, Math.floor((now - start) / 86_400_000) + 1)
  }
  return daysInYear
}

/** Build the full recap payload for a period from the persisted monthly buckets. */
export function buildRecap(
  months: Record<string, PeriodStat>,
  target: RecapTarget,
  now: number,
): RecapData {
  const period = periodFor(months, target)
  const tracks = rankTracks(period)
  const artists = rankArtists(period)
  const topArtist = artists[0] ?? null
  let topArtistTracks: RecapTrack[] = []
  if (topArtist) {
    const key = artistKey(topArtist.name)
    topArtistTracks = tracks
      .filter(
        (track) =>
          artistKey(track.artist) === key ||
          parseArtists(track.artist).some((name) => artistKey(name) === key),
      )
      .slice(0, 3)
  }
  return {
    ...target,
    period,
    tracks,
    artists,
    topTrack: tracks[0] ?? null,
    topArtist,
    topArtistTracks,
    dayCount: periodDayCount(target, now),
  }
}

/** The recap target for the month or year that contains `now`. */
export function currentTarget(kind: RecapKind, now: number): RecapTarget {
  const d = new Date(now)
  const year = d.getFullYear()
  if (kind === 'month') {
    return { kind, key: monthKey(now), year, month: d.getMonth() + 1 }
  }
  return { kind, key: String(year), year, month: 0 }
}

/** The month or year that ended just before `now`. */
export function previousTarget(kind: RecapKind, now: number): RecapTarget {
  const d = new Date(now)
  if (kind === 'month') {
    const prev = new Date(d.getFullYear(), d.getMonth() - 1, 1)
    return currentTarget('month', prev.getTime())
  }
  const year = d.getFullYear() - 1
  return { kind, key: String(year), year, month: 0 }
}

export function hasPeriodData(period: PeriodStat): boolean {
  return period.plays > 0 || period.seconds > 0
}

/**
 * The most recently ended period that has listening data: last month first, and last year when
 * the calendar has just rolled over into January. Used for the automatic recap prompt.
 */
export function latestEndedTarget(months: Record<string, PeriodStat>, now: number): RecapTarget | null {
  const month = previousTarget('month', now)
  if (hasPeriodData(periodFor(months, month))) return month
  if (new Date(now).getMonth() === 0) {
    const year = previousTarget('year', now)
    if (hasPeriodData(periodFor(months, year))) return year
  }
  return null
}

/** `recap_seen_<key>` marks a period whose recap was auto-opened or dismissed once. */
export function recapSeenKey(key: string): string {
  return `recap_seen_${key}`
}

export function hasSeenRecap(key: string): boolean {
  try {
    return window.localStorage.getItem(recapSeenKey(key)) === '1'
  } catch {
    return false
  }
}

export function markRecapSeen(key: string): void {
  try {
    window.localStorage.setItem(recapSeenKey(key), '1')
  } catch {
    // Storage can be full or blocked; the recap still works without the flag.
  }
}

/** Month name (1–12) in the active language's own calendar wording. */
export function formatMonthName(year: number, month: number, lang: string): string {
  const locale = lang === 'ru' ? 'ru-RU' : lang === 'uz' ? 'uz-UZ' : 'en-US'
  try {
    return new Intl.DateTimeFormat(locale, { month: 'long' }).format(new Date(year, Math.max(0, month - 1), 1))
  } catch {
    return String(month)
  }
}

/** "December 2026" / "2026" in the active language's own month names. */
export function formatRecapPeriod(
  target: Pick<RecapTarget, 'kind' | 'year' | 'month'>,
  lang: string,
  yearPattern: string,
): string {
  if (target.kind === 'year') return yearPattern.replace('{year}', String(target.year))
  return `${formatMonthName(target.year, target.month, lang)} ${target.year}`
}
