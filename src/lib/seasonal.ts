import type { TKey } from '@/lib/i18n'
import type { Language } from '@/store/settings'

/** Calendar-based seasonal theme. No year is stored, so the switch works in any year. */
export type SeasonId = 'newyear' | 'winter' | 'spring' | 'summer' | 'autumn'

export interface SeasonalSelection {
  id: SeasonId
  titleKey: TKey
  hintKey: TKey
  /** Ready-made online search query that feeds the seasonal mix. */
  query: string
  /** True while the light-snow overlay should be shown (winter and the New Year window). */
  snow: boolean
}

const TITLES: Record<SeasonId, { title: TKey; hint: TKey }> = {
  newyear: { title: 'search.season.newyear.title', hint: 'search.season.newyear.hint' },
  winter: { title: 'search.season.winter.title', hint: 'search.season.winter.hint' },
  spring: { title: 'search.season.spring.title', hint: 'search.season.spring.hint' },
  summer: { title: 'search.season.summer.title', hint: 'search.season.summer.hint' },
  autumn: { title: 'search.season.autumn.title', hint: 'search.season.autumn.hint' },
}

const QUERIES: Record<Language, Record<SeasonId, string>> = {
  en: {
    newyear: 'new year party hits',
    winter: 'winter chill music',
    spring: 'spring fresh hits',
    summer: 'summer hits',
    autumn: 'autumn chill music',
  },
  uz: {
    newyear: 'yangi yil qo‘shiqlari',
    winter: 'qishki musiqa',
    spring: 'bahorgi hitlar',
    summer: 'yozgi hitlar',
    autumn: 'kuzgi musiqa',
  },
  ru: {
    newyear: 'новогодние песни',
    winter: 'зимняя музыка',
    spring: 'весенние хиты',
    summer: 'летние хиты',
    autumn: 'осенняя музыка',
  },
}

/**
 * Pick the active seasonal collection for a date. The New Year window runs Dec 15 – Jan 8,
 * winter covers Dec – Feb outside that window, and the remaining months map to spring (Mar – May),
 * summer (Jun – Aug) and autumn (Sep – Nov). Because only month and day are compared, the helper
 * never goes stale and needs no yearly update.
 */
export function getSeasonalSelection(date: Date, language: Language): SeasonalSelection {
  const month = date.getMonth() // 0 = January, 11 = December
  const day = date.getDate()

  let id: SeasonId
  if ((month === 11 && day >= 15) || (month === 0 && day <= 8)) id = 'newyear'
  else if (month === 11 || month <= 1) id = 'winter'
  else if (month <= 4) id = 'spring'
  else if (month <= 7) id = 'summer'
  else id = 'autumn'

  return {
    id,
    titleKey: TITLES[id].title,
    hintKey: TITLES[id].hint,
    query: QUERIES[language][id],
    snow: id === 'newyear' || id === 'winter',
  }
}
