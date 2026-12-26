import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { readTrackDeepLink } from '@/lib/trackLink'
import { searchOnline } from '@/services/discovery'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useUi } from '@/store/ui'
import type { Track } from '@/data/types'

/** A shared link handled in this session; guards against React StrictMode double effects. */
let handledLinkKey: string | null = null

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

/** Wait for the first library load (and the saved-track stores) to settle, bounded by a timeout. */
async function waitForLibrary(timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const status = useLibrary.getState().status
    if (status === 'ready' || status === 'error') {
      await sleep(250)
      return
    }
    await sleep(120)
  }
}

async function resolveLinkedTrack(id: string, title: string, artist: string): Promise<Track | null> {
  await waitForLibrary(6000)
  const direct = useLibrary.getState().tracksById[id]
  if (direct) return direct
  const query = [artist, title].filter(Boolean).join(' ').trim()
  if (!query) return null
  try {
    const results = await searchOnline(query, 5)
    return results.find((track) => track.id === id) ?? results[0] ?? null
  } catch {
    return null
  }
}

/**
 * Opens the track named by a shared `?track=` link once on app load. The library copy is used
 * first; if the receiver does not have that id, the link's artist + title run through an online
 * search as a fallback. A link that resolves to nothing is ignored.
 */
export function TrackDeepLink() {
  const { search } = useLocation()

  useEffect(() => {
    const link = readTrackDeepLink(search)
    if (!link) return
    const key = `${link.id}|${link.artist}|${link.title}`
    if (handledLinkKey === key) return
    handledLinkKey = key
    void resolveLinkedTrack(link.id, link.title, link.artist).then((track) => {
      if (!track) return
      const player = usePlayer.getState()
      if (player.current?.id !== track.id) player.playQueue([track], 0, { type: 'library' })
      useUi.getState().openNowPlaying()
    })
  }, [search])

  return null
}
