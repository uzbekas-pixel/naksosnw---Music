import { create } from 'zustand'

interface UiState {
  /** The library drawer (search + full track list). Opened from the home screen or the "/" shortcut. */
  libraryOpen: boolean
  openLibrary: () => void
  closeLibrary: () => void
}

/** Small cross-component UI state that is not worth lifting into a view's props. */
export const useUi = create<UiState>((set) => ({
  libraryOpen: false,
  openLibrary: () => set({ libraryOpen: true }),
  closeLibrary: () => set({ libraryOpen: false }),
}))
