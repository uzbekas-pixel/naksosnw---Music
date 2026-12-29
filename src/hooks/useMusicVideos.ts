import { useEffect, useState } from 'react'
import {
  searchMusicVideosForArtist,
  searchMusicVideosForQuery,
  type MusicVideo,
} from '@/services/musicVideos'

const SEARCH_DEBOUNCE_MS = 350

function isMobileViewport(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
}

/**
 * Lazy clips for the Home shelf: fetches the top artists one by one (so public mirrors are not
 * flooded), aborts on unmount/change and keeps already-collected clips while a new batch loads.
 */
export function useArtistMusicVideos(artists: readonly string[], enabled: boolean): MusicVideo[] {
  const artistsKey = artists.join('\u0001')
  const [result, setResult] = useState<{ key: string; videos: MusicVideo[] } | null>(null)

  useEffect(() => {
    if (!enabled || artists.length === 0) return
    const controller = new AbortController()
    let alive = true
    const mobile = isMobileViewport()
    const maxArtists = mobile ? 4 : 6
    const maxVideos = mobile ? 8 : 12
    const timer = window.setTimeout(() => {
      void (async () => {
        const collected: MusicVideo[] = []
        const seenIds = new Set<string>()
        for (const artist of artists.slice(0, maxArtists)) {
          if (!alive || controller.signal.aborted) return
          const list = await searchMusicVideosForArtist(artist, 6, controller.signal).catch(() => [])
          if (!alive || controller.signal.aborted) return
          for (const video of list) {
            if (seenIds.has(video.videoId)) continue
            seenIds.add(video.videoId)
            collected.push(video)
            if (collected.length >= maxVideos) break
          }
          if (collected.length >= maxVideos) break
        }
        if (alive && !controller.signal.aborted && collected.length > 0) {
          setResult({ key: artistsKey, videos: collected.slice(0, maxVideos) })
        }
      })()
    }, 200)
    return () => {
      alive = false
      window.clearTimeout(timer)
      controller.abort()
    }
    // `artists` is represented by its stable joined key; the array itself is recreated per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, artistsKey])

  return result?.key === artistsKey ? result.videos : []
}

/**
 * Debounced, abortable clips for Search results. A query change drops stale videos immediately and
 * aborts the in-flight lookup, so rapid typing never shows videos for an older query.
 */
export function useSearchMusicVideos(
  query: string,
  artists: readonly string[],
  enabled: boolean,
): MusicVideo[] {
  const trimmed = query.trim()
  const artistsKey = artists.join('\u0001')
  const key = `${trimmed}\u0000${artistsKey}`
  const [result, setResult] = useState<{ key: string; videos: MusicVideo[] } | null>(null)

  useEffect(() => {
    if (!enabled || !trimmed) return
    const controller = new AbortController()
    let alive = true
    const timer = window.setTimeout(() => {
      void searchMusicVideosForQuery(trimmed, artists, 8, controller.signal)
        .then((videos) => {
          if (alive && !controller.signal.aborted) setResult({ key, videos })
        })
        .catch(() => undefined)
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      alive = false
      window.clearTimeout(timer)
      controller.abort()
    }
    // `artists` is represented by its stable joined key; the array itself is recreated per render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, trimmed, artistsKey, key])

  return result?.key === key ? result.videos : []
}
