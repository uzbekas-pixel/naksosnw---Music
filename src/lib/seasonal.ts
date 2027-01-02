import type { TKey } from '@/lib/i18n'
import type { Language } from '@/store/settings'

/** Calendar-based seasonal theme. Only month and day are compared, so it works in any year. */
export type SeasonId =
  | 'newyear'
  | 'valentine'
  | 'womensday'
  | 'navruz'
  | 'halloween'
  | 'winter'
  | 'spring'
  | 'summer'
  | 'autumn'

/** Base calendar season (always available when Seasonal effects is on). */
export type BaseSeasonId = 'winter' | 'spring' | 'summer' | 'autumn'
/** Automatic calendar holiday (only available when Holiday effects is on). */
export type HolidaySeasonId = 'newyear' | 'valentine' | 'womensday' | 'navruz' | 'halloween'

/** Particle / motif drawn by the global seasonal layer. */
export type SeasonalMotif = 'snow' | 'sparkle' | 'heart' | 'bloom' | 'petal' | 'spooky' | 'leaf' | 'rays'

export interface SeasonalSelection {
  id: SeasonId
  titleKey: TKey
  hintKey: TKey
  badgeKey: TKey
  /** Ready-made online search query that feeds the seasonal mix. */
  query: string
  /** True while a snow overlay should be shown (winter and the New Year window). */
  snow: boolean
  /** Visual motif for the automatic seasonal effect layer and splash accents. */
  motif: SeasonalMotif
  /** Season accent used only for soft glows, particles and splash highlights. */
  accent: string
  /** True when this selection comes from a calendar holiday window. */
  holiday: boolean
}

/** Configurable season rules. First match wins, so narrow holidays go before broad seasons. */
interface SeasonRule {
  id: SeasonId
  kind: 'holiday' | 'season'
  /** Start month (0-11) and day (1-31), inclusive. */
  from: readonly [number, number]
  /** End month (0-11) and day (1-31), inclusive. May wrap past December into January. */
  to: readonly [number, number]
  motif: SeasonalMotif
  accent: string
}

export const SEASON_RULES: readonly SeasonRule[] = [
  // Holiday windows (only drawn while Holiday effects is on).
  // New Year: Dec 15 – Jan 8.
  { id: 'newyear', kind: 'holiday', from: [11, 15], to: [0, 8], motif: 'sparkle', accent: '#F6C453' },
  // Valentine's Day: Feb 7 – Feb 15, tight festive window around Feb 14.
  { id: 'valentine', kind: 'holiday', from: [1, 7], to: [1, 15], motif: 'heart', accent: '#F472B6' },
  // International Women's Day: Mar 5 – Mar 9.
  { id: 'womensday', kind: 'holiday', from: [2, 5], to: [2, 9], motif: 'bloom', accent: '#E879F9' },
  // Navruz-style spring renewal: Mar 18 – Mar 31.
  { id: 'navruz', kind: 'holiday', from: [2, 18], to: [2, 31], motif: 'petal', accent: '#F49AC1' },
  // Halloween: Oct 29 – Nov 1.
  { id: 'halloween', kind: 'holiday', from: [9, 29], to: [10, 1], motif: 'spooky', accent: '#C084FC' },
  // Base seasons (drawn while Seasonal effects is on, even during a holiday window when holidays are off).
  // Winter: Dec 1 – Feb 29 (real soft snow).
  { id: 'winter', kind: 'season', from: [11, 1], to: [1, 29], motif: 'snow', accent: '#93C5FD' },
  // Spring: Mar 1 – May 31.
  { id: 'spring', kind: 'season', from: [2, 1], to: [4, 31], motif: 'petal', accent: '#86D9A6' },
  // Summer warmth: Jun 1 – Aug 31.
  { id: 'summer', kind: 'season', from: [5, 1], to: [7, 31], motif: 'rays', accent: '#FBBF5A' },
  // Autumn harvest / amber: Sep 1 – Nov 30.
  { id: 'autumn', kind: 'season', from: [8, 1], to: [10, 30], motif: 'leaf', accent: '#E89A4A' },
]

const TITLES: Record<SeasonId, { title: TKey; hint: TKey; badge: TKey }> = {
  newyear: { title: 'search.season.newyear.title', hint: 'search.season.newyear.hint', badge: 'season.badge.newyear' },
  valentine: { title: 'search.season.valentine.title', hint: 'search.season.valentine.hint', badge: 'season.badge.valentine' },
  womensday: { title: 'search.season.womensday.title', hint: 'search.season.womensday.hint', badge: 'season.badge.womensday' },
  navruz: { title: 'search.season.navruz.title', hint: 'search.season.navruz.hint', badge: 'season.badge.navruz' },
  halloween: { title: 'search.season.halloween.title', hint: 'search.season.halloween.hint', badge: 'season.badge.halloween' },
  winter: { title: 'search.season.winter.title', hint: 'search.season.winter.hint', badge: 'season.badge.winter' },
  spring: { title: 'search.season.spring.title', hint: 'search.season.spring.hint', badge: 'season.badge.spring' },
  summer: { title: 'search.season.summer.title', hint: 'search.season.summer.hint', badge: 'season.badge.summer' },
  autumn: { title: 'search.season.autumn.title', hint: 'search.season.autumn.hint', badge: 'season.badge.autumn' },
}

const QUERIES: Record<Language, Record<SeasonId, string>> = {
  en: {
    newyear: 'new year party hits',
    valentine: 'valentine love songs',
    womensday: 'songs for women spring flowers',
    navruz: 'navruz spring hits',
    halloween: 'halloween party songs',
    winter: 'winter chill music',
    spring: 'spring fresh hits',
    summer: 'summer hits',
    autumn: 'autumn chill music',
  },
  uz: {
    newyear: 'yangi yil qo‘shiqlari',
    valentine: 'sevgi haqida qo‘shiqlar',
    womensday: 'bahor va onalar uchun qo‘shiqlar',
    navruz: 'navro‘z qo‘shiqlari',
    halloween: 'halloween qo‘shiqlari',
    winter: 'qishki musiqa',
    spring: 'bahorgi hitlar',
    summer: 'yozgi hitlar',
    autumn: 'kuzgi musiqa',
  },
  ru: {
    newyear: 'новогодние песни',
    valentine: 'песни про любовь',
    womensday: 'весенние песни для женщин',
    navruz: 'навруз весенние песни',
    halloween: 'песни на хэллоуин',
    winter: 'зимняя музыка',
    spring: 'весенние хиты',
    summer: 'летние хиты',
    autumn: 'осенняя музыка',
  },
}

/** True when a month/day pair falls inside an inclusive range, including a December→January wrap. */
function inRange(month: number, day: number, from: readonly [number, number], to: readonly [number, number]): boolean {
  const value = month * 100 + day
  const start = from[0] * 100 + from[1]
  const end = to[0] * 100 + to[1]
  return start <= end ? value >= start && value <= end : value >= start || value <= end
}

function selectionFromRule(rule: SeasonRule, language: Language): SeasonalSelection {
  const { id, motif, accent, kind } = rule
  return {
    id,
    titleKey: TITLES[id].title,
    hintKey: TITLES[id].hint,
    badgeKey: TITLES[id].badge,
    query: QUERIES[language][id],
    snow: id === 'winter' || id === 'newyear',
    motif,
    accent,
    holiday: kind === 'holiday',
  }
}

/** True when the season id belongs to a calendar holiday window. */
export function isHolidayId(id: SeasonId): id is HolidaySeasonId {
  return SEASON_RULES.some((rule) => rule.id === id && rule.kind === 'holiday')
}

/** Active holiday window for a date, or null when no holiday window matches. */
export function resolveHoliday(date: Date): SeasonRule | null {
  const month = date.getMonth()
  const day = date.getDate()
  return (
    SEASON_RULES.find(
      (rule) => rule.kind === 'holiday' && inRange(month, day, rule.from, rule.to),
    ) ?? null
  )
}

/** Active base calendar season for a date. Always resolves to winter, spring, summer or autumn. */
export function resolveBaseSeason(date: Date): SeasonRule {
  const month = date.getMonth()
  const day = date.getDate()
  return (
    SEASON_RULES.find(
      (rule) => rule.kind === 'season' && inRange(month, day, rule.from, rule.to),
    ) ?? SEASON_RULES.find((rule) => rule.id === 'autumn')!
  )
}

/** Resolve the active calendar rule for a date. Holidays win over the broad season they sit in. */
export function resolveSeason(date: Date): { id: SeasonId; motif: SeasonalMotif; accent: string } {
  const holiday = resolveHoliday(date)
  const rule = holiday ?? resolveBaseSeason(date)
  return { id: rule.id, motif: rule.motif, accent: rule.accent }
}

/**
 * Pick the active seasonal collection for a date. Holidays (New Year, Valentine's Day, Women's Day,
 * Navruz, Halloween) are matched before the broad season they sit in, so the calendar switches
 * automatically with no yearly update.
 */
export function getSeasonalSelection(date: Date, language: Language): SeasonalSelection {
  const { id } = resolveSeason(date)
  const rule = SEASON_RULES.find((item) => item.id === id) ?? resolveBaseSeason(date)
  return selectionFromRule(rule, language)
}

/**
 * Resolve the visual overlay for the two independent settings flags.
 * - Both on: holiday motif during its window, otherwise the base season.
 * - Only seasons on: strictly the base season (Dec 31 shows winter snow, not New Year sparkles).
 * - Only holidays on: holiday motif during its window, otherwise nothing.
 * - Both off: nothing.
 */
export function getEffectSelection(
  date: Date,
  seasonalEffects: boolean,
  holidayEffects: boolean,
  language: Language = 'en',
): SeasonalSelection | null {
  if (holidayEffects) {
    const holiday = resolveHoliday(date)
    if (holiday) return selectionFromRule(holiday, language)
  }
  if (!seasonalEffects) return null
  return selectionFromRule(resolveBaseSeason(date), language)
}

/**
 * Publish the active season on the document root so CSS can tint glows and accents. Call with
 * both flags false when the user turns every effect off; the season id becomes `none`.
 */
export function applySeasonEffect(
  seasonalEffects: boolean,
  holidayEffects: boolean,
  date = new Date(),
): SeasonalSelection | null {
  const selection = getEffectSelection(date, seasonalEffects, holidayEffects, 'en')
  if (typeof document === 'undefined') return selection
  const root = document.documentElement
  if (selection) {
    root.dataset.season = selection.id
    root.dataset.seasonMotif = selection.motif
    root.style.setProperty('--season-accent', selection.accent)
  } else {
    root.dataset.season = 'none'
    delete root.dataset.seasonMotif
    root.style.removeProperty('--season-accent')
  }
  return selection
}
