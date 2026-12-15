import { create } from 'zustand'

/**
 * Shared status for the global artist / track overrides. The Admin Panel reads this so a failed
 * Supabase load or save is visible in the UI instead of only appearing in the console.
 */
interface OverrideStatusState {
  /** True while a full refresh is in flight. */
  loading: boolean
  /** Last cloud error, already formatted for display; `null` when the last refresh succeeded. */
  error: string | null
  setLoading: (loading: boolean) => void
  setError: (error: string | null) => void
}

export const useOverrideStatus = create<OverrideStatusState>((set) => ({
  loading: false,
  error: null,
  setLoading: (loading) => set({ loading }),
  setError: (error) => set({ error }),
}))
