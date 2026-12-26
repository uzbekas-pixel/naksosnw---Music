import { create } from 'zustand'

/**
 * Lightweight client diagnostics ring buffer for the Admin Panel monitoring card.
 *
 * Events are kept on this device (localStorage, bounded to the newest 100) so logging can never
 * block playback, uploads or lyrics lookups. Every write is wrapped in try/catch; a disabled or
 * full storage simply keeps the in-memory list for the current session.
 */

export type MonitorEventType = 'image_upload' | 'audio_playback' | 'lyrics_not_found'

export interface MonitorEvent {
  id: string
  type: MonitorEventType
  /** Short technical detail (error message, HTTP status, etc.). */
  message?: string
  trackId?: string
  title?: string
  artist?: string
  at: number
}

const STORAGE_KEY = 'monolith:monitor-events:v1'
const MAX_EVENTS = 100
const RECENT_LIMIT = 15

function readStored(): MonitorEvent[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (item): item is MonitorEvent =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as MonitorEvent).id === 'string' &&
        typeof (item as MonitorEvent).at === 'number' &&
        ['image_upload', 'audio_playback', 'lyrics_not_found'].includes((item as MonitorEvent).type),
    )
  } catch {
    return []
  }
}

function writeStored(events: MonitorEvent[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(events))
  } catch {
    // Storage blocked or full: keep the in-memory list for this session.
  }
}

interface MonitorState {
  events: MonitorEvent[]
  push: (input: Omit<MonitorEvent, 'id' | 'at'>) => void
  clear: () => void
  reload: () => void
}

function newId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export const useMonitorEvents = create<MonitorState>((set, get) => ({
  events: readStored(),

  push: (input) => {
    const event: MonitorEvent = {
      ...input,
      id: newId(),
      at: Date.now(),
      ...(input.message ? { message: input.message.slice(0, 300) } : {}),
      ...(input.title ? { title: input.title.slice(0, 160) } : {}),
      ...(input.artist ? { artist: input.artist.slice(0, 160) } : {}),
    }
    const next = [event, ...get().events].slice(0, MAX_EVENTS)
    set({ events: next })
    writeStored(next)
  },

  clear: () => {
    set({ events: [] })
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      // Storage unavailable; in-memory list is already cleared.
    }
  },

  reload: () => set({ events: readStored() }),
}))

/** Record one failure event. Never throws and never blocks the caller. */
export function recordMonitorEvent(input: Omit<MonitorEvent, 'id' | 'at'>): void {
  try {
    useMonitorEvents.getState().push(input)
  } catch {
    // Diagnostics must never break the app.
  }
}

/** Counts per event type and the newest events, for the Admin Panel summary. */
export function summarizeMonitorEvents(events: MonitorEvent[]): {
  counts: Record<MonitorEventType, number>
  recent: MonitorEvent[]
} {
  const counts: Record<MonitorEventType, number> = {
    image_upload: 0,
    audio_playback: 0,
    lyrics_not_found: 0,
  }
  for (const event of events) counts[event.type] += 1
  return { counts, recent: events.slice(0, RECENT_LIMIT) }
}
