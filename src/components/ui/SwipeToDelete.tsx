import { useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { TrashIcon } from '@/components/icons-extra'

/** Width of the revealed delete action, in px. Also the distance the content travels. */
const ACTION_WIDTH = 84
/** Movement needed before a gesture stops counting as a tap and becomes a swipe. */
const DRAG_START = 8
/** Collapse duration. Must match the height/opacity transition below. */
const COLLAPSE_MS = 300
/** Same easing as the sheets, so every motion in the app feels related. */
const EASE = 'ease-[cubic-bezier(0.32,0.72,0,1)]'

interface Gesture {
  id: number
  x: number
  y: number
  base: number
  axis: 'idle' | 'x'
}

interface SwipeToDeleteProps {
  /** Accessible name for the revealed action. */
  label: string
  onDelete: () => void
  /** Optional gate (e.g. a confirmation). Returning false snaps the row shut instead of deleting. */
  confirm?: () => boolean
  children: ReactNode
}

/** Never drags right past the closed position, with a little give when pulled past the action. */
function clampOffset(value: number): number {
  if (value > 0) return 0
  if (value < -ACTION_WIDTH) return -ACTION_WIDTH + (value + ACTION_WIDTH) * 0.2
  return value
}

/**
 * Swipe-left reveal for a list row. The content tracks the finger on the horizontal axis only:
 * `touch-action: pan-y` lets the browser keep vertical scrolling, and an axis lock hands the
 * gesture back the moment a drag turns vertical. The action slides in from the right edge with the
 * same easing as the sheets, and deleting collapses the row before the store updates, so the list
 * closes the gap instead of jumping.
 */
export function SwipeToDelete({ label, onDelete, confirm, children }: SwipeToDeleteProps) {
  const root = useRef<HTMLDivElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const offsetRef = useRef(0)
  const swiped = useRef(false)
  const closing = useRef(false)
  const [offset, setOffset] = useState(0)
  const [dragging, setDragging] = useState(false)

  const open = offset <= -ACTION_WIDTH + 0.5
  const progress = Math.min(1, -offset / ACTION_WIDTH)

  /** Write the live position to the ref first: pointer events can outrun React's renders. */
  const snap = (value: number) => {
    offsetRef.current = value
    setOffset(value)
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (closing.current || (event.pointerType === 'mouse' && event.button !== 0)) return
    swiped.current = false
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, base: offsetRef.current, axis: 'idle' }
  }

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = gesture.current
    if (!state || state.id !== event.pointerId) return
    const dx = event.clientX - state.x
    const dy = event.clientY - state.y

    if (state.axis === 'idle') {
      if (Math.abs(dx) < DRAG_START && Math.abs(dy) < DRAG_START) return
      // Vertical wins: the page is scrolling, so this gesture was never ours.
      if (Math.abs(dy) >= Math.abs(dx)) {
        gesture.current = null
        return
      }
      state.axis = 'x'
      swiped.current = true
      setDragging(true)
      event.currentTarget.setPointerCapture(event.pointerId)
    }

    snap(clampOffset(state.base + dx))
  }

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const state = gesture.current
    gesture.current = null
    if (!state || state.axis !== 'x') return
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    // Snap to whichever end is closer.
    snap(offsetRef.current <= -ACTION_WIDTH / 2 ? -ACTION_WIDTH : 0)
  }

  /** A drag ends in a click; swallow it so the row doesn't also start playing. */
  const onClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (closing.current || swiped.current) {
      swiped.current = false
      event.preventDefault()
      event.stopPropagation()
      return
    }
    // While open, the first tap anywhere else just closes the row.
    if (!open) return
    if (event.target instanceof Element && event.target.closest('[data-swipe-action]')) return
    event.preventDefault()
    event.stopPropagation()
    snap(0)
  }

  const onDeleteClick = () => {
    if (closing.current) return
    if (confirm && !confirm()) {
      snap(0)
      return
    }
    const node = root.current
    closing.current = true
    if (!node) {
      onDelete()
      return
    }
    // Freeze the measured height so the collapse has a value to animate from.
    node.style.height = `${node.offsetHeight}px`
    void node.offsetHeight
    node.style.opacity = '0'
    node.style.height = '0px'
    window.setTimeout(onDelete, COLLAPSE_MS)
  }

  const slide = dragging ? 'transition-none' : `transition-transform duration-300 ${EASE} motion-reduce:transition-none`

  return (
    <div
      ref={root}
      onClickCapture={onClickCapture}
      className="relative overflow-hidden transition-[height,opacity] duration-300 ease-out motion-reduce:transition-none"
    >
      {/* Slides in from the right edge as the content moves, so it never shows through the row. */}
      <button
        type="button"
        data-swipe-action
        aria-label={label}
        title={label}
        aria-hidden={!open}
        tabIndex={open ? 0 : -1}
        onClick={onDeleteClick}
        style={{
          width: ACTION_WIDTH,
          opacity: 0.4 + progress * 0.6,
          transform: `translate3d(${ACTION_WIDTH + offset}px,0,0)`,
        }}
        className={`absolute inset-y-0 right-0 flex items-center justify-center bg-gradient-to-l from-red-600 to-red-500 text-white ${
          open ? '' : 'pointer-events-none'
        } ${slide}`}
      >
        <TrashIcon size={18} className="drop-shadow-sm" style={{ transform: `scale(${0.75 + progress * 0.25})` }} />
      </button>

      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        style={{ transform: `translate3d(${offset}px,0,0)`, touchAction: 'pan-y' }}
        className={`relative select-none ${slide}`}
      >
        {children}
      </div>
    </div>
  )
}
