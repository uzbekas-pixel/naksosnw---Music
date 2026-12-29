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
  /** The account profile modal, opened from the header account button when signed in. */
  profileOpen: boolean
  openProfile: () => void
  closeProfile: () => void
  /** The cloud account / auth modal, opened from the header account button. */
  authOpen: boolean
  openAuth: () => void
  closeAuth: () => void
  /** The listening-history bottom sheet (queue + recently played), also opened from the profile. */
  queueOpen: boolean
  openQueue: () => void
  closeQueue: () => void
  /** The lyrics panel inside the now-playing sheet, toggled with "L" or the sheet's own button. */
  lyricsOpen: boolean
  openLyrics: () => void
  closeLyrics: () => void
  toggleLyrics: () => void
  /** True while a direct conversation thread is open in Chat; hides the mobile bottom nav. */
  chatThreadOpen: boolean
  setChatThreadOpen: (open: boolean) => void
}

/** Small cross-component UI state that is not worth lifting into a view's props. */
export const useUi = create<UiState>((set) => ({
  nowPlayingOpen: false,
  openNowPlaying: () => set({ nowPlayingOpen: true }),
  // Collapsing the sheet also drops the lyrics panel, so it never reopens mid-song.
  closeNowPlaying: () => set({ nowPlayingOpen: false, lyricsOpen: false }),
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
  authOpen: false,
  openAuth: () => set({ authOpen: true }),
  closeAuth: () => set({ authOpen: false }),
  queueOpen: false,
  openQueue: () => set({ queueOpen: true }),
  closeQueue: () => set({ queueOpen: false }),
  lyricsOpen: false,
  openLyrics: () => set({ lyricsOpen: true }),
  closeLyrics: () => set({ lyricsOpen: false }),
  toggleLyrics: () => set((s) => ({ lyricsOpen: !s.lyricsOpen })),
  chatThreadOpen: false,
  setChatThreadOpen: (open) => set({ chatThreadOpen: open }),
}))
