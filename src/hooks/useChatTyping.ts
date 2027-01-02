import { useCallback, useEffect, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'

const TYPING_TTL_MS = 4500
const SEND_THROTTLE_MS = 1000
const IDLE_STOP_MS = 2600

function parseTypingPayload(value: unknown): { userId: string; typing: boolean } | null {
  if (typeof value !== 'object' || value === null) return null
  const raw = value as Record<string, unknown>
  if (typeof raw.userId !== 'string' || raw.userId.length === 0) return null
  if (typeof raw.typing !== 'boolean') return null
  return { userId: raw.userId, typing: raw.typing }
}

/**
 * Pair-scoped typing signal over Supabase realtime broadcast. The sender publishes `te = true`
 * while typing and `false` when it stops, sends, blurs or leaves; the receiver also expires the
 * signal after a short TTL so a dropped stop event can never leave "typing…" stuck. Channel or
 * cloud errors fail silently and never touch message delivery or the polling fallback.
 */
export function useChatTyping(selfId: string | null, partnerId: string | null, active: boolean) {
  const [partnerTyping, setPartnerTyping] = useState(false)
  const channelRef = useRef<RealtimeChannel | null>(null)
  const remoteTimerRef = useRef<number | null>(null)
  const idleTimerRef = useRef<number | null>(null)
  const lastSentRef = useRef(0)
  const sentRef = useRef(false)

  const clearRemoteTimer = useCallback(() => {
    if (remoteTimerRef.current !== null) {
      window.clearTimeout(remoteTimerRef.current)
      remoteTimerRef.current = null
    }
  }, [])

  const publish = useCallback(
    (typing: boolean) => {
      const channel = channelRef.current
      if (!channel || !selfId) return
      try {
        void channel
          .send({
            type: 'broadcast',
            event: 'typing',
            payload: { userId: selfId, typing, sentAt: Date.now() },
          })
          .catch(() => undefined)
      } catch {
        // Best-effort signal: message send and polling still work without it.
      }
    },
    [selfId],
  )

  useEffect(() => {
    const client = supabase
    if (!active || !selfId || !partnerId || !client) return
    const pair = [selfId, partnerId].sort().join(':')
    let disposed = false
    const channel = client.channel(`chat-typing:${pair}`, {
      config: { broadcast: { self: false } },
    })
    channelRef.current = channel

    channel
      .on('broadcast', { event: 'typing' }, (message: { payload?: unknown }) => {
        if (disposed) return
        const raw = parseTypingPayload(message?.payload)
        if (!raw || raw.userId === selfId) return
        clearRemoteTimer()
        if (raw.typing) {
          setPartnerTyping(true)
          remoteTimerRef.current = window.setTimeout(() => {
            remoteTimerRef.current = null
            setPartnerTyping(false)
          }, TYPING_TTL_MS)
        } else {
          setPartnerTyping(false)
        }
      })
      .subscribe(() => undefined)

    return () => {
      disposed = true
      if (sentRef.current) {
        sentRef.current = false
        try {
          void channel
            .send({
              type: 'broadcast',
              event: 'typing',
              payload: { userId: selfId, typing: false, sentAt: Date.now() },
            })
            .catch(() => undefined)
        } catch {
          // Best-effort stop signal during channel teardown.
        }
      }
      if (idleTimerRef.current !== null) {
        window.clearTimeout(idleTimerRef.current)
        idleTimerRef.current = null
      }
      clearRemoteTimer()
      channelRef.current = null
      setPartnerTyping(false)
      void client.removeChannel(channel).catch(() => undefined)
    }
  }, [selfId, partnerId, active, clearRemoteTimer])

  const stopTyping = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current)
      idleTimerRef.current = null
    }
    if (sentRef.current) {
      sentRef.current = false
      lastSentRef.current = 0
      publish(false)
    }
  }, [publish])

  const notifyTyping = useCallback(() => {
    if (!active || !selfId || !partnerId) return
    const now = Date.now()
    if (!sentRef.current || now - lastSentRef.current >= SEND_THROTTLE_MS) {
      lastSentRef.current = now
      sentRef.current = true
      publish(true)
    }
    if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current)
    idleTimerRef.current = window.setTimeout(() => {
      idleTimerRef.current = null
      sentRef.current = false
      publish(false)
    }, IDLE_STOP_MS)
  }, [active, selfId, partnerId, publish])

  return {
    partnerTyping: Boolean(active && partnerTyping),
    notifyTyping,
    stopTyping,
  }
}
