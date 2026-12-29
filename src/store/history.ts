import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange, readScopedRaw, scopedKey, writeScopedRaw } from '@/lib/accountScope'
import type { Track } from '@/data/types'

export interface HistoryEntry {
  track: Track
  /** Epoch ms when this play started, used to group history by date. */
  playedAt: number
}

interface HistoryState {
  /** Tracks heard over time, oldest first. Kept across sessions by date. */
  entries: HistoryEntry[]
  /** Append a track that just started playing. */
  push: (track: Track) => void
  /** Wipe the listening history. */
  clear: () => void
}

/** Keeps the log bounded without dropping recent days first. */
const MAX_ENTRIES = 500

const HISTORY_BASE = 'monolith:history'

function parseTimestamp(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
  if (typeof value === 'string' && value.trim()) {
    const numeric = Number(value)
    if (Number.isFinite(numeric) && numeric > 0) return numeric
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

function isTrack(value: unknown): value is Track {
  if (!value || typeof value !== 'object') return false
  const track = value as Record<string, unknown>
  return typeof track.id === 'string' && track.id.length > 0 && typeof track.title === 'string'
}

/**
 * Accept every stored shape seen so far: current `{ track, playedAt }` entries, older bare tracks
 * (version 1), and variants that used `at`, `timestamp` or `time` for the play date. Nothing valid
 * is thrown away; entries without a date get a stable fallback so old plays stay grouped.
 */
function normalizeEntries(raw: unknown): HistoryEntry[] {
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? Object.values(raw as Record<string, unknown>)
      : []
  const now = Date.now()
  const out: HistoryEntry[] = []
  for (let i = 0; i < list.length; i++) {
    const item = list[i]
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const track = isTrack(record.track) ? record.track : isTrack(item) ? (item as Track) : null
    if (!track) continue
    const playedAt =
      parseTimestamp(record.playedAt) ??
      parseTimestamp(record.at) ??
      parseTimestamp(record.timestamp) ??
      parseTimestamp(record.time) ??
      now - (list.length - i) * 1000
    out.push({ track, playedAt })
  }
  out.sort((a, b) => a.playedAt - b.playedAt)
  return out.length > MAX_ENTRIES ? out.slice(out.length - MAX_ENTRIES) : out
}

/** One-time copy of legacy sessionStorage history into the persistent scoped localStorage key. */
function migrateSessionHistory(): void {
  try {
    if (typeof window === 'undefined') return
    if (readScopedRaw(HISTORY_BASE) !== null) return
    const candidates = [scopedKey(HISTORY_BASE), HISTORY_BASE]
    for (const key of candidates) {
      const raw = window.sessionStorage.getItem(key)
      if (raw) {
        writeScopedRaw(HISTORY_BASE, raw)
        return
      }
    }
  } catch {
    // Storage blocked: the store simply starts empty.
  }
}

migrateSessionHistory()

/**
 * Listening history. Persisted in the scoped `localStorage` key so past days stay visible across
 * sessions, reloads and new plays. Entries are append-only (oldest first) and only consecutive
 * repeats of the same track are collapsed. On account switch the list reloads from that account's
 * own key, so accounts never share history.
 */
export const useHistory = create<HistoryState>()(
  persist(
    (set) => ({
      entries: [],

      push: (track) =>
        set((s) => {
          // Collapse consecutive repeats (repeat-one, re-selecting the same track).
          if (s.entries[s.entries.length - 1]?.track.id === track.id) return s
          const entries = [...s.entries, { track, playedAt: Date.now() }]
          return { entries: entries.length > MAX_ENTRIES ? entries.slice(entries.length - MAX_ENTRIES) : entries }
        }),

      clear: () => set({ entries: [] }),
    }),
    {
      name: HISTORY_BASE,
      storage: createScopedStorage(() => localStorage),
      version: 3,
      // Version 1 stored bare tracks and version 2 stored `{ track, playedAt }`. Both are kept.
      migrate: (persisted) => {
        const state = persisted as { entries?: unknown } | unknown[] | null
        const raw = Array.isArray(state) ? state : state && typeof state === 'object' ? state.entries : undefined
        return { entries: normalizeEntries(raw) } as unknown as HistoryState
      },
      merge: (persisted, current) => {
        const state = persisted as { entries?: unknown } | null
        return { ...current, entries: normalizeEntries(state?.entries) }
      },
    },
  ),
)

// Account history belongs to one account: drop it and load the new account's list on a switch.
onScopeChange(() => {
  useHistory.setState({ entries: [] })
  void useHistory.persist.rehydrate()
})
