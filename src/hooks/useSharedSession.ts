import { useCallback, useEffect, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import type { Track } from '@/data/types'
import { parseTrack, snapshotTrack } from '@/hooks/useListenTogether'
import { supabase } from '@/lib/supabase'
import { usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'

export interface SharedSessionPartner {
  track: Track | null
  position: number
  playing: boolean
  sentAt: number
  receivedAt: number
}

type ControlAction = 'play' | 'pause' | 'seek' | 'next' | 'prev'

interface StageMessage {
  kind?: unknown
  userId?: unknown
  track?: unknown
  position?: unknown
  playing?: unknown
  sentAt?: unknown
  action?: unknown
}

interface StagePayload {
  kind: 'open' | 'close' | 'state' | 'control'
  action?: ControlAction
  track?: Track | null
  position?: number
  playing?: boolean
}

const STALE_MS = 20_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function finitePosition(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

/**
 * Shared call/listening stage transport over Supabase realtime broadcast, scoped to the chat pair.
 * It carries explicit open/close/control events plus the real player state, so both participants
 * stay in sync without fake local timers. Missing cloud config, offline mode or channel errors
 * keep the stage usable locally and report `connected: false`.
 */
export function useSharedSession(selfId: string | null, partnerId: string | null, enabled: boolean) {
  const [partner, setPartner] = useState<SharedSessionPartner | null>(null)
  const [connected, setConnected] = useState(false)
  const [localOpen, setLocalOpen] = useState(false)
  const [remoteOpen, setRemoteOpen] = useState(false)

  const active = Boolean(enabled && selfId && partnerId && supabase)
  const channelRef = useRef<RealtimeChannel | null>(null)
  const publishRef = useRef<(force?: boolean) => void>(() => undefined)
  const partnerRef = useRef<SharedSessionPartner | null>(null)
  const openRef = useRef(false)
  const mountedRef = useRef(true)
  const pendingTimersRef = useRef(new Set<number>())

  // Track delayed player actions so an unmount or partner switch never fires them late.
  useEffect(() => {
    mountedRef.current = true
    const pending = pendingTimersRef.current
    return () => {
      mountedRef.current = false
      for (const timer of pending) window.clearTimeout(timer)
      pending.clear()
    }
  }, [])

  const later = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      pendingTimersRef.current.delete(id)
      if (mountedRef.current) fn()
    }, ms)
    pendingTimersRef.current.add(id)
  }, [])

  const updatePartner = useCallback((next: SharedSessionPartner | null) => {
    partnerRef.current = next
    setPartner(next)
  }, [])

  const sendMessage = useCallback(
    (payload: StagePayload) => {
      const channel = channelRef.current
      if (!channel || !selfId) return
      try {
        void channel
          .send({
            type: 'broadcast',
            event: 'stage',
            payload: { userId: selfId, sentAt: Date.now(), ...payload },
          })
          .catch(() => undefined)
      } catch {
        // Best-effort transport: the local stage keeps working when the channel is unavailable.
      }
    },
    [selfId],
  )

  const remotePosition = useCallback(() => {
    const remote = partnerRef.current
    if (!remote) return 0
    const elapsed = remote.playing ? Math.max(0, (Date.now() - remote.receivedAt) / 1000) : 0
    return Math.max(0, remote.position + elapsed)
  }, [])

  useEffect(() => {
    const client = supabase
    if (!active || !selfId || !partnerId || !client) return
    const pair = [selfId, partnerId].sort().join(':')
    let disposed = false
    let lastSent = 0
    const timers = new Set<number>()
    const schedule = (fn: () => void, ms: number) => {
      const timer = window.setTimeout(() => {
        timers.delete(timer)
        if (!disposed) fn()
      }, ms)
      timers.add(timer)
    }

    const channel = client.channel(`chat-stage:${pair}`, {
      config: { broadcast: { self: false } },
    })
    channelRef.current = channel

    const publish = (force = false) => {
      if (disposed) return
      const now = Date.now()
      if (!force && now - lastSent < 900) return
      lastSent = now
      try {
        const player = usePlayer.getState()
        const progress = useProgress.getState()
        const payload = {
          userId: selfId,
          sentAt: now,
          kind: 'state',
          track: snapshotTrack(player.current),
          position: finitePosition(progress.currentTime),
          playing: player.status === 'playing' && player.current !== null,
        }
        void channel.send({ type: 'broadcast', event: 'stage', payload }).catch(() => undefined)
      } catch {
        // Publishing state is best-effort and must never interrupt audio playback.
      }
    }
    publishRef.current = publish

    const applyTrackState = (track: Track, position: number, shouldPlay: boolean) => {
      const player = usePlayer.getState()
      if (player.current?.id !== track.id) {
        player.playQueue([track], 0, { type: 'library' })
        schedule(() => {
          const activePlayer = usePlayer.getState()
          if (activePlayer.current?.id !== track.id) return
          if (position > 0) activePlayer.seek(position)
          if (shouldPlay) activePlayer.play()
          else activePlayer.pause()
        }, 400)
        return
      }
      if (position > 0) player.seek(position)
      if (shouldPlay) player.play()
      else player.pause()
    }

    const applyRemoteControl = (raw: Record<string, unknown>) => {
      const action = raw.action
      const track = parseTrack(raw.track)
      const position = finitePosition(raw.position)
      const player = usePlayer.getState()
      switch (action) {
        case 'play': {
          if (track) applyTrackState(track, position, true)
          else player.play()
          break
        }
        case 'pause': {
          player.pause()
          break
        }
        case 'seek': {
          if (track && player.current?.id !== track.id) applyTrackState(track, position, false)
          else if (player.current) player.seek(position)
          break
        }
        case 'next': {
          if (player.current || partnerRef.current?.track) player.next()
          break
        }
        case 'prev': {
          if (player.current || partnerRef.current?.track) player.prev()
          break
        }
        default:
          break
      }
    }

    channel
      .on('broadcast', { event: 'stage' }, (message: { payload?: unknown }) => {
        if (disposed) return
        const raw = message?.payload
        if (!isRecord(raw)) return
        if (raw.userId === selfId) return
        const msg = raw as StageMessage
        const kind = msg.kind
        const now = Date.now()
        if (kind === 'open' || kind === 'state') {
          const next: SharedSessionPartner = {
            track: parseTrack(msg.track),
            position: finitePosition(msg.position),
            playing: msg.playing === true,
            sentAt: typeof msg.sentAt === 'number' ? msg.sentAt : now,
            receivedAt: now,
          }
          updatePartner(next)
          if (kind === 'open') {
            openRef.current = true
            setRemoteOpen(true)
            publish(true)
          }
        } else if (kind === 'close') {
          openRef.current = false
          setLocalOpen(false)
          setRemoteOpen(false)
          updatePartner(null)
        } else if (kind === 'control') {
          applyRemoteControl(raw)
        }
      })
      .subscribe((status) => {
        if (disposed) return
        setConnected(status === 'SUBSCRIBED')
        if (status === 'SUBSCRIBED' && openRef.current) publish(true)
      })

    const unsubPlayer = usePlayer.subscribe((state, prev) => {
      if (!openRef.current) return
      if (state.current?.id !== prev.current?.id || state.status !== prev.status) publish(true)
    })
    const unsubProgress = useProgress.subscribe((state, prev) => {
      if (!openRef.current) return
      if (Math.abs(state.currentTime - prev.currentTime) >= 2) publish()
    })
    const beat = window.setInterval(() => {
      if (!openRef.current) return
      if (usePlayer.getState().status === 'playing') publish(true)
      const remote = partnerRef.current
      if (remote && Date.now() - remote.receivedAt > STALE_MS) updatePartner(null)
    }, 3000)

    return () => {
      disposed = true
      for (const timer of timers) window.clearTimeout(timer)
      timers.clear()
      window.clearInterval(beat)
      unsubPlayer()
      unsubProgress()
      channelRef.current = null
      publishRef.current = () => undefined
      setConnected(false)
      void client.removeChannel(channel).catch(() => undefined)
    }
  }, [selfId, partnerId, active, updatePartner])

  const openStage = useCallback(() => {
    const player = usePlayer.getState()
    const progress = useProgress.getState()
    openRef.current = true
    setLocalOpen(true)
    setRemoteOpen(false)
    sendMessage({
      kind: 'open',
      track: snapshotTrack(player.current),
      position: finitePosition(progress.currentTime),
      playing: player.status === 'playing' && player.current !== null,
    })
    publishRef.current(true)
  }, [sendMessage])

  const closeStage = useCallback(() => {
    openRef.current = false
    setLocalOpen(false)
    setRemoteOpen(false)
    sendMessage({ kind: 'close' })
  }, [sendMessage])

  const playPause = useCallback(() => {
    const player = usePlayer.getState()
    const remote = partnerRef.current
    const target = player.current ?? remote?.track ?? null
    if (!target) return
    const shouldPlay = player.status !== 'playing'
    if (player.current?.id !== target.id) {
      const startAt = remote?.track?.id === target.id ? remotePosition() : 0
      player.playQueue([target], 0, { type: 'library' })
      later(() => {
        const activePlayer = usePlayer.getState()
        if (activePlayer.current?.id !== target.id) return
        if (startAt > 0) activePlayer.seek(startAt)
        if (shouldPlay) activePlayer.play()
      }, 400)
      sendMessage({
        kind: 'control',
        action: shouldPlay ? 'play' : 'pause',
        track: snapshotTrack(target),
        position: startAt,
        playing: shouldPlay,
      })
      return
    }
    if (shouldPlay) player.play()
    else player.pause()
    sendMessage({
      kind: 'control',
      action: shouldPlay ? 'play' : 'pause',
      track: snapshotTrack(target),
      position: finitePosition(useProgress.getState().currentTime),
      playing: shouldPlay,
    })
  }, [later, remotePosition, sendMessage])

  const seekTo = useCallback(
    (seconds: number) => {
      const player = usePlayer.getState()
      const remote = partnerRef.current
      const target = player.current ?? remote?.track ?? null
      if (!target) return
      const position = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
      if (player.current?.id === target.id) {
        player.seek(position)
      } else {
        player.playQueue([target], 0, { type: 'library' })
        later(() => {
          const activePlayer = usePlayer.getState()
          if (activePlayer.current?.id === target.id) activePlayer.seek(position)
        }, 400)
      }
      sendMessage({
        kind: 'control',
        action: 'seek',
        track: snapshotTrack(target),
        position,
        playing: player.status === 'playing',
      })
    },
    [later, sendMessage],
  )

  const nextTrack = useCallback(() => {
    const player = usePlayer.getState()
    const remote = partnerRef.current
    const target = player.current ?? remote?.track ?? null
    if (!target) return
    if (player.current) player.next()
    else player.playQueue([target], 0, { type: 'library' })
    sendMessage({
      kind: 'control',
      action: 'next',
      track: snapshotTrack(player.current),
      position: 0,
      playing: player.status === 'playing',
    })
  }, [sendMessage])

  const prevTrack = useCallback(() => {
    const player = usePlayer.getState()
    const remote = partnerRef.current
    const target = player.current ?? remote?.track ?? null
    if (!target) return
    if (player.current) player.prev()
    else player.playQueue([target], 0, { type: 'library' })
    sendMessage({
      kind: 'control',
      action: 'prev',
      track: snapshotTrack(player.current),
      position: 0,
      playing: player.status === 'playing',
    })
  }, [sendMessage])

  const syncToPartner = useCallback(() => {
    const remote = partnerRef.current
    if (!remote?.track) return
    const player = usePlayer.getState()
    const position = remotePosition()
    if (player.current?.id === remote.track.id) {
      if (position > 0) player.seek(position)
      if (remote.playing) player.play()
      else player.pause()
      return
    }
    player.playQueue([remote.track], 0, { type: 'library' })
    later(() => {
      const activePlayer = usePlayer.getState()
      if (activePlayer.current?.id !== remote.track?.id) return
      if (position > 0) activePlayer.seek(position)
      if (remote.playing) activePlayer.play()
    }, 400)
  }, [later, remotePosition])

  return {
    open: active && (localOpen || remoteOpen),
    connected: active && connected,
    available: active,
    partner: active ? partner : null,
    openStage,
    closeStage,
    playPause,
    seekTo,
    nextTrack,
    prevTrack,
    syncToPartner,
  }
}
