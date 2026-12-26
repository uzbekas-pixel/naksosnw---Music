/** Language/region group for a starter artist chip. */
export type StarterArtistTag = 'uz' | 'ru' | 'global'

export interface StarterArtist {
  name: string
  tag: StarterArtistTag
}

/**
 * Curated first-run picks: familiar acts across Uzbek, Russian and global music, so a brand-new
 * listener can shape a wave in a few taps even when their library has no tracks yet.
 */
export const STARTER_ARTISTS: readonly StarterArtist[] = [
  { name: 'Mirjalol Nematov', tag: 'uz' },
  { name: 'Xamdam Sobirov', tag: 'uz' },
  { name: 'Yulduz Turdiyeva', tag: 'uz' },
  { name: 'Ozoda', tag: 'uz' },
  { name: 'Rayhon', tag: 'uz' },
  { name: 'Shohrux', tag: 'uz' },
  { name: 'Konsta', tag: 'uz' },
  { name: 'Bojalar', tag: 'uz' },

  { name: 'Miyagi & Эндшпиль', tag: 'ru' },
  { name: 'Баста', tag: 'ru' },
  { name: 'Макс Корж', tag: 'ru' },
  { name: 'Скриптонит', tag: 'ru' },
  { name: 'Zivert', tag: 'ru' },
  { name: 'ANNA ASTI', tag: 'ru' },
  { name: 'Rauf & Faik', tag: 'ru' },
  { name: 'HammAli & Navai', tag: 'ru' },

  { name: 'The Weeknd', tag: 'global' },
  { name: 'Billie Eilish', tag: 'global' },
  { name: 'Taylor Swift', tag: 'global' },
  { name: 'Drake', tag: 'global' },
  { name: 'Ariana Grande', tag: 'global' },
  { name: 'Ed Sheeran', tag: 'global' },
  { name: 'Coldplay', tag: 'global' },
  { name: 'Imagine Dragons', tag: 'global' },
]
