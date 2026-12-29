import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange } from '@/lib/accountScope'

/** Every rebindable action. The id is stable and also keys the i18n label in the cheatsheet. */
export type ShortcutAction =
  | 'playPause'
  | 'seekBack'
  | 'seekForward'
  | 'volumeUp'
  | 'volumeDown'
  | 'mute'
  | 'next'
  | 'prev'
  | 'lyrics'
  | 'repeat'
  | 'shuffle'
  | 'fullscreen'
  | 'settings'
  | 'search'
  | 'help'
  | 'queue'
  | 'like'
  | 'close'

/** The `KeyboardEvent.key` bound to each action. An empty string means "unbound". */
export type Bindings = Record<ShortcutAction, string>

/** Factory-fresh bindings, and the target of "Reset to defaults". */
export const DEFAULT_BINDINGS: Bindings = {
  playPause: ' ',
  seekBack: 'ArrowLeft',
  seekForward: 'ArrowRight',
  volumeUp: 'ArrowUp',
  volumeDown: 'ArrowDown',
  mute: 'm',
  next: 'n',
  prev: 'p',
  lyrics: 'l',
  repeat: 'r',
  shuffle: 'z',
  fullscreen: 'f',
  settings: 's',
  search: 'k',
  help: 'h',
  queue: 'q',
  like: 'v',
  close: 'Escape',
}

/**
 * Fold a `KeyboardEvent.key` into the value we store, so bindings compare the way a user expects:
 * letters are case-insensitive ('M' from Shift+M still matches 'm'), everything else is verbatim.
 */
export function normalizeKey(key: string): string {
  return key.length === 1 && /[a-zA-Z]/.test(key) ? key.toLowerCase() : key
}

/**
 * Layout-independent key for a keyboard event: letters and digits are taken from the physical key
 * (`event.code`), so the same shortcut fires on English, Russian, Uzbek and other layouts. Other
 * keys fall back to `event.key` (Space, arrows, Escape, …).
 */
export function eventKey(e: KeyboardEvent): string {
  const code = e.code
  if (code.startsWith('Key') && code.length === 4) return code.charAt(3).toLowerCase()
  if (code.startsWith('Digit') && code.length === 6) return code.charAt(5)
  return e.key
}

/** The action currently bound to `key`, or `undefined` when nothing matches. */
export function actionForKey(bindings: Bindings, key: string): ShortcutAction | undefined {
  const pressed = normalizeKey(key)
  if (!pressed) return undefined
  return (Object.keys(bindings) as ShortcutAction[]).find(
    (action) => normalizeKey(bindings[action]) === pressed,
  )
}

interface ShortcutsState {
  bindings: Bindings
  /** The action awaiting a new key in the cheatsheet, or null when not capturing. Not persisted. */
  rebinding: ShortcutAction | null
  startRebind: (action: ShortcutAction) => void
  cancelRebind: () => void
  /** Bind `key` to `action`, swapping with whichever action held it so no two share a key. */
  assign: (action: ShortcutAction, key: string) => void
  reset: () => void
}

const STORAGE_KEY = 'monolith:shortcuts'

export const useShortcuts = create<ShortcutsState>()(
  persist(
    (set) => ({
      bindings: { ...DEFAULT_BINDINGS },
      rebinding: null,
      startRebind: (action) => set({ rebinding: action }),
      cancelRebind: () => set({ rebinding: null }),
      assign: (action, key) =>
        set((state) => {
          const normalized = normalizeKey(key)
          const next = { ...state.bindings }
          // Swap rather than drop: whoever held `key` inherits this action's old key, so every
          // action keeps a working binding and the change is trivially reversible with Reset.
          const holder = (Object.keys(next) as ShortcutAction[]).find(
            (other) => other !== action && normalizeKey(next[other]) === normalized,
          )
          const previous = next[action]
          next[action] = normalized
          if (holder) next[holder] = previous
          return { bindings: next, rebinding: null }
        }),
      reset: () => set({ bindings: { ...DEFAULT_BINDINGS }, rebinding: null }),
    }),
    {
      name: STORAGE_KEY,
      storage: createScopedStorage(() => localStorage),
      // Only the bindings are durable; the transient rebinding flag stays in memory.
      partialize: (state) => ({ bindings: state.bindings }),
      version: 1,
      // Migrate older persisted bindings (search '/' and help '?') to the new single-press defaults.
      migrate: (persisted) => {
        const state = (persisted as { bindings?: Partial<Bindings> } | undefined) ?? {}
        const bindings = { ...(state.bindings ?? {}) }
        if (bindings.search === '/') bindings.search = 'k'
        if (bindings.help === '?') bindings.help = 'h'
        return { ...state, bindings }
      },
      // Merge over the defaults so an older save (or a newly added action) is always complete.
      merge: (persisted, current) => {
        const saved = (persisted as { bindings?: Partial<Bindings> } | undefined)?.bindings
        const migrated: Partial<Bindings> = { ...saved }
        if (migrated.search === '/') migrated.search = 'k'
        if (migrated.help === '?') migrated.help = 'h'
        return { ...current, bindings: { ...DEFAULT_BINDINGS, ...migrated } }
      },
    },
  ),
)

// Keyboard bindings are per account: reset and load the new account's own bindings on a switch.
onScopeChange(() => {
  useShortcuts.setState({ bindings: { ...DEFAULT_BINDINGS }, rebinding: null })
  void useShortcuts.persist.rehydrate()
})
