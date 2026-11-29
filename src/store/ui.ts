import { create } from 'zustand'

interface UiState {
  /** The library drawer (search + full track list). Opened from the home screen or the "/" shortcut. */
  libraryOpen: boolean
  openLibrary: () => void
  closeLibrary: () => void
  /** The "Guess the Track" mini-game modal, opened from the header. */
  gameOpen: boolean
  openGame: () => void
  closeGame: () => void
}

/** Small cross-component UI state that is not worth lifting into a view's props. */
export const useUi = create<UiState>((set) => ({
  libraryOpen: false,
  openLibrary: () => set({ libraryOpen: true }),
  closeLibrary: () => set({ libraryOpen: false }),
  gameOpen: false,
  openGame: () => set({ gameOpen: true }),
  closeGame: () => set({ gameOpen: false }),
}))
