import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange } from '@/lib/accountScope'
import { EQ_MAX_DB, EQ_MIN_DB, activateAudioGraph, setEqGains, setReverbMix } from '@/audio/graph'
import { engine } from '@/audio/engine'
import type { TKey } from '@/lib/i18n'
import { applySeasonEffect } from '@/lib/seasonal'

export type ThemeKey = 'obsidian' | 'carbon' | 'midnight' | 'light'
export type AudioQuality = 'normal' | 'high' | 'lossless'
/** Interface language. User content (titles, artists, playlist names) is never translated. */
export type Language = 'en' | 'uz' | 'ru'

/** Curated UI typefaces. */
export type FontKey = 'default' | 'geometric' | 'editorial' | 'mono' | 'display'

export interface FontOption {
  id: FontKey
  labelKey: TKey
  /**
   * Every stack leads with a bundled face (Geist) where sensible and otherwise walks through widely
   * installed system faces, so Latin, Cyrillic and Uzbek glyphs (`o'`, `g'`, `sh`, `ch`) always
   * resolve — a missing glyph falls through to the next family in the list.
   */
  stack: string
}

/** The selectable fonts, in picker order. */
export const FONTS: readonly FontOption[] = [
  { id: 'default', labelKey: 'settings.font.default', stack: '"Geist Variable", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif' },
  { id: 'geometric', labelKey: 'settings.font.geometric', stack: '"Century Gothic", "Avenir Next", "Futura", "Trebuchet MS", "Geist Variable", ui-sans-serif, system-ui, sans-serif' },
  { id: 'editorial', labelKey: 'settings.font.editorial', stack: 'Georgia, "Times New Roman", "Noto Serif", ui-serif, serif' },
  { id: 'mono', labelKey: 'settings.font.mono', stack: '"Geist Mono Variable", ui-monospace, "SF Mono", Consolas, "Cascadia Mono", Menlo, monospace' },
  { id: 'display', labelKey: 'settings.font.display', stack: '"SF Pro Display", "Segoe UI Variable Display", "Segoe UI", "Geist Variable", ui-sans-serif, system-ui, sans-serif' },
]

/** Which custom backdrop layer (if any) is shown behind the app. */
export type BackdropKind = 'none' | 'image' | 'video'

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
const DEFAULT_FONT: FontKey = 'default'
const DEFAULT_BACKDROP_KIND: BackdropKind = 'none'
const STORAGE_KEY = 'monolith:settings'

/** Factory-fresh preference values, used when the active account has no saved settings yet. */
const DEFAULT_SETTINGS = {
  theme: DEFAULT_THEME,
  accent: DEFAULT_ACCENT,
  quality: 'high' as AudioQuality,
  crossfade: 0,
  language: DEFAULT_LANGUAGE,
  eqPreset: DEFAULT_EQ_PRESET,
  eqGains: [...DEFAULT_EQ_GAINS],
  playbackRate: DEFAULT_PLAYBACK_RATE,
  preservesPitch: DEFAULT_PRESERVES_PITCH,
  reverbMix: DEFAULT_REVERB_MIX,
  vibePreset: DEFAULT_VIBE,
  fontFamily: DEFAULT_FONT,
  backdropKind: DEFAULT_BACKDROP_KIND,
  backdropImage: null as string | null,
  backdropVideo: null as string | null,
  seasonalSnow: true,
  holidayEffects: true,
}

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
  /** UI typeface preference. */
  fontFamily: FontKey
  /** Which custom backdrop is active (none / a still image / a muted looping video). */
  backdropKind: BackdropKind
  /** Custom background image as a URL or a stored data URL; null when unset. */
  backdropImage: string | null
  /** Custom background video as a URL or a stored data URL; null when unset. */
  backdropVideo: string | null
  /** Base calendar seasons: winter snow, spring petals, summer rays, autumn leaves. */
  seasonalSnow: boolean
  /** Calendar holiday overlays: New Year, Valentine's Day, Women's Day, Navruz, Halloween. */
  holidayEffects: boolean
  setTheme: (theme: ThemeKey) => void
  setAccent: (accent: string) => void
  setQuality: (quality: AudioQuality) => void
  setCrossfade: (seconds: number) => void
  setLanguage: (language: Language) => void
  setEqPreset: (preset: EqPreset) => void
  setEqGain: (index: number, db: number) => void
  /** Apply a whole curve at once (used when recalling a saved track/artist acoustic profile). */
  setEqCurve: (preset: EqPreset, gains: number[]) => void
  setVibePreset: (preset: Exclude<VibePreset, 'custom'>) => void
  setPlaybackRate: (rate: number) => void
  setPreservesPitch: (preserve: boolean) => void
  setReverbMix: (mix: number) => void
  setFontFamily: (font: FontKey) => void
  /** Set (or clear with null) the custom background image; enables the image backdrop. */
  setBackdropImage: (src: string | null) => void
  /** Set (or clear with null) the custom background video; enables the video backdrop. */
  setBackdropVideo: (src: string | null) => void
  /** Drop both custom backdrops and return to the plain theme background. */
  resetBackdrop: () => void
  setSeasonalSnow: (seasonalSnow: boolean) => void
  setHolidayEffects: (holidayEffects: boolean) => void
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
export function applyAppearance(theme: ThemeKey, accent: string, backdropActive = false): void {
  if (typeof document === 'undefined') return
  const palette = THEMES[theme] ?? THEMES[DEFAULT_THEME]
  const root = document.documentElement
  // While a custom backdrop is behind the app the surfaces turn translucent so it shows through
  // everywhere (shell, drawers, cards), not just at the edges. The canvas — which seeds the page
  // background — stays fully opaque so the page still reads correctly if the media never loads.
  root.style.setProperty('--color-canvas', palette.base)
  root.style.setProperty('--color-base', surfaceTint(palette.base, SURFACE_MIX.base, backdropActive))
  root.style.setProperty('--color-raised', surfaceTint(palette.raised, SURFACE_MIX.raised, backdropActive))
  root.style.setProperty('--color-raised-2', surfaceTint(palette.raised2, SURFACE_MIX.raised2, backdropActive))
  root.style.setProperty('--color-fg', palette.fg)
  root.style.setProperty('--color-dim', palette.dim)
  root.style.setProperty('--color-line', palette.line)
  root.style.setProperty('--color-line-strong', palette.lineStrong)
  root.style.setProperty('--color-accent', accent)
  root.style.setProperty('--color-on-accent', onAccentFor(accent))
  // Theme-aware surface shadows: light mode uses a soft neutral lift instead of the dark mode's
  // deep black halo, so floating cards and the mobile player bar never look harsh on pale surfaces.
  const isLight = theme === 'light'
  root.dataset.theme = theme
  root.style.setProperty(
    '--shadow-float',
    isLight
      ? '0 6px 22px rgba(18,18,21,0.10), 0 0 0 1px rgba(18,18,21,0.06)'
      : '0 8px 32px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,255,255,0.08)',
  )
  root.style.setProperty(
    '--shadow-player',
    isLight ? '0 4px 16px -8px rgba(18,18,21,0.18)' : '0 10px 30px -14px rgba(0,0,0,0.75)',
  )
  // Keep native widgets (scrollbars, form controls, the UA `buttontext` fallback) in the same
  // light/dark mode as the theme, so their text can never go dark on a dark surface.
  root.style.colorScheme = theme === 'light' ? 'light' : 'dark'
  // Keep the browser UI (address bar / PWA chrome) in the same surface as the active theme.
  const themeColor = document.querySelector('meta[name="theme-color"]')
  if (themeColor) themeColor.setAttribute('content', palette.base)
}

/**
 * How opaque each surface stays while a custom backdrop is active, as a percentage of its theme
 * colour. Deliberately low, so the photo or clip reads clearly through the shell, drawers, cards
 * and detail views instead of being buried under a dark box; copy stays legible because the scrim
 * is light and `[data-backdrop='on']` adds a theme-adaptive text shadow (see index.css).
 */
const SURFACE_MIX = { base: 34, raised: 28, raised2: 44 } as const

/** The theme colour at full strength, or a translucent tint of it while a backdrop is active. */
function surfaceTint(color: string, percent: number, backdropActive: boolean): string {
  return backdropActive ? `color-mix(in srgb, ${color} ${percent}%, transparent)` : color
}

/** True when a custom backdrop is selected *and* actually has a source to render. */
export function hasCustomBackdrop(state: {
  backdropKind: BackdropKind
  backdropImage: string | null
  backdropVideo: string | null
}): boolean {
  if (state.backdropKind === 'video') return Boolean(state.backdropVideo)
  if (state.backdropKind === 'image') return Boolean(state.backdropImage)
  return false
}

/** Re-paint the document from the current store state (theme, accent and backdrop translucency). */
function syncAppearance(state: SettingsState): void {
  applyAppearance(state.theme, state.accent, hasCustomBackdrop(state))
}

/** Keep the document language in sync for screen readers and hyphenation. */
export function applyLanguage(language: Language): void {
  if (typeof document === 'undefined') return
  document.documentElement.lang = language
}

/** Override the UI typeface. Setting `--font-sans` at the root cascades to `body` and every
 * `font-sans` utility, so the whole interface (player, lyrics, lists) follows the preference. */
export function applyFont(font: FontKey): void {
  if (typeof document === 'undefined') return
  const stack = (FONTS.find((option) => option.id === font) ?? FONTS[0]).stack
  document.documentElement.style.setProperty('--font-sans', stack)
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
      fontFamily: DEFAULT_FONT,
      backdropKind: DEFAULT_BACKDROP_KIND,
      backdropImage: null,
      backdropVideo: null,
      seasonalSnow: true,
      holidayEffects: true,

      setTheme: (theme) => {
        set({ theme })
        syncAppearance(get())
      },
      setAccent: (accent) => {
        set({ accent })
        syncAppearance(get())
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
      setEqCurve: (preset, gains) => {
        const next = EQ_PRESETS.flat.map((_, i) => {
          const value = gains[i] ?? 0
          return Math.min(EQ_MAX_DB, Math.max(EQ_MIN_DB, Number.isFinite(value) ? Math.round(value) : 0))
        })
        set({ eqPreset: preset, eqGains: next })
        syncEqualizer(next)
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
      setFontFamily: (fontFamily) => {
        set({ fontFamily })
        applyFont(fontFamily)
      },
      setBackdropImage: (backdropImage) => {
        // Clearing the image falls back to a stored video (if any), else the plain theme background.
        const backdropKind: BackdropKind = backdropImage ? 'image' : get().backdropVideo ? 'video' : 'none'
        set({ backdropImage, backdropKind })
        syncAppearance(get())
      },
      setBackdropVideo: (backdropVideo) => {
        const backdropKind: BackdropKind = backdropVideo ? 'video' : get().backdropImage ? 'image' : 'none'
        set({ backdropVideo, backdropKind })
        syncAppearance(get())
      },
      resetBackdrop: () => {
        set({ backdropImage: null, backdropVideo: null, backdropKind: 'none' })
        syncAppearance(get())
      },
      setSeasonalSnow: (seasonalSnow) => {
        set({ seasonalSnow })
        applySeasonEffect(seasonalSnow, get().holidayEffects)
      },
      setHolidayEffects: (holidayEffects) => {
        set({ holidayEffects })
        applySeasonEffect(get().seasonalSnow, holidayEffects)
      },
    }),
    {
      name: STORAGE_KEY,
      storage: createScopedStorage(() => localStorage),
      version: 2,
      // Existing saved settings only had `seasonalSnow`; keep its value for base seasons and
      // default holiday overlays to on so the upgrade never silently drops effects.
      migrate: (persisted) => {
        const old = (persisted ?? {}) as Partial<SettingsState>
        return {
          ...old,
          seasonalSnow: typeof old.seasonalSnow === 'boolean' ? old.seasonalSnow : true,
          holidayEffects:
            typeof old.holidayEffects === 'boolean'
              ? old.holidayEffects
              : typeof old.seasonalSnow === 'boolean'
                ? old.seasonalSnow
                : true,
        } as SettingsState
      },
      onRehydrateStorage: () => (state) => {
        // A restored custom backdrop makes the surfaces translucent again from the very first paint.
        applyAppearance(
          state?.theme ?? DEFAULT_THEME,
          state?.accent ?? DEFAULT_ACCENT,
          state ? hasCustomBackdrop(state) : false,
        )
        applyLanguage(state?.language ?? DEFAULT_LANGUAGE)
        applyFont(state?.fontFamily ?? DEFAULT_FONT)
        applySeasonEffect(state?.seasonalSnow ?? true, state?.holidayEffects ?? true)
        // Seed the saved curve; the graph itself is built on the first playback gesture.
        setEqGains(state?.eqGains ?? DEFAULT_EQ_GAINS)
        // Restore the saved speed / pitch / reverb on the audio element and the graph.
        syncVibe(state?.playbackRate ?? DEFAULT_PLAYBACK_RATE, state?.preservesPitch ?? DEFAULT_PRESERVES_PITCH, state?.reverbMix ?? DEFAULT_REVERB_MIX)
      },
    },
  ),
)

// Re-assert the resolved theme/accent immediately at module load, before the first React paint, so
// the splash and every surface start with the saved colours instead of the CSS defaults.
if (typeof document !== 'undefined') {
  const initial = useSettings.getState()
  applyAppearance(initial.theme, initial.accent, hasCustomBackdrop(initial))
  applySeasonEffect(initial.seasonalSnow, initial.holidayEffects)
}

// Preferences are per account: reset to defaults and load the new account's own settings on a switch.
onScopeChange(() => {
  useSettings.setState({ ...DEFAULT_SETTINGS, eqGains: [...DEFAULT_EQ_GAINS] })
  void useSettings.persist.rehydrate()
})
