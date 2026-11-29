import type { RepeatMode } from '@/data/types'

export interface PlayOrder {
  order: number[]   // indices into the queue array, in play order
  pos: number       // current position inside `order`, -1 when empty
}

function shuffleInPlace<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

export function randomIndex(length: number): number {
  return Math.floor(Math.random() * length)
}

/** A shuffled copy (Fisher-Yates); used when appending autoplay tracks to the order. */
export function shuffled<T>(items: T[]): T[] {
  return shuffleInPlace([...items])
}

/** Fisher-Yates shuffle with the starting track pinned first. Without shuffle: identity order. */
export function buildOrder(length: number, startIndex: number, shuffle: boolean): PlayOrder {
  if (length === 0) return { order: [], pos: -1 }
  const start = Math.min(Math.max(startIndex, 0), length - 1)
  const indices = Array.from({ length }, (_, i) => i)
  if (!shuffle) return { order: indices, pos: start }
  const rest = shuffleInPlace(indices.filter((i) => i !== start))
  return { order: [start, ...rest], pos: 0 }
}

/**
 * auto = true  -> track ended by itself ('off' stops at the end)
 * auto = false -> user pressed Next ('one' behaves like 'all'; 'off' is a no-op on the last track)
 * Returns null when there is nowhere to go.
 */
export function nextPosition(pos: number, length: number, repeat: RepeatMode, auto: boolean): number | null {
  if (length === 0) return null
  if (auto && repeat === 'one') return pos
  if (pos + 1 < length) return pos + 1
  return repeat === 'off' ? null : 0
}

export function prevPosition(pos: number, length: number, repeat: RepeatMode): number | null {
  if (length === 0) return null
  if (pos > 0) return pos - 1
  return repeat === 'off' ? null : length - 1
}