import { useCallback, useEffect, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import type { Track } from '@/data/types'
import { parseTrack, snapshotTrack } from '@/hooks/useListenTogether'
import { supabase } from '@/lib/supabase'
import { usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'

/** Latest shared "now playing" snapshot from the group stage (broadcast transport). */
export interface GroupStageSnapshot {
  track: Track | null
  position: number
  playing: boolean
  /** Shared queue snapshot so every member can pull the same queue with Sync. */
  queue: Track[]
  queueIndex: number
  byId: string
  byName: string
  sentAt: number
  receivedAt: number
}

type ControlAction = 'play' | 'pause' | 'seek' | 'next' | 'prev'

interface RawMessage {
  kind?: unknown
  userId?: unknown
  name?: unknown
  sentAt?: unknown
  track?: unknown
  position?: unknown
  playing?: unknown
  action?: unknown
  queue?: unknown
  queueIndex?: unknown
}

const STALE_MS = 30_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function finitePosition(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

function parseQueue(value: unknown): Track[] {
  if (!Array.isArray(value)) return []
  const out: Track[] = []
  for (const item of value.slice(0, 30)) {
    const track = parseTrack(item)
    if (track) out.push(track)
  }
  return out
}

/** Snapshot the active queue (bounded) plus the index of the current track. */
function snapshotQueue(): { queue: Track[]; queueIndex: number } {
  const player = usePlayer.getState()
  const queue: Track[] = []
  for (const item of player.queue.slice(0, 30)) {
    const snap = snapshotTrack(item)
    if (snap) queue.push(snap)
  }
  let queueIndex = player.current ? player.queue.findIndex((item) => item.id === player.current?.id) : -1
  if (queueIndex < 0) queueIndex = 0
  return { queue, queueIndex }
}

/**
 * Synchronized group listening over Supabase Realtime broadcast (`group-stage:{groupId}`).
 * Every member publishes their player state; play/pause/seek/next/prev are broadcast as control
 * events, and any member (when allowed) can pull the latest shared state with `syncNow()`.
 * `playbackMode === 'admins'` ignores control events sent by non-admins on the receiver side.
 */
export function useGroupSession(
  groupId: string | null,
  selfId: string | null,
  selfName: string,
  canControl: boolean,
  adminIds: string[],
  playbackMode: 'admins' | 'everyone',
) {
  const [remote, setRemote] = useState<GroupStageSnapshot | null>(null)
  const [remoteActive, setRemoteActive] = useState(false)
  const [connected, setConnected] = useState(false)

  const channelRef = useRef<RealtimeChannel | null>(null)
  const remoteRef = useRef<GroupStageSnapshot | null>(null)
  const adminIdsRef = useRef<string[]>(adminIds)
  const modeRef = useRef(playbackMode)
  const mountedRef = useRef(true)
  const timersRef = useRef<Set<number>>(new Set())

  useEffect(() => {
    adminIdsRef.current = adminIds
    modeRef.current = playbackMode
  }, [adminIds, playbackMode])

  useEffect(() => {
    mountedRef.current = true
    const timers = timersRef.current
    return () => {
      mountedRef.current = false
      for (const timer of timers) window.clearTimeout(timer)
      timers.clear()
    }
  }, [])

  const updateRemote = useCallback((next: GroupStageSnapshot | null) => {
    remoteRef.current = next
    setRemote(next)
    setRemoteActive(Boolean(next))
  }, [])

  const send = useCallback(
    (payload: Record<string, unknown>) => {
      const channel = channelRef.current
      if (!channel || !selfId) return
      try {
        void channel
          .send({
            type: 'broadcast',
            event: 'stage',
            payload: { userId: selfId, name: selfName, sentAt: Date.now(), ...payload },
          })
          .catch(() => undefined)
      } catch {
        // Best-effort transport: local playback keeps working when broadcast is unavailable.
      }
    },
    [selfId, selfName],
  )

  const publishState = useCallback(() => {
    if (!selfId || !channelRef.current) return
    const player = usePlayer.getState()
    const progress = useProgress.getState()
    const { queue, queueIndex } = snapshotQueue()
    send({
      kind: 'state',
      track: snapshotTrack(player.current),
      position: finitePosition(progress.currentTime),
      playing: player.status === 'playing' && player.current !== null,
      queue,
      queueIndex,
    })
  }, [selfId, send])

  const applyState = useCallback(
    (track: Track | null, position: number, shouldPlay: boolean, queue: Track[] = [], queueIndex = 0) => {
    const player = usePlayer.getState()
    if (!track) {
      if (!shouldPlay) player.pause()
      return
    }
    if (player.current?.id !== track.id) {
      const sharedQueue = queue.length > 0 && queue.some((item) => item.id === track.id) ? queue : [track]
      const found = sharedQueue.findIndex((item) => item.id === track.id)
      const startIndex = found >= 0 ? found : Math.max(0, queueIndex)
      player.playQueue(sharedQueue, startIndex, { type: 'library' })
      const timer = window.setTimeout(() => {
        timersRef.current.delete(timer)
        if (!mountedRef.current) return
        const active = usePlayer.getState()
        if (active.current?.id !== track.id) return
        if (position > 0) active.seek(position)
        if (shouldPlay) active.play()
        else active.pause()
      }, 400)
      timersRef.current.add(timer)
      return
    }
    if (position > 0) player.seek(position)
    if (shouldPlay) player.play()
    else player.pause()
    },
    [],
  )

  useEffect(() => {
    const client = supabase
    if (!groupId || !selfId || !client) return
    let disposed = false
    const channel = client.channel(`group-stage:${groupId}`, {
      config: { broadcast: { self: false } },
    })
    channelRef.current = channel

    channel
      .on('broadcast', { event: 'stage' }, (message: { payload?: unknown }) => {
        if (disposed) return
        const raw = message?.payload
        if (!isRecord(raw)) return
        const msg = raw as RawMessage
        if (typeof msg.userId !== 'string' || msg.userId === selfId) return
        const now = Date.now()
        const track = parseTrack(msg.track)
        const position = finitePosition(msg.position)
        const playing = Boolean(msg.playing)
        const queue = parseQueue(msg.queue)
        const queueIndex = typeof msg.queueIndex === 'number' && Number.isFinite(msg.queueIndex) ? Math.max(0, Math.floor(msg.queueIndex)) : 0
        const base = {
          track,
          position,
          playing,
          queue,
          queueIndex,
          byId: msg.userId,
          byName: typeof msg.name === 'string' ? msg.name : 'Listener',
          sentAt: typeof msg.sentAt === 'number' ? msg.sentAt : now,
          receivedAt: now,
        }
        if (msg.kind === 'state') {
          updateRemote(base)
          return
        }
        if (msg.kind !== 'control') return
        // Receivers enforce the playback permission: in admins-only mode non-admin controls are ignored.
        if (modeRef.current === 'admins' && !adminIdsRef.current.includes(msg.userId)) return
        const player = usePlayer.getState()
        switch (msg.action as ControlAction) {
          case 'play':
            if (track) applyState(track, position, true, queue, queueIndex)
            else player.play()
            break
          case 'pause':
            player.pause()
            break
          case 'seek':
            if (track && player.current?.id !== track.id) applyState(track, position, false, queue, queueIndex)
            else if (player.current) player.seek(position)
            break
          case 'next':
            if (player.current) player.next()
            break
          case 'prev':
            if (player.current) player.prev()
            break
          default:
            break
        }
        if (track) updateRemote({ ...base, playing: msg.action === 'play' ? true : msg.action === 'pause' ? false : playing })
      })
      .subscribe((status) => {
        if (disposed) return
        const ok = status === 'SUBSCRIBED'
        setConnected(ok)
        if (ok) publishState()
      })

    const heartbeat = window.setInterval(() => {
      if (disposed) return
      publishState()
      const latest = remoteRef.current
      const fresh = Boolean(latest && Date.now() - latest.receivedAt < STALE_MS)
      setRemoteActive((prev) => (prev === fresh ? prev : fresh))
    }, 2500)

    const onOnline = () => {
      if (!disposed) publishState()
    }
    window.addEventListener('online', onOnline)

    return () => {
      disposed = true
      window.clearInterval(heartbeat)
      window.removeEventListener('online', onOnline)
      channelRef.current = null
      setConnected(false)
      setRemoteActive(false)
      try {
        void client.removeChannel(channel)
      } catch {
        // Channel may already be closed during teardown.
      }
    }
  }, [groupId, selfId, applyState, publishState, updateRemote])

  const sendControl = useCallback(
    (action: ControlAction) => {
      if (!canControl) return
      const player = usePlayer.getState()
      const progress = useProgress.getState()
      const track = snapshotTrack(player.current)
      const position = finitePosition(progress.currentTime)
      const { queue, queueIndex } = snapshotQueue()
      send({
        kind: 'control',
        action,
        track,
        position,
        queue,
        queueIndex,
        playing: action === 'play' ? true : action === 'pause' ? false : player.status === 'playing',
      })
      const timer = window.setTimeout(() => {
        timersRef.current.delete(timer)
        if (mountedRef.current) publishState()
      }, 150)
      timersRef.current.add(timer)
    },
    [canControl, send, publishState],
  )

  const togglePlay = useCallback(() => {
    if (!canControl) return
    const player = usePlayer.getState()
    if (player.current) {
      const wasPlaying = player.status === 'playing'
      if (wasPlaying) player.pause()
      else player.play()
      sendControl(wasPlaying ? 'pause' : 'play')
      return
    }
    const latest = remoteRef.current
    if (latest?.track) {
      applyState(latest.track, latest.position, true, latest.queue, latest.queueIndex)
      send({
        kind: 'control',
        action: 'play',
        track: latest.track,
        position: latest.position,
        queue: latest.queue,
        queueIndex: latest.queueIndex,
        playing: true,
      })
    }
  }, [canControl, sendControl, send, applyState])

  const seekTo = useCallback(
    (seconds: number) => {
      if (!canControl) return
      const player = usePlayer.getState()
      if (!player.current) return
      player.seek(seconds)
      const progress = useProgress.getState()
      const { queue, queueIndex } = snapshotQueue()
      send({
        kind: 'control',
        action: 'seek',
        track: snapshotTrack(player.current),
        position: seconds > 0 ? seconds : finitePosition(progress.currentTime),
        queue,
        queueIndex,
        playing: player.status === 'playing',
      })
    },
    [canControl, send],
  )

  const skip = useCallback(
    (direction: 'next' | 'prev') => {
      if (!canControl) return
      const player = usePlayer.getState()
      if (!player.current) return
      if (direction === 'next') player.next()
      else player.prev()
      sendControl(direction)
    },
    [canControl, sendControl],
  )

  /** Manually pull the newest shared listening state onto this device. */
  const syncNow = useCallback(() => {
    const latest = remoteRef.current
    if (latest && Date.now() - latest.receivedAt < STALE_MS) {
      applyState(latest.track, latest.position, latest.playing, latest.queue, latest.queueIndex)
    } else {
      publishState()
    }
  }, [applyState, publishState])

  return {
    remote,
    connected,
    canControl,
    togglePlay,
    seekTo,
    skip,
    syncNow,
    publishState,
    remoteActive,
  }
}
