import { useEffect } from 'react'
import { supabase } from '@/lib/supabase'
import {
  applyRealtimeMessage,
  applyRealtimePresence,
  CHAT_PRESENCE_HEARTBEAT_MS,
  fetchPresence,
  markPresenceOfflineKeepalive,
  setChatAccessToken,
  setMyPresence,
  type ChatRealtimePayload,
} from '@/services/chat'
import { useAuth } from '@/store/auth'
import { useChat } from '@/store/chat'
import { usePlayer } from '@/store/player'

/**
 * App-wide chat transport: real heartbeat presence plus one realtime channel for direct messages
 * and presence rows. It mounts while a signed-in user exists, so incoming messages and presence
 * updates keep flowing even when the chat route is not open.
 */
export function ChatSyncBridge() {
  const userId = useAuth((s) => s.userId)

  useEffect(() => {
    const client = supabase
    if (!client || !userId) return
    let disposed = false
    let heartbeat: number | null = null

    // Keep the current access token cached for the page-close keepalive request.
    void client.auth.getSession().then(({ data }) => {
      if (!disposed) setChatAccessToken(data.session?.access_token ?? null)
    })
    const { data: authSub } = client.auth.onAuthStateChange((_event, session) => {
      setChatAccessToken(session?.access_token ?? null)
    })

    const clearHeartbeat = () => {
      if (heartbeat !== null) {
        window.clearInterval(heartbeat)
        heartbeat = null
      }
    }

    const isListening = () => usePlayer.getState().status === 'playing'

    const goOnline = () => {
      if (disposed || document.visibilityState === 'hidden') return
      clearHeartbeat()
      void setMyPresence(userId, true, isListening())
      heartbeat = window.setInterval(() => {
        if (document.visibilityState !== 'hidden') void setMyPresence(userId, true, isListening())
      }, CHAT_PRESENCE_HEARTBEAT_MS)
    }

    const goOffline = (keepalive = false) => {
      clearHeartbeat()
      if (keepalive) markPresenceOfflineKeepalive(userId)
      // Also send the normal request: the keepalive one can be dropped if no token is cached yet.
      void setMyPresence(userId, false)
    }

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') goOffline(true)
      else goOnline()
    }
    const onPageHide = () => goOffline(true)
    const onBeforeUnload = () => goOffline(true)
    const onOnline = () => goOnline()
    const onOffline = () => goOffline(false)

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)

    // Share the "listening now" hint with friends whenever playback starts or stops.
    const unsubscribePlayer = usePlayer.subscribe((state, prev) => {
      if (disposed || state.status === prev.status) return
      if (document.visibilityState === 'hidden') return
      void setMyPresence(userId, true, state.status === 'playing')
    })

    const channel = client
      .channel(`chat-sync:${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chat_messages' },
        (payload) => applyRealtimeMessage(payload as ChatRealtimePayload, userId),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chat_presence' },
        (payload) => applyRealtimePresence(payload as ChatRealtimePayload, userId),
      )
      .subscribe((status) => {
        if (status !== 'SUBSCRIBED' || disposed) return
        // Refresh presence for already known partners after a (re)connect.
        const ids = Object.keys(useChat.getState().threads)
        if (ids.length === 0) return
        void fetchPresence(ids)
          .then((map) => {
            if (disposed) return
            for (const [id, presence] of Object.entries(map)) useChat.getState().setPresence(id, presence)
          })
          .catch(() => undefined)
      })

    goOnline()

    return () => {
      disposed = true
      clearHeartbeat()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      unsubscribePlayer()
      authSub.subscription.unsubscribe()
      setChatAccessToken(null)
      markPresenceOfflineKeepalive(userId)
      void client.removeChannel(channel).catch(() => undefined)
    }
  }, [userId])

  return null
}
