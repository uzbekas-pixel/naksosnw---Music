import { useCallback, useEffect, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import type { TKey } from '@/lib/i18n'
import { supabase } from '@/lib/supabase'

export interface CallParticipant {
  userId: string
  name: string
  muted: boolean
}

export type CallStatus = 'idle' | 'connecting' | 'joined'

interface SignalMessage {
  kind?: unknown
  from?: unknown
  to?: unknown
  name?: unknown
  muted?: unknown
  sdp?: unknown
  candidate?: unknown
}

interface SignalPayload {
  kind: 'join' | 'leave' | 'offer' | 'answer' | 'ice' | 'state' | 'mute' | 'end'
  from: string
  to?: string
  name?: string
  muted?: boolean
  sdp?: RTCSessionDescriptionInit
  candidate?: RTCIceCandidateInit
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function mapMediaError(err: unknown): TKey {
  const name = (err as { name?: string } | null)?.name ?? ''
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return 'chat.groups.callError.micDenied'
  }
  if (
    name === 'NotFoundError' ||
    name === 'DevicesNotFoundError' ||
    name === 'NotReadableError' ||
    name === 'TrackStartError' ||
    name === 'OverconstrainedError'
  ) {
    return 'chat.groups.callError.noDevice'
  }
  if (name === 'NotSupportedError' || name === 'TypeError') return 'chat.groups.callError.unsupported'
  return 'chat.groups.callError.failed'
}

/**
 * Group voice call over Supabase Realtime broadcast signaling + WebRTC audio mesh.
 * - join / leave / mute / active speaker / admin mute-member / admin end-call
 * - Hooks clean up media tracks, peer connections, analysers and timers on leave/unmount.
 * - Uses public STUN servers only; add a TURN server for strict NAT / mobile networks.
 */
export function useGroupCall(
  groupId: string | null,
  selfId: string | null,
  selfName: string,
  enabled: boolean,
  adminIds: string[],
  onNotice?: (key: TKey) => void,
) {
  const [status, setStatus] = useState<CallStatus>('idle')
  const [error, setError] = useState<TKey | null>(null)
  const [participants, setParticipants] = useState<CallParticipant[]>([])
  const [localMuted, setLocalMuted] = useState(false)
  const [activeSpeakerId, setActiveSpeakerId] = useState<string | null>(null)
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({})

  const channelRef = useRef<RealtimeChannel | null>(null)
  const localStreamRef = useRef<MediaStream | null>(null)
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map())
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map())
  const participantsRef = useRef<Map<string, CallParticipant>>(new Map())
  const streamsRef = useRef<Map<string, MediaStream>>(new Map())
  const analysersRef = useRef<Map<string, { analyser: AnalyserNode; source: MediaStreamAudioSourceNode }>>(new Map())
  const audioCtxRef = useRef<AudioContext | null>(null)
  const speakingTimerRef = useRef<number | null>(null)
  const mutedRef = useRef(false)
  const joinedRef = useRef(false)
  const mountedRef = useRef(true)
  const statusRef = useRef<CallStatus>('idle')
  const adminIdsRef = useRef<string[]>(adminIds)
  const onNoticeRef = useRef(onNotice)
  const selfNameRef = useRef(selfName)

  useEffect(() => {
    adminIdsRef.current = adminIds
    onNoticeRef.current = onNotice
    selfNameRef.current = selfName
  }, [adminIds, onNotice, selfName])

  useEffect(() => {
    statusRef.current = status
  }, [status])

  const send = useCallback((payload: Omit<SignalPayload, 'from'>) => {
    const channel = channelRef.current
    if (!channel || !selfId) return
    try {
      void channel
        .send({ type: 'broadcast', event: 'call', payload: { ...payload, from: selfId } })
        .catch(() => undefined)
    } catch {
      // The call keeps running locally when signaling is temporarily unavailable.
    }
  }, [selfId])

  const syncParticipants = useCallback(() => {
    setParticipants([...participantsRef.current.values()])
  }, [])

  const ensureParticipant = useCallback((userId: string, name: string, muted = false) => {
    const existing = participantsRef.current.get(userId)
    if (existing) {
      if (name && existing.name !== name) {
        participantsRef.current.set(userId, { ...existing, name })
        syncParticipants()
      }
      return
    }
    participantsRef.current.set(userId, { userId, name: name || 'Listener', muted })
    syncParticipants()
  }, [syncParticipants])

  // --- Audio analysis (active speaker) -------------------------------------
  const stopSpeakingLoop = useCallback(() => {
    if (speakingTimerRef.current !== null) {
      window.clearInterval(speakingTimerRef.current)
      speakingTimerRef.current = null
    }
    for (const entry of analysersRef.current.values()) {
      try {
        entry.source.disconnect()
        entry.analyser.disconnect()
      } catch {
        // Already disconnected.
      }
    }
    analysersRef.current.clear()
    const ctx = audioCtxRef.current
    audioCtxRef.current = null
    if (ctx) {
      try {
        void ctx.close().catch(() => undefined)
      } catch {
        // AudioContext already closed.
      }
    }
    setActiveSpeakerId(null)
  }, [])

  const ensureSpeakingLoop = useCallback(() => {
    if (speakingTimerRef.current !== null) return
    speakingTimerRef.current = window.setInterval(() => {
      let bestId: string | null = null
      let bestLevel = 0
      for (const [id, entry] of analysersRef.current) {
        const data = new Uint8Array(entry.analyser.fftSize)
        entry.analyser.getByteTimeDomainData(data)
        let sum = 0
        for (const sample of data) {
          const value = (sample - 128) / 128
          sum += value * value
        }
        const rms = Math.sqrt(sum / data.length)
        if (rms > 0.035 && rms > bestLevel) {
          bestLevel = rms
          bestId = id
        }
      }
      setActiveSpeakerId((prev) => (prev === bestId ? prev : bestId))
    }, 320)
  }, [])

  const attachAnalyser = useCallback((id: string, stream: MediaStream) => {
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return
      if (!audioCtxRef.current) audioCtxRef.current = new Ctor()
      const ctx = audioCtxRef.current
      if (!ctx) return
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined)
      const source = ctx.createMediaStreamSource(stream)
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      source.connect(analyser)
      const previous = analysersRef.current.get(id)
      if (previous) {
        try {
          previous.source.disconnect()
          previous.analyser.disconnect()
        } catch {
          // ignore
        }
      }
      analysersRef.current.set(id, { analyser, source })
      ensureSpeakingLoop()
    } catch {
      // Active speaker detection is optional; never block the call because of it.
    }
  }, [ensureSpeakingLoop])

  // --- Peer management -----------------------------------------------------
  const removePeer = useCallback((peerId: string) => {
    const pc = peersRef.current.get(peerId)
    if (pc) {
      pc.onicecandidate = null
      pc.ontrack = null
      pc.onconnectionstatechange = null
      try {
        pc.close()
      } catch {
        // ignore
      }
      peersRef.current.delete(peerId)
    }
    pendingIceRef.current.delete(peerId)
    const analyser = analysersRef.current.get(peerId)
    if (analyser) {
      try {
        analyser.source.disconnect()
        analyser.analyser.disconnect()
      } catch {
        // ignore
      }
      analysersRef.current.delete(peerId)
    }
    if (streamsRef.current.has(peerId)) {
      streamsRef.current.delete(peerId)
      const next: Record<string, MediaStream> = {}
      for (const [id, stream] of streamsRef.current) next[id] = stream
      setRemoteStreams(next)
    }
    if (participantsRef.current.delete(peerId)) syncParticipants()
    setActiveSpeakerId((prev) => (prev === peerId ? null : prev))
  }, [syncParticipants])

  const cleanupCall = useCallback((broadcastLeave: boolean) => {
    if (broadcastLeave && joinedRef.current) send({ kind: 'leave' })
    joinedRef.current = false
    for (const peerId of [...peersRef.current.keys()]) removePeer(peerId)
    peersRef.current.clear()
    pendingIceRef.current.clear()
    const local = localStreamRef.current
    localStreamRef.current = null
    if (local) {
      for (const track of local.getTracks()) {
        track.enabled = false
        track.stop()
      }
    }
    mutedRef.current = false
    setLocalMuted(false)
    participantsRef.current.clear()
    setParticipants([])
    streamsRef.current.clear()
    setRemoteStreams({})
    stopSpeakingLoop()
    setError(null)
    setStatus('idle')
  }, [removePeer, send, stopSpeakingLoop])

  const attachLocalAnalyser = useCallback((stream: MediaStream) => {
    if (selfId) attachAnalyser(selfId, stream)
  }, [attachAnalyser, selfId])

  const createPeer = useCallback((peerId: string): RTCPeerConnection | null => {
    const existing = peersRef.current.get(peerId)
    if (existing) return existing
    if (typeof RTCPeerConnection === 'undefined') return null
    let pc: RTCPeerConnection
    try {
      pc = new RTCPeerConnection({ iceServers: ICE_SERVERS })
    } catch {
      return null
    }
    const local = localStreamRef.current
    if (local) {
      for (const track of local.getTracks()) pc.addTrack(track, local)
    }
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        send({ kind: 'ice', to: peerId, candidate: event.candidate.toJSON() })
      }
    }
    pc.ontrack = (event) => {
      const stream = event.streams[0] ?? new MediaStream([event.track])
      streamsRef.current.set(peerId, stream)
      const next: Record<string, MediaStream> = {}
      for (const [id, item] of streamsRef.current) next[id] = item
      setRemoteStreams(next)
      attachAnalyser(peerId, stream)
    }
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        removePeer(peerId)
        setError('chat.groups.callError.network')
      }
    }
    peersRef.current.set(peerId, pc)
    return pc
  }, [attachAnalyser, removePeer, send])

  const flushIce = useCallback(async (peerId: string, pc: RTCPeerConnection) => {
    const queued = pendingIceRef.current.get(peerId)
    if (!queued || queued.length === 0) return
    pendingIceRef.current.delete(peerId)
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(candidate)
      } catch {
        // A single bad candidate must not kill the connection.
      }
    }
  }, [])

  const makeOffer = useCallback(async (peerId: string) => {
    try {
      const pc = createPeer(peerId)
      if (!pc) return
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      send({ kind: 'offer', to: peerId, sdp: offer })
    } catch {
      setError('chat.groups.callError.network')
    }
  }, [createPeer, send])

  const handleOffer = useCallback(async (from: string, sdp: RTCSessionDescriptionInit) => {
    try {
      const pc = createPeer(from)
      if (!pc) return
      await pc.setRemoteDescription(sdp)
      await flushIce(from, pc)
      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)
      send({ kind: 'answer', to: from, sdp: answer })
    } catch {
      setError('chat.groups.callError.network')
    }
  }, [createPeer, flushIce, send])

  const handleAnswer = useCallback(async (from: string, sdp: RTCSessionDescriptionInit) => {
    try {
      const pc = peersRef.current.get(from)
      if (!pc) return
      await pc.setRemoteDescription(sdp)
      await flushIce(from, pc)
    } catch {
      setError('chat.groups.callError.network')
    }
  }, [flushIce])

  const handleIce = useCallback(async (from: string, candidate: RTCIceCandidateInit) => {
    const pc = peersRef.current.get(from)
    if (!pc || !pc.remoteDescription) {
      const queued = pendingIceRef.current.get(from) ?? []
      queued.push(candidate)
      pendingIceRef.current.set(from, queued)
      return
    }
    try {
      await pc.addIceCandidate(candidate)
    } catch {
      // ignore invalid candidate
    }
  }, [])

  // Signaling listener
  useEffect(() => {
    const client = supabase
    if (!enabled || !groupId || !selfId || !client) {
      channelRef.current = null
      return
    }
    let disposed = false
    const channel = client.channel(`group-call:${groupId}`, {
      config: { broadcast: { self: false } },
    })
    channelRef.current = channel

    channel
      .on('broadcast', { event: 'call' }, (message: { payload?: unknown }) => {
        if (disposed) return
        const raw = message?.payload
        if (!isRecord(raw)) return
        const msg = raw as SignalMessage
        if (typeof msg.from !== 'string' || msg.from === selfId) return
        if (typeof msg.to === 'string' && msg.to !== selfId) return
        const from = msg.from
        const kind = msg.kind
        const name = typeof msg.name === 'string' ? msg.name : 'Listener'
        const muted = Boolean(msg.muted)
        if (kind === 'join') {
          ensureParticipant(from, name, muted)
          if (joinedRef.current) {
            // Deterministic initiator: the peer with the smaller id sends the offer.
            if (selfId < from) void makeOffer(from)
            // Otherwise reply with presence so the newcomer knows to offer us.
            else send({ kind: 'state', name: selfNameRef.current, muted: mutedRef.current })
          }
          return
        }
        if (kind === 'state') {
          ensureParticipant(from, name, muted)
          if (joinedRef.current && selfId < from && !peersRef.current.has(from)) void makeOffer(from)
          return
        }
        if (kind === 'offer' && isRecord(msg.sdp)) {
          if (!joinedRef.current) return
          ensureParticipant(from, name, muted)
          void handleOffer(from, msg.sdp as unknown as RTCSessionDescriptionInit)
          return
        }
        if (kind === 'answer' && isRecord(msg.sdp)) {
          ensureParticipant(from, name, muted)
          void handleAnswer(from, msg.sdp as unknown as RTCSessionDescriptionInit)
          return
        }
        if (kind === 'ice' && isRecord(msg.candidate)) {
          void handleIce(from, msg.candidate as unknown as RTCIceCandidateInit)
          return
        }
        if (kind === 'leave') {
          removePeer(from)
          return
        }
        if (kind === 'mute' && msg.to === selfId) {
          const local = localStreamRef.current
          if (local) {
            for (const track of local.getAudioTracks()) track.enabled = false
          }
          mutedRef.current = true
          setLocalMuted(true)
          const me = participantsRef.current.get(selfId)
          if (me) {
            participantsRef.current.set(selfId, { ...me, muted: true })
            syncParticipants()
          }
          onNoticeRef.current?.('chat.groups.callMutedByAdmin')
          return
        }
        if (kind === 'end') {
          if (adminIdsRef.current.includes(from)) {
            cleanupCall(false)
            onNoticeRef.current?.('chat.groups.callEndedByAdmin')
          }
          return
        }
      })
      .subscribe()

    return () => {
      disposed = true
      channelRef.current = null
      cleanupCall(false)
      try {
        void client.removeChannel(channel)
      } catch {
        // ignore
      }
    }
  }, [
    enabled,
    groupId,
    selfId,
    ensureParticipant,
    send,
    makeOffer,
    handleOffer,
    handleAnswer,
    handleIce,
    removePeer,
    syncParticipants,
    cleanupCall,
  ])

  // Global offline/online handling for graceful disconnect feedback.
  useEffect(() => {
    if (status !== 'joined') return
    const onOffline = () => setError('chat.groups.callError.network')
    const onOnline = () => setError(null)
    window.addEventListener('offline', onOffline)
    window.addEventListener('online', onOnline)
    return () => {
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('online', onOnline)
    }
  }, [status])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      cleanupCall(false)
    }
  }, [cleanupCall])

  const join = useCallback(async (initialMuted = false) => {
    if (statusRef.current !== 'idle' || joinedRef.current || !selfId) return
    if (!supabase || !channelRef.current) {
      setError('chat.groups.callError.unavailable')
      return
    }
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof RTCPeerConnection === 'undefined'
    ) {
      setError('chat.groups.callError.unsupported')
      return
    }
    setError(null)
    setStatus('connecting')
    try {
      const constraints: MediaStreamConstraints = {
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      }
      let stream: MediaStream
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints)
      } catch (err) {
        const name = (err as { name?: string } | null)?.name
        if (
          name === 'NotAllowedError' ||
          name === 'SecurityError' ||
          name === 'NotFoundError' ||
          name === 'NotReadableError' ||
          name === 'OverconstrainedError'
        ) {
          throw err
        }
        stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      }
      if (!mountedRef.current || !channelRef.current) {
        for (const track of stream.getTracks()) track.stop()
        return
      }
      localStreamRef.current = stream
      mutedRef.current = initialMuted
      setLocalMuted(initialMuted)
      if (initialMuted) {
        for (const track of stream.getAudioTracks()) track.enabled = false
      }
      joinedRef.current = true
      ensureParticipant(selfId, selfNameRef.current, initialMuted)
      attachLocalAnalyser(stream)
      setStatus('joined')
      send({ kind: 'join', name: selfNameRef.current, muted: initialMuted })
    } catch (err) {
      setError(mapMediaError(err))
      setStatus('idle')
    }
  }, [attachLocalAnalyser, ensureParticipant, selfId, send])

  const leave = useCallback(() => {
    cleanupCall(true)
  }, [cleanupCall])

  const toggleMute = useCallback(() => {
    if (!joinedRef.current) return
    const local = localStreamRef.current
    const next = !mutedRef.current
    mutedRef.current = next
    setLocalMuted(next)
    if (local) {
      for (const track of local.getAudioTracks()) track.enabled = !next
    }
    if (selfId) {
      const me = participantsRef.current.get(selfId)
      if (me) {
        participantsRef.current.set(selfId, { ...me, muted: next })
        syncParticipants()
      }
    }
    send({ kind: 'state', name: selfNameRef.current, muted: next })
  }, [selfId, send, syncParticipants])

  /** Admin action: ask a participant's client to mute its microphone. */
  const muteMember = useCallback((userId: string) => {
    if (!userId || userId === selfId) return
    send({ kind: 'mute', to: userId })
    const target = participantsRef.current.get(userId)
    if (target && !target.muted) {
      participantsRef.current.set(userId, { ...target, muted: true })
      syncParticipants()
    }
  }, [selfId, send, syncParticipants])

  /** Admin action: end the call for everyone. */
  const endCall = useCallback(() => {
    if (joinedRef.current) send({ kind: 'end' })
    cleanupCall(false)
  }, [cleanupCall, send])

  const clearError = useCallback(() => setError(null), [])

  return {
    status,
    joined: status === 'joined',
    error,
    clearError,
    participants,
    localMuted,
    activeSpeakerId,
    remoteStreams,
    join,
    leave,
    toggleMute,
    muteMember,
    endCall,
  }
}
