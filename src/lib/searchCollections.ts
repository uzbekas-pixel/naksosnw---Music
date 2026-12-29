import type { ComponentType } from 'react'
import { HeartIcon, NoteIcon } from '@/components/icons'
import {
  CoffeeIcon,
  FlameIcon,
  GamepadIcon,
  GlobeIcon,
  GuitarIcon,
  HeadphonesIcon,
  MoonIcon,
  ZapIcon,
} from '@/components/icons-extra'
import type { TKey } from '@/lib/i18n'

export interface SearchCollection {
  labelKey: TKey
  query: string
  Icon: ComponentType<{ size?: number; className?: string }>
  tone: string
}

/** Curated quick collections, shared by the search discovery view and the no-results suggestions. */
export const SEARCH_COLLECTIONS: SearchCollection[] = [
  { labelKey: 'search.chip.uzbekPop', query: 'uzbek pop hits', Icon: HeadphonesIcon, tone: 'from-emerald-400/25 via-teal-500/10 to-transparent' },
  { labelKey: 'search.chip.russianHits', query: 'russian hits', Icon: FlameIcon, tone: 'from-rose-400/20 via-orange-500/10 to-transparent' },
  { labelKey: 'search.chip.englishTop', query: 'english top hits', Icon: GlobeIcon, tone: 'from-indigo-400/25 via-violet-500/10 to-transparent' },
  { labelKey: 'search.chip.chill', query: 'chill music', Icon: CoffeeIcon, tone: 'from-teal-400/25 via-cyan-500/10 to-transparent' },
  { labelKey: 'search.chip.workout', query: 'workout music', Icon: ZapIcon, tone: 'from-amber-400/20 via-orange-500/10 to-transparent' },
  { labelKey: 'mood.night', query: 'late night calm music', Icon: MoonIcon, tone: 'from-indigo-500/25 via-blue-500/10 to-transparent' },
  { labelKey: 'mood.romance', query: 'romantic love songs', Icon: HeartIcon, tone: 'from-pink-400/20 via-rose-500/10 to-transparent' },
  { labelKey: 'mood.study', query: 'study focus music', Icon: NoteIcon, tone: 'from-emerald-500/20 via-teal-500/10 to-transparent' },
  { labelKey: 'genre.jazz', query: 'jazz music', Icon: GuitarIcon, tone: 'from-amber-500/20 via-yellow-500/10 to-transparent' },
  { labelKey: 'mood.gaming', query: 'gaming beats music', Icon: GamepadIcon, tone: 'from-violet-500/25 via-indigo-500/10 to-transparent' },
  { labelKey: 'genre.electronic', query: 'electronic dance music', Icon: ZapIcon, tone: 'from-cyan-400/25 via-sky-500/10 to-transparent' },
  { labelKey: 'mood.party', query: 'party dance hits', Icon: HeadphonesIcon, tone: 'from-fuchsia-400/20 via-purple-500/10 to-transparent' },
]
