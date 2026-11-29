import { useRef, type TouchEvent } from 'react'

export type SwipeDirection = 'left' | 'right' | 'up' | 'down'

interface SwipeOptions {
  /** Axis the gesture is read on. Defaults to horizontal. */
  axis?: 'horizontal' | 'vertical'
  /** Minimum travel along the axis (px) for the gesture to count. */
  threshold?: number
  /** Axis travel must exceed cross-axis travel by this factor, so diagonal drags don't misfire. */
  dominance?: number
  /** Return false to ignore a gesture starting on this target (e.g. a button or a scrolled region). */
  canStart?: (target: EventTarget | null) => boolean
  onSwipe: (direction: SwipeDirection, delta: number) => void
}

/**
 * Pointer-free swipe detection built on touch events + `touch-action` (see the `touch-pan-y`
 * utility on the host element). Only reads the axis it's told to, so a horizontal gesture never
 * steals a vertical scroll and vice-versa.
 */
export function useSwipe({
  axis = 'horizontal',
  threshold = 48,
  dominance = 1.2,
  canStart,
  onSwipe,
}: SwipeOptions) {
  const start = useRef<{ x: number; y: number } | null>(null)
  // Set when a swipe just fired, so the trailing synthetic `click` can be swallowed.
  const swiped = useRef(false)

  const onTouchStart = (e: TouchEvent) => {
    swiped.current = false
    const touch = e.touches[0]
    start.current =
      touch && (!canStart || canStart(e.target)) ? { x: touch.clientX, y: touch.clientY } : null
  }

  const onTouchEnd = (e: TouchEvent) => {
    const from = start.current
    start.current = null
    const touch = e.changedTouches[0]
    if (!from || !touch) return

    const dx = touch.clientX - from.x
    const dy = touch.clientY - from.y
    const along = axis === 'horizontal' ? dx : dy
    const across = axis === 'horizontal' ? dy : dx

    if (Math.abs(along) < threshold || Math.abs(along) < Math.abs(across) * dominance) return

    swiped.current = true
    const direction: SwipeDirection =
      axis === 'horizontal' ? (along > 0 ? 'right' : 'left') : along > 0 ? 'down' : 'up'
    onSwipe(direction, along)
  }

  /** Call from `onClick`: returns true once if a swipe just happened, so the tap is ignored. */
  const takeSwipe = () => {
    if (!swiped.current) return false
    swiped.current = false
    return true
  }

  return { onTouchStart, onTouchEnd, takeSwipe }
}
