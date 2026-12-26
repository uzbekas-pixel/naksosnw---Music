import { useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'

interface SliderProps {
  /** 0..1 */
  value: number
  /** 0..1 (optional buffered range, drawn behind the fill) */
  buffered?: number
  /** Fires continuously while dragging with the live value, then `null` when the drag ends. */
  onScrub?: (v: number | null) => void
  /** Fires once on release (or on a keypress) with the final value. */
  onCommit?: (v: number) => void
  disabled?: boolean
  label: string
  valueText?: string
  /** Keyboard step as a fraction of the range. */
  step?: number
  /** Tighter hit area, for dense surfaces like the slim bottom player bar. */
  compact?: boolean
  className?: string
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))

export function Slider({
  value,
  buffered = 0,
  onScrub,
  onCommit,
  disabled = false,
  label,
  valueText,
  step = 0.05,
  compact = false,
  className = '',
}: SliderProps) {
  const ref = useRef<HTMLDivElement>(null)
  // While dragging, the slider follows the pointer, not the (possibly lagging) `value` prop.
  const [drag, setDrag] = useState<number | null>(null)
  const shown = clamp01(drag ?? value)
  const pct = Math.round(shown * 1000) / 10

  const ratioAt = (clientX: number) => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect || rect.width === 0) return 0
    return clamp01((clientX - rect.left) / rect.width)
  }

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const v = ratioAt(e.clientX)
    setDrag(v)
    onScrub?.(v)
  }

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (drag === null) return
    const v = ratioAt(e.clientX)
    setDrag(v)
    onScrub?.(v)
  }

  const finish = (e: ReactPointerEvent<HTMLDivElement>, commit: boolean) => {
    if (drag === null) return
    const v = ratioAt(e.clientX)
    setDrag(null)
    onScrub?.(null)
    if (commit) onCommit?.(v)
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (disabled) return
    let next: number | null = null
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = value + step
        break
      case 'ArrowLeft':
      case 'ArrowDown':
        next = value - step
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = 1
        break
    }
    if (next === null) return
    e.preventDefault()
    onCommit?.(clamp01(next))
  }

  return (
    <div
      ref={ref}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-valuetext={valueText}
      aria-disabled={disabled}
      data-drag={drag !== null}
      className={`group relative flex w-full touch-none select-none items-center ${
        compact ? 'h-5' : 'h-7'
      } ${disabled ? 'opacity-40' : 'cursor-pointer'} ${className}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(e) => finish(e, true)}
      onPointerCancel={(e) => finish(e, false)}
      onKeyDown={onKeyDown}
    >
      <div className="relative h-[3px] w-full overflow-hidden rounded-full bg-line-strong transition-[height] duration-150 group-hover:h-1 group-focus-visible:h-1 group-data-[drag=true]:h-1 motion-reduce:transition-none">
        <div className="absolute inset-y-0 left-0 bg-fg/15" style={{ width: `${clamp01(buffered) * 100}%` }} />
        <div
          className="absolute inset-y-0 left-0 bg-fg transition-[background-color,box-shadow] duration-150 group-hover:bg-accent group-focus-visible:bg-accent group-data-[drag=true]:bg-accent group-hover:shadow-[0_0_10px_var(--color-accent)] group-data-[drag=true]:shadow-[0_0_10px_var(--color-accent)] motion-reduce:transition-none"
          style={{ width: `${pct}%` }}
        />
      </div>
      {/* Round fader thumb: appears on hover, focus or drag and grows slightly while dragging. */}
      <div
        className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent opacity-0 shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-accent)_22%,transparent)] transition-[opacity,transform] duration-150 group-hover:scale-100 group-hover:opacity-100 group-focus-visible:scale-100 group-focus-visible:opacity-100 group-data-[drag=true]:scale-110 group-data-[drag=true]:opacity-100 scale-75 motion-reduce:transition-none ${
          compact ? 'h-3 w-3' : 'h-3.5 w-3.5'
        }`}
        style={{ left: `${pct}%` }}
      />
    </div>
  )
}