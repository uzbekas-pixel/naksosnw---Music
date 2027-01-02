import { useCallback, useEffect, useRef, useState } from 'react'

const EXIT_MS = 170

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/**
 * Keep a modal or overlay mounted for a short close animation, then call `onClose`.
 * Reduced-motion users close immediately with no delay.
 */
export function useExitPresence(onClose: () => void, duration = EXIT_MS) {
  const [closing, setClosing] = useState(false)
  const timerRef = useRef<number | null>(null)
  const onCloseRef = useRef(onClose)
  const closingRef = useRef(false)

  useEffect(() => {
    onCloseRef.current = onClose
  }, [onClose])

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
        timerRef.current = null
      }
    },
    [],
  )

  const requestClose = useCallback(() => {
    if (closingRef.current) return
    if (prefersReducedMotion()) {
      onCloseRef.current()
      return
    }
    closingRef.current = true
    setClosing(true)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      closingRef.current = false
      onCloseRef.current()
    }, duration)
  }, [duration])

  return { closing, requestClose }
}
