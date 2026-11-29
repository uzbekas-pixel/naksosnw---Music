import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { EQ_MAX_DB, EQ_MIN_DB, activateAudioGraph, setEqGains } from '@/audio/graph'
import type { TKey } from '@/lib/i18n'

export type ThemeKey = 'obsidian' | 'carbon' | 'midnight' | 'light'
export type AudioQuality = 'normal' | 'high' | 'lossless'
/** Interface language. User content (titles, artists, playlist names) is never translated. */
export type Language = 'en' | 'uz' | 'ru'

export type EqPreset = 'flat' | 'bassBoost' | 'vocal' | 'pop' | 'rock' | 'electronic' | 'custom'

/** Per-band gains in dB, ordered low → high (60 Hz, 230 Hz, 910 Hz, 3.6 kHz, 14 kHz). */
export const EQ_PRESETS: Record<Exclude<EqPreset, 'custom'>, readonly number[]> = {
  flat: [0, 0, 0, 0, 0],
  bassBoost: [8, 5, 1, 2, 3],
  vocal: [-3, 1, 5, 3, -1],
  pop: [-1, 2, 4, 2, -1],
  rock: [5, 3, -1, 3, 5],
  electronic: [6, 3, 0, 2, 5],
}

const DEFAULT_EQ_PRESET: EqPreset = 'flat'
const DEFAULT_EQ_GAINS: number[] = [...EQ_PRESETS.flat]

interface ThemePalette {
  label: string
  base: string
  raised: string
  raised2: string
  fg: string
  dim: string
  line: string
  lineStrong: string
}

/** Every surface + type token per theme; `light` flips them all for a crisp white palette. */
export const THEMES: Record<ThemeKey, ThemePalette> = {
  obsidian: {
    label: 'Obsidian',
    base: '#0E0E10',
    raised: '#18181B',
    raised2: '#1F1F23',
    fg: '#F4F4F5',
    dim: '#A1A1AA',
    line: 'rgba(255,255,255,0.08)',
    lineStrong: 'rgba(255,255,255,0.14)',
  },
  carbon: {
    label: 'Carbon',
    base: '#08080A',
    raised: '#131316',
    raised2: '#1B1B1F',
    fg: '#F4F4F5',
    dim: '#A1A1AA',
    line: 'rgba(255,255,255,0.08)',
    lineStrong: 'rgba(255,255,255,0.14)',
  },
  midnight: {
    label: 'Midnight',
    base: '#0B0E15',
    raised: '#141926',
    raised2: '#1C2233',
    fg: '#EDEFF5',
    dim: '#98A2B6',
    line: 'rgba(255,255,255,0.08)',
    lineStrong: 'rgba(255,255,255,0.16)',
  },
  light: {
    label: 'Light',
    base: '#F5F5F7',
    raised: '#FFFFFF',
    raised2: '#E8E8EC',
    fg: '#121215',
    dim: '#5F5F6A',
    line: 'rgba(0,0,0,0.10)',
    lineStrong: 'rgba(0,0,0,0.16)',
  },
}

export interface AccentOption {
  labelKey: TKey
  value: string
}

/** Accent swatches, Apple-Music / Spotify inspired. Amber is the app default. */
export const ACCENTS: AccentOption[] = [
  { labelKey: 'accent.amber', value: '#FFB020' },
  { labelKey: 'accent.apple', value: '#FA2D48' },
  { labelKey: 'accent.spotify', value: '#1DB954' },
  { labelKey: 'accent.indigo', value: '#6366F1' },
  { labelKey: 'accent.violet', value: '#A78BFA' },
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
  eqPreset: EqPreset
  /** Per-band gain in dB (low → high). */
  eqGains: number[]
  setTheme: (theme: ThemeKey) => void
  setAccent: (accent: string) => void
  setQuality: (quality: AudioQuality) => void
  setCrossfade: (seconds: number) => void
  setLanguage: (language: Language) => void
  setEqPreset: (preset: EqPreset) => void
  setEqGain: (index: number, db: number) => void
}

/** Push the curve into the Web Audio graph, building it on first use. */
function syncEqualizer(gains: number[]): void {
  setEqGains(gains)
  void activateAudioGraph()
}

/** Override the design tokens the Tailwind utilities read from. */
export function applyAppearance(theme: ThemeKey, accent: string): void {
  if (typeof document === 'undefined') return
  const palette = THEMES[theme] ?? THEMES[DEFAULT_THEME]
  const root = document.documentElement
  root.style.setProperty('--color-base', palette.base)
  root.style.setProperty('--color-raised', palette.raised)
  root.style.setProperty('--color-raised-2', palette.raised2)
  root.style.setProperty('--color-fg', palette.fg)
  root.style.setProperty('--color-dim', palette.dim)
  root.style.setProperty('--color-line', palette.line)
  root.style.setProperty('--color-line-strong', palette.lineStrong)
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
      eqPreset: DEFAULT_EQ_PRESET,
      eqGains: [...DEFAULT_EQ_GAINS],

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
      setEqPreset: (preset) => {
        const gains = preset === 'custom' ? get().eqGains : [...EQ_PRESETS[preset]]
        set({ eqPreset: preset, eqGains: gains })
        syncEqualizer(gains)
      },
      setEqGain: (index, db) => {
        const gains = get().eqGains.slice()
        if (index < 0 || index >= gains.length) return
        gains[index] = Math.min(EQ_MAX_DB, Math.max(EQ_MIN_DB, Math.round(db)))
        set({ eqPreset: 'custom', eqGains: gains })
        syncEqualizer(gains)
      },
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      onRehydrateStorage: () => (state) => {
        applyAppearance(state?.theme ?? DEFAULT_THEME, state?.accent ?? DEFAULT_ACCENT)
        applyLanguage(state?.language ?? DEFAULT_LANGUAGE)
        // Seed the saved curve; the graph itself is built on the first playback gesture.
        setEqGains(state?.eqGains ?? DEFAULT_EQ_GAINS)
      },
    },
  ),
)
