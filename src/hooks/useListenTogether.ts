import { useCallback, useEffect, useState } from 'react'
import type { Track } from '@/data/types'
import { supabase } from '@/lib/supabase'
import { usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'

/** Broadcast payload shared inside one conversation pair channel. */
interface ListenPayload {
  userId: string
  track: Track | null
  position: number
  playing: boolean
  sentAt: number
}

export interface PartnerListenState {
  track: Track
  position: number
  playing: boolean
  sentAt: number
  receivedAt: number
}

const STALE_MS = 15_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export function parseTrack(value: unknown): Track | null {
  if (!isRecord(value)) return null
  if (
    typeof value.id !== 'string' ||
    typeof value.title !== 'string' ||
    typeof value.artist !== 'string' ||
    typeof value.src !== 'string' ||
    value.src.length === 0
  ) {
    return null
  }
  return {
    id: value.id,
    title: value.title,
    artist: value.artist,
    src: value.src,
    ...(typeof value.duration === 'number' && Number.isFinite(value.duration) ? { duration: value.duration } : {}),
    ...(typeof value.artwork === 'string' ? { artwork: value.artwork } : {}),
    ...(typeof value.albumId === 'string' ? { albumId: value.albumId } : {}),
    ...(value.online === true ? { online: true } : {}),
    ...(value.local === true ? { local: true } : {}),
    ...(value.isShortPreview === true ? { isShortPreview: true } : {}),
  }
}

export function snapshotTrack(track: Track | null): Track | null {
  if (!track) return null
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    src: track.src,
    ...(typeof track.duration === 'number' ? { duration: track.duration } : {}),
    ...(track.artwork ? { artwork: track.artwork } : {}),
    ...(track.albumId ? { albumId: track.albumId } : {}),
    ...(track.online ? { online: true } : {}),
    ...(track.local ? { local: true } : {}),
    ...(track.isShortPreview ? { isShortPreview: true } : {}),
  }
}

/**
 * Lightweight Listen Together transport: one Supabase realtime broadcast channel scoped to the
 * conversation pair. It publishes the real local player state (never a fake timer) and exposes
 * the partner's latest state. Missing config, offline mode or channel errors fail silently.
 */
export function useListenTogether(selfId: string | null, partnerId: string | null, enabled: boolean) {
  const [partner, setPartner] = useState<PartnerListenState | null>(null)
  const [connected, setConnected] = useState(false)

  const active = Boolean(enabled && selfId && partnerId && supabase)

  useEffect(() => {
    const client = supabase
    if (!active || !selfId || !partnerId || !client) return
    const pair = [selfId, partnerId].sort().join(':')
    let disposed = false
    let lastSent = 0
    const channel = client.channel(`listen-together:${pair}`, {
      config: { broadcast: { self: false } },
    })

    const publish = (force = false) => {
      if (disposed) return
      const now = Date.now()
      if (!force && now - lastSent < 900) return
      lastSent = now
      try {
        const player = usePlayer.getState()
        const progress = useProgress.getState()
        const payload: ListenPayload = {
          userId: selfId,
          track: snapshotTrack(player.current),
          position: Number.isFinite(progress.currentTime) ? Math.max(0, progress.currentTime) : 0,
          playing: player.status === 'playing' && player.current !== null,
          sentAt: now,
        }
        void channel.send({ type: 'broadcast', event: 'state', payload }).catch(() => undefined)
      } catch {
        // Publishing is best-effort and must never interrupt audio playback.
      }
    }

    channel
      .on('broadcast', { event: 'state' }, (message: { payload?: unknown }) => {
        if (disposed) return
        const raw = message?.payload
        if (!isRecord(raw)) return
        if (raw.userId === selfId) return
        const track = parseTrack(raw.track)
        if (!track) {
          setPartner(null)
          return
        }
        const now = Date.now()
        setPartner({
          track,
          position:
            typeof raw.position === 'number' && Number.isFinite(raw.position) ? Math.max(0, raw.position) : 0,
          playing: raw.playing === true,
          sentAt: typeof raw.sentAt === 'number' ? raw.sentAt : now,
          receivedAt: now,
        })
      })
      .subscribe((status) => {
        if (disposed) return
        setConnected(status === 'SUBSCRIBED')
        if (status === 'SUBSCRIBED') publish(true)
      })

    publish(true)
    const unsubPlayer = usePlayer.subscribe((state, prev) => {
      if (state.current?.id !== prev.current?.id || state.status !== prev.status) publish(true)
    })
    const unsubProgress = useProgress.subscribe((state, prev) => {
      if (Math.abs(state.currentTime - prev.currentTime) >= 2) publish()
    })
    const beat = window.setInterval(() => {
      const playing = usePlayer.getState().status === 'playing'
      if (playing) publish(true)
      setPartner((current) => {
        if (current && Date.now() - current.receivedAt > STALE_MS) return null
        return current
      })
    }, 3000)

    return () => {
      disposed = true
      window.clearInterval(beat)
      unsubPlayer()
      unsubProgress()
      setConnected(false)
      void client.removeChannel(channel).catch(() => undefined)
    }
  }, [selfId, partnerId, active])

  const clearPartner = useCallback(() => setPartner(null), [])
  return {
    partner: active ? partner : null,
    connected: active && connected,
    clearPartner,
  }
}
