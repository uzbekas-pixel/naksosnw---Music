import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { EQ_MAX_DB, EQ_MIN_DB, activateAudioGraph, setEqGains, setReverbMix } from '@/audio/graph'
import { engine } from '@/audio/engine'
import type { TKey } from '@/lib/i18n'

export type ThemeKey = 'obsidian' | 'carbon' | 'midnight' | 'light'
export type AudioQuality = 'normal' | 'high' | 'lossless'
/** Interface language. User content (titles, artists, playlist names) is never translated. */
export type Language = 'en' | 'uz' | 'ru'

export type EqPreset = 'flat' | 'bassBoost' | 'vocal' | 'pop' | 'rock' | 'electronic' | 'custom'

/** Speed/vibe presets. Anything tweaked by hand becomes 'custom'. */
export type VibePreset = 'normal' | 'slowed' | 'nightcore' | 'custom'

/** Playback-speed slider bounds. */
export const SPEED_MIN = 0.5
export const SPEED_MAX = 1.5
export const SPEED_STEP = 0.05

/** The three one-tap vibes: speed, pitch behaviour and reverb wet amount. */
export const VIBE_MODES: Record<Exclude<VibePreset, 'custom'>, { rate: number; preservePitch: boolean; reverbMix: number }> = {
  normal: { rate: 1, preservePitch: true, reverbMix: 0 },
  slowed: { rate: 0.85, preservePitch: false, reverbMix: 0.35 },
  nightcore: { rate: 1.2, preservePitch: false, reverbMix: 0 },
}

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

const DEFAULT_VIBE: VibePreset = 'normal'
const DEFAULT_PLAYBACK_RATE = VIBE_MODES.normal.rate
const DEFAULT_PRESERVES_PITCH = VIBE_MODES.normal.preservePitch
const DEFAULT_REVERB_MIX = VIBE_MODES.normal.reverbMix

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
  /** Playback speed multiplier (0.5–1.5). */
  playbackRate: number
  /** When false, changing the speed shifts pitch (vinyl/tape feel); true keeps the pitch locked. */
  preservesPitch: boolean
  /** Reverb wet amount, 0 (dry) – 1 (fully wet). */
  reverbMix: number
  /** The active quick vibe, or 'custom' once a control is tweaked by hand. */
  vibePreset: VibePreset
  setTheme: (theme: ThemeKey) => void
  setAccent: (accent: string) => void
  setQuality: (quality: AudioQuality) => void
  setCrossfade: (seconds: number) => void
  setLanguage: (language: Language) => void
  setEqPreset: (preset: EqPreset) => void
  setEqGain: (index: number, db: number) => void
  setVibePreset: (preset: Exclude<VibePreset, 'custom'>) => void
  setPlaybackRate: (rate: number) => void
  setPreservesPitch: (preserve: boolean) => void
  setReverbMix: (mix: number) => void
}

/** Push the curve into the Web Audio graph, building it on first use. */
function syncEqualizer(gains: number[]): void {
  setEqGains(gains)
  void activateAudioGraph()
}

/** Apply speed / pitch to the element and the reverb wet mix to the graph. */
function syncVibe(rate: number, preservePitch: boolean, reverbMix: number): void {
  engine.setPlaybackRate(rate)
  engine.setPreservesPitch(preservePitch)
  setReverbMix(reverbMix)
  // The reverb lives in the shared graph; build it on first use just like the equalizer.
  if (reverbMix > 0) void activateAudioGraph()
}

/** Contrast-safe inks for accent-filled surfaces. */
const ON_ACCENT_LIGHT = '#FFFFFF'
const ON_ACCENT_DARK = '#09090B'

/** Parse `#RGB` / `#RRGGBB` into an sRGB triple; `undefined` when the value isn't a plain hex. */
function hexToRgb(hex: string): [number, number, number] | undefined {
  const value = hex.trim().replace(/^#/, '')
  const full = value.length === 3 ? value.replace(/./g, (c) => c + c) : value
  if (!/^[0-9a-f]{6}$/i.test(full)) return undefined
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)]
}

/** WCAG 2.1 relative luminance: 0 = black, 1 = white. */
export function relativeLuminance(hex: string): number | undefined {
  const rgb = hexToRgb(hex)
  if (!rgb) return undefined
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/**
 * Ink colour that stays legible on top of an accent fill: crisp white on dark / medium-dark
 * accents (violet, indigo, crimson), near-black only on genuinely bright ones (amber, cyan).
 */
export function onAccentFor(accent: string): string {
  const luminance = relativeLuminance(accent)
  return luminance !== undefined && luminance <= 0.5 ? ON_ACCENT_LIGHT : ON_ACCENT_DARK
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
  root.style.setProperty('--color-on-accent', onAccentFor(accent))
  // Keep native widgets (scrollbars, form controls, the UA `buttontext` fallback) in the same
  // light/dark mode as the theme, so their text can never go dark on a dark surface.
  root.style.colorScheme = theme === 'light' ? 'light' : 'dark'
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
      playbackRate: DEFAULT_PLAYBACK_RATE,
      preservesPitch: DEFAULT_PRESERVES_PITCH,
      reverbMix: DEFAULT_REVERB_MIX,
      vibePreset: DEFAULT_VIBE,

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
      setVibePreset: (preset) => {
        const mode = VIBE_MODES[preset]
        set({ vibePreset: preset, playbackRate: mode.rate, preservesPitch: mode.preservePitch, reverbMix: mode.reverbMix })
        syncVibe(mode.rate, mode.preservePitch, mode.reverbMix)
      },
      setPlaybackRate: (rate) => {
        const clamped = Math.min(SPEED_MAX, Math.max(SPEED_MIN, Math.round(rate / SPEED_STEP) * SPEED_STEP))
        set({ playbackRate: clamped, vibePreset: 'custom' })
        syncVibe(clamped, get().preservesPitch, get().reverbMix)
      },
      setPreservesPitch: (preserve) => {
        set({ preservesPitch: preserve, vibePreset: 'custom' })
        syncVibe(get().playbackRate, preserve, get().reverbMix)
      },
      setReverbMix: (mix) => {
        const clamped = Math.min(1, Math.max(0, mix))
        set({ reverbMix: clamped, vibePreset: 'custom' })
        syncVibe(get().playbackRate, get().preservesPitch, clamped)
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
        // Restore the saved speed / pitch / reverb on the audio element and the graph.
        syncVibe(state?.playbackRate ?? DEFAULT_PLAYBACK_RATE, state?.preservesPitch ?? DEFAULT_PRESERVES_PITCH, state?.reverbMix ?? DEFAULT_REVERB_MIX)
      },
    },
  ),
)
