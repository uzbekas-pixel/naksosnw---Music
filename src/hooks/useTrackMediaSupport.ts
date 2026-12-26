import { useEffect, useState } from 'react'
import type { Track } from '@/data/types'
import { findAmbientVideo } from '@/services/ambientVideo'
import {
  fetchLyrics,
  normalizeLyricsTiming,
  readCachedLyrics,
  readSubmittedLyrics,
  writeCachedLyrics,
  type Lyrics,
} from '@/services/lyrics'
import { useProgress } from '@/store/progress'

const lyricsLookups = new Map<string, Promise<Lyrics | null>>()
const videoLookups = new Map<string, Promise<boolean>>()

function lyricsKey(track: Track): string {
  return `${track.id}|${track.title}|${track.artist}`
}

function hasSyncedRows(track: Track, lyrics: Lyrics | null, duration: number): boolean {
  if (!lyrics) return false
  const normalized = normalizeLyricsTiming(lyrics, duration, { isShortPreview: track.isShortPreview })
  return normalized.synced.length > 0
}

function loadLyrics(track: Track): Promise<Lyrics | null> {
  const key = lyricsKey(track)
  const existing = lyricsLookups.get(key)
  if (existing) return existing
  const promise = fetchLyrics({
    trackName: track.title,
    artistName: track.artist,
    duration: track.duration ?? 0,
    isShortPreview: track.isShortPreview,
  })
    .then((result) => {
      if (result) writeCachedLyrics(track.id, result)
      return result
    })
    .catch(() => {
      lyricsLookups.delete(key)
      return null
    })
  lyricsLookups.set(key, promise)
  return promise
}

/**
 * Whether the current track has synced (timed) lyrics, so the timing-offset control only appears
 * on tracks where it can actually shift lines. Reads cached / submitted lyrics synchronously and
 * otherwise runs the same cached LRCLIB lookup the lyrics view uses; plain-only and missing lyrics
 * report false.
 */
export function useTrackLyricsSupport(track: Track | null): boolean {
  const liveDuration = useProgress((s) => (s.durationReady && s.duration > 0 ? s.duration : 0))
  const duration = track
    ? track.isShortPreview
      ? (track.duration ?? 0) || liveDuration
      : liveDuration || (track.duration ?? 0)
    : 0
  const key = track ? lyricsKey(track) : ''
  const cached = track
    ? readCachedLyrics(track.id) ?? readSubmittedLyrics(track.title, track.artist)?.lyrics
    : undefined
  const syncSupported = track && cached ? hasSyncedRows(track, cached, duration) : null
  const [asyncState, setAsyncState] = useState<{ key: string; supported: boolean } | null>(null)

  useEffect(() => {
    if (!track || cached) return
    let alive = true
    void loadLyrics(track).then((lyrics) => {
      if (alive) setAsyncState({ key: lyricsKey(track), supported: hasSyncedRows(track, lyrics, duration) })
    })
    return () => {
      alive = false
    }
  }, [key, duration, cached, track])

  if (syncSupported !== null) return syncSupported
  return asyncState?.key === key && asyncState.supported
}

/**
 * Whether the current track has a verified official music video usable as the ambient backdrop.
 * The lookup is cached per track (and negative results are cached when the duration is known), so
 * the video toggle only renders when it would actually do something.
 */
function videoKey(track: Track, duration: number): string {
  return `${track.id}|${track.title}|${track.artist}|${track.duration ?? 0}|${duration}`
}

export function useTrackVideoSupport(track: Track | null, enabled = true): boolean {
  const liveDuration = useProgress((s) => (s.durationReady && s.duration > 0 ? Math.round(s.duration) : 0))
  const duration = liveDuration || track?.duration || 0
  const key = track ? videoKey(track, duration) : ''
  const [state, setState] = useState<{ key: string; supported: boolean } | null>(null)

  useEffect(() => {
    if (!enabled || !track || !key) return
    let alive = true
    let pending = videoLookups.get(key)
    if (!pending) {
      const controller = new AbortController()
      pending = findAmbientVideo(track, duration, controller.signal)
        .then((match) => Boolean(match))
        .catch(() => {
          videoLookups.delete(key)
          return false
        })
      videoLookups.set(key, pending)
    }
    void pending.then((supported) => {
      if (alive) setState({ key, supported })
    })
    return () => {
      alive = false
    }
  }, [key, enabled, duration, track])

  return enabled && state?.key === key && state.supported
}
