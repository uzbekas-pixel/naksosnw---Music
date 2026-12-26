import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'

const STORAGE_KEY = 'monolith:lyrics-video-bg:v1'
const CHANGE_EVENT = 'monolith:lyrics-video-bg-change'
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)'

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(REDUCED_MOTION).matches
  )
}

/** Current toggle value: stored preference first, otherwise OFF for reduced-motion users. */
export function readAmbientVideoEnabled(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === '1') return true
    if (raw === '0') return false
  } catch {
    /* storage blocked: use the default */
  }
  return !prefersReducedMotion()
}

function writeAmbientVideoEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0')
  } catch {
    /* storage blocked: the in-memory state still works for this session */
  }
  window.dispatchEvent(new Event(CHANGE_EVENT))
}

/** Persisted ambient video background preference, shared by every Lyrics View instance. */
export function useAmbientVideoEnabled(): [boolean, (next: boolean) => void] {
  const [enabled, setEnabled] = useState(readAmbientVideoEnabled)
  useEffect(() => {
    const sync = () => setEnabled(readAmbientVideoEnabled())
    window.addEventListener('storage', sync)
    window.addEventListener(CHANGE_EVENT, sync)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener(CHANGE_EVENT, sync)
    }
  }, [])
  const update = useCallback((next: boolean) => {
    writeAmbientVideoEnabled(next)
    setEnabled(next)
  }, [])
  return [enabled, update]
}

/** Live media-query match (used to know whether this Lyrics View is the visible desktop/mobile one). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
      const media = window.matchMedia(query)
      media.addEventListener('change', onChange)
      return () => media.removeEventListener('change', onChange)
    },
    () =>
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia(query).matches,
    () => false,
  )
}
