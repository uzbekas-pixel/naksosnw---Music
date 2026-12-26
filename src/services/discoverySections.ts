import type { LanguageFilter } from '@/services/trackLanguage'

/**
 * Universal discovery-section resolver.
 *
 * A discovery card is described by its id ("mood.chill", "top.ru"), its localized label
 * ("Глобальный топ", "Узбекский топ", "Романтика"…) and optional keywords. This module turns any
 * such description into a small, ordered set of music search queries that match the section's
 * meaning — never its literal label words — plus a primary query and fallbacks. The same rule runs
 * for Top, Genres, Moods, Activities and Languages in EN / UZ / RU.
 */

export interface DiscoverySectionInput {
  id?: string
  label?: string
  query?: string
  keywords?: readonly string[]
  lang?: LanguageFilter
}

export interface DiscoverySectionPlan {
  /** Ordered search queries: primary first, then fallbacks. */
  queries: string[]
  lang: LanguageFilter
  /** Theme words used for local-library fallback and queue continuation. */
  keywords: string[]
}

interface ThemeSpec {
  test: RegExp
  seeds: string[]
  keywords?: string[]
}

/** Semantic themes, matched against the section id + localized label + keywords (EN / UZ / RU). */
const THEME_SPECS: readonly ThemeSpec[] = [
  {
    test: /(global|world|глобальн|миров|jahon|butun\s+dunyo)/i,
    seeds: ['top world hits', 'global chart hits', 'popular music hits', 'world songs'],
  },
  {
    test: /(\btop\b|chart|trending|viral|популяр|хит|топ|чарт|hitlar|eng\s+sara)/i,
    seeds: ['pop hits', 'popular songs', 'music hits', 'top songs 2026'],
  },
  {
    test: /(\bpop\b|поп|-pop\b|dance\s*pop)/i,
    seeds: ['pop music hits', 'pop songs', 'dance pop hits'],
    keywords: ['pop', 'dance pop', 'synth pop'],
  },
  {
    test: /(\brock\b|рок|metal|punk|indie)/i,
    seeds: ['rock music', 'rock songs', 'rock hits'],
    keywords: ['rock', 'metal', 'punk', 'indie'],
  },
  {
    test: /(\brap\b|hip.?hop|рэп|хип.?хоп|\brep\b|trap)/i,
    seeds: ['rap hip hop music', 'rap songs', 'hip hop hits'],
    keywords: ['rap', 'hip hop', 'hiphop', 'trap'],
  },
  {
    test: /(electronic|edm|house|techno|электрон|elektron)/i,
    seeds: ['electronic dance music', 'edm hits', 'house music'],
    keywords: ['electronic', 'edm', 'house', 'techno'],
  },
  {
    test: /(jazz|blues|soul|swing|джаз)/i,
    seeds: ['jazz music', 'jazz songs', 'jazz classics'],
    keywords: ['jazz', 'blues', 'soul', 'swing'],
  },
  {
    test: /(energetic|upbeat|бодр|энерг|energetik|quvnoq)/i,
    seeds: ['energetic upbeat dance music', 'upbeat songs', 'dance party hits'],
    keywords: ['energetic', 'upbeat', 'dance', 'party'],
  },
  {
    test: /(night|midnight|late night|ноч|kechki|tun)/i,
    seeds: ['late night chill music', 'night songs', 'chill night music'],
    keywords: ['night', 'late', 'midnight', 'moon'],
  },
  {
    test: /(chill|lo.?fi|relax|calm|чилл|спокой|релакс|tinchoq)/i,
    seeds: ['chill lo-fi music', 'chill songs', 'relaxing music'],
    keywords: ['chill', 'lo-fi', 'lofi', 'relax', 'calm'],
  },
  {
    test: /(romance|romantic|love|sevgi|muhabbat|романт|любов|ishq)/i,
    seeds: ['romantic love songs', 'love songs', 'romantic music'],
    keywords: ['love', 'romance', 'romantic', 'sevgi', 'muhabbat'],
  },
  {
    test: /(workout|gym|motivation|training|спорт|трениров|зал|mashq)/i,
    seeds: ['workout gym music', 'workout songs', 'motivation music'],
    keywords: ['workout', 'gym', 'motivation', 'training'],
  },
  {
    test: /(gaming|game|arcade|phonk|гейм|игр|o.?yin)/i,
    seeds: ['gaming music beats', 'gaming songs', 'phonk music'],
    keywords: ['gaming', 'game', 'arcade', 'phonk'],
  },
  {
    test: /(study|focus|instrumental|piano|ambient|учёб|учеб|fokus|o.?qish)/i,
    seeds: ['study focus instrumental music', 'study music', 'focus instrumental music'],
    keywords: ['study', 'focus', 'instrumental', 'piano', 'ambient'],
  },
  {
    test: /(party|club|вечеринк|пати|dance|raqs|dans)/i,
    seeds: ['party dance hits', 'party songs', 'club dance music'],
    keywords: ['party', 'dance', 'club', 'remix'],
  },
]

const LANG_MATCH: { lang: Exclude<LanguageFilter, 'all'>; test: RegExp }[] = [
  { lang: 'uz', test: /(uzbek|o['‘’ʻ`´]?zbek|узбек)/i },
  { lang: 'ru', test: /(russian|русск)/i },
  { lang: 'en', test: /(english|англ)/i },
]

interface LanguageQueries {
  adjectives: string[]
  charts: string[]
  native: string[]
}

const LANGUAGE_QUERIES: Record<LanguageFilter, LanguageQueries> = {
  uz: {
    adjectives: ['uzbek', "o'zbek"],
    charts: ['uzbek pop hits', 'uzbek songs', 'uzbek music hits'],
    native: ["o'zbek qo'shiqlari", 'узбекские песни', 'uzbek hits 2026'],
  },
  ru: {
    adjectives: ['russian'],
    charts: ['russian pop hits', 'russian songs', 'russian music hits'],
    native: ['русские песни', 'русские хиты', 'russian hits 2026'],
  },
  en: {
    adjectives: ['english'],
    charts: ['top english songs', 'english pop hits', 'english songs'],
    native: ['english hits', 'english music 2026'],
  },
  all: {
    adjectives: [],
    charts: ['top world hits', 'global chart hits', 'popular music hits'],
    native: ['popular songs', 'top hits 2026', 'world music hits'],
  },
  other: {
    adjectives: [],
    charts: ['top world hits', 'global chart hits', 'popular music hits'],
    native: ['popular songs', 'top hits 2026', 'world music hits'],
  },
}

function detectLanguage(text: string, explicit?: LanguageFilter): LanguageFilter {
  if (explicit && explicit !== 'all') return explicit
  for (const entry of LANG_MATCH) {
    if (entry.test.test(text)) return entry.lang
  }
  return 'all'
}

/** Split an id like "mood.late_night" into readable words for matching. */
function readableId(id: string | undefined): string {
  return (id ?? '').replace(/[._-]+/g, ' ')
}

function tidyQuery(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

/**
 * Resolve any discovery section to ordered search queries. The explicit `query` (when supplied by
 * a card definition) leads; theme seeds and language chart / native fallbacks follow. The result
 * never repeats a query and stays short (at most 8) so fallback stays fast.
 */
export function resolveDiscoverySection(input: DiscoverySectionInput): DiscoverySectionPlan {
  const labels = `${readableId(input.id)} ${input.label ?? ''} ${(input.keywords ?? []).join(' ')}`
  const lang = detectLanguage(labels, input.lang)

  const themes = THEME_SPECS.filter((theme) => theme.test.test(labels))
  const seeds: string[] = []
  const keywords = new Set<string>(input.keywords ?? [])
  for (const theme of themes) {
    seeds.push(...theme.seeds)
    for (const keyword of theme.keywords ?? []) keywords.add(keyword)
  }
  if (seeds.length === 0) {
    const fallbackSeed = tidyQuery(input.query ?? '') || tidyQuery(`${input.label ?? ''} music hits`)
    if (fallbackSeed) seeds.push(fallbackSeed)
  }

  const queries: string[] = []
  const seen = new Set<string>()
  const add = (value: string) => {
    const query = tidyQuery(value)
    if (!query) return
    const key = query.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    queries.push(query)
  }

  if (input.query) add(input.query)
  const langQueries = LANGUAGE_QUERIES[lang]
  const languageTest = LANG_MATCH.find((entry) => entry.lang === lang)?.test
  for (const seed of seeds) {
    if (lang === 'all' || (languageTest && languageTest.test(seed))) {
      add(seed)
    } else {
      for (const adjective of langQueries.adjectives) add(`${adjective} ${seed}`)
    }
  }
  for (const query of langQueries.charts) add(query)
  for (const query of langQueries.native) add(query)
  if (lang !== 'all') {
    // One global fallback last, in case the language-specific catalogue comes up thin.
    add('popular songs')
    add('music hits 2026')
  }

  return { queries: queries.slice(0, 8), lang, keywords: [...keywords] }
}

/** The primary query for a section — the first resolved query, or a readable label fallback. */
export function primarySectionQuery(plan: DiscoverySectionPlan, fallback: string): string {
  return plan.queries[0] ?? fallback
}
