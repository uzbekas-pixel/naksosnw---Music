import { create } from 'zustand'

interface UiState {
  /** The full-screen "now playing" sheet, opened from the mini-bar or the home hero card. */
  nowPlayingOpen: boolean
  openNowPlaying: () => void
  closeNowPlaying: () => void
  /** The library drawer (search + full track list). Opened from the home screen or the "/" shortcut. */
  libraryOpen: boolean
  openLibrary: () => void
  closeLibrary: () => void
  /** The "Guess the Track" mini-game modal, opened from the header. */
  gameOpen: boolean
  openGame: () => void
  closeGame: () => void
  /** The keyboard-shortcuts cheatsheet, toggled with "?". */
  shortcutsOpen: boolean
  openShortcuts: () => void
  closeShortcuts: () => void
  /** The local profile drawer, opened from the header avatar. */
  profileOpen: boolean
  openProfile: () => void
  closeProfile: () => void
}

/** Small cross-component UI state that is not worth lifting into a view's props. */
export const useUi = create<UiState>((set) => ({
  nowPlayingOpen: false,
  openNowPlaying: () => set({ nowPlayingOpen: true }),
  closeNowPlaying: () => set({ nowPlayingOpen: false }),
  libraryOpen: false,
  openLibrary: () => set({ libraryOpen: true }),
  closeLibrary: () => set({ libraryOpen: false }),
  gameOpen: false,
  openGame: () => set({ gameOpen: true }),
  closeGame: () => set({ gameOpen: false }),
  shortcutsOpen: false,
  openShortcuts: () => set({ shortcutsOpen: true }),
  closeShortcuts: () => set({ shortcutsOpen: false }),
  profileOpen: false,
  openProfile: () => set({ profileOpen: true }),
  closeProfile: () => set({ profileOpen: false }),
}))
