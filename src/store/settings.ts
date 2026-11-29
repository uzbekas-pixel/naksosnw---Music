import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type ThemeKey = 'obsidian' | 'carbon' | 'midnight'
export type AudioQuality = 'normal' | 'high' | 'lossless'
/** Interface language. User content (titles, artists, playlist names) is never translated. */
export type Language = 'en' | 'uz' | 'ru'

interface ThemePalette {
  label: string
  base: string
  raised: string
  raised2: string
}

/** All variants stay dark so the existing surfaces, glass and overlays keep working. */
export const THEMES: Record<ThemeKey, ThemePalette> = {
  obsidian: { label: 'Obsidian', base: '#0E0E10', raised: '#18181B', raised2: '#1F1F23' },
  carbon: { label: 'Carbon', base: '#08080A', raised: '#131316', raised2: '#1B1B1F' },
  midnight: { label: 'Midnight', base: '#0B0E15', raised: '#141926', raised2: '#1C2233' },
}

export interface AccentOption {
  label: string
  value: string
}

export const ACCENTS: AccentOption[] = [
  { label: 'Amber', value: '#FFB020' },
  { label: 'Emerald', value: '#34D399' },
  { label: 'Sky', value: '#38BDF8' },
  { label: 'Violet', value: '#A78BFA' },
  { label: 'Rose', value: '#FB7185' },
]

const DEFAULT_THEME: ThemeKey = 'obsidian'
const DEFAULT_ACCENT = '#FFB020'
const DEFAULT_LANGUAGE: Language = 'en'
const STORAGE_KEY = 'monolith:settings'

interface SettingsState {
  theme: ThemeKey
  accent: string
  quality: AudioQuality
  /** Crossfade duration in seconds (0 = off). */
  crossfade: number
  language: Language
  setTheme: (theme: ThemeKey) => void
  setAccent: (accent: string) => void
  setQuality: (quality: AudioQuality) => void
  setCrossfade: (seconds: number) => void
  setLanguage: (language: Language) => void
}

/** Override the design tokens the Tailwind utilities read from. */
export function applyAppearance(theme: ThemeKey, accent: string): void {
  if (typeof document === 'undefined') return
  const palette = THEMES[theme] ?? THEMES[DEFAULT_THEME]
  const root = document.documentElement
  root.style.setProperty('--color-base', palette.base)
  root.style.setProperty('--color-raised', palette.raised)
  root.style.setProperty('--color-raised-2', palette.raised2)
  root.style.setProperty('--color-accent', accent)
}

/** Keep the document language in sync for screen readers and hyphenation. */
export function applyLanguage(language: Language): void {
  if (typeof document === 'undefined') return
  document.documentElement.lang = language
}

export const useSettings = create<SettingsState>()(
  persist(
    (set, get) => ({
      theme: DEFAULT_THEME,
      accent: DEFAULT_ACCENT,
      quality: 'high',
      crossfade: 0,
      language: DEFAULT_LANGUAGE,

      setTheme: (theme) => {
        set({ theme })
        applyAppearance(theme, get().accent)
      },
      setAccent: (accent) => {
        set({ accent })
        applyAppearance(get().theme, accent)
      },
      setQuality: (quality) => set({ quality }),
      setCrossfade: (crossfade) => set({ crossfade }),
      setLanguage: (language) => {
        set({ language })
        applyLanguage(language)
      },
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      onRehydrateStorage: () => (state) => {
        applyAppearance(state?.theme ?? DEFAULT_THEME, state?.accent ?? DEFAULT_ACCENT)
        applyLanguage(state?.language ?? DEFAULT_LANGUAGE)
      },
    },
  ),
)
