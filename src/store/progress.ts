import { create } from 'zustand'

interface ProgressState {
  currentTime: number
  duration: number
  /** True once the audio element/iframe reported its real duration, not just a metadata hint. */
  durationReady: boolean
  bufferedEnd: number
  setTime: (t: number) => void
  setDuration: (d: number) => void
  setBuffered: (b: number) => void
  reset: (durationHint?: number) => void
}

// High-frequency state (about 4 updates per second) lives in its own store,
// so only the progress bar / clock re-render, never the whole player.
export const useProgress = create<ProgressState>((set) => ({
  currentTime: 0,
  duration: 0,
  durationReady: false,
  bufferedEnd: 0,
  setTime: (currentTime) => set({ currentTime }),
  setDuration: (d) => { if (d > 0) set({ duration: d, durationReady: true }) }, // ignore NaN/0 reported during load
  setBuffered: (bufferedEnd) => set({ bufferedEnd }),
  reset: (durationHint = 0) => set({ currentTime: 0, duration: durationHint, durationReady: false, bufferedEnd: 0 }),
}))