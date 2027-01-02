import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange, scopedKey } from '@/lib/accountScope'
import type { Track } from '@/data/types'

export type ChatMessageKind = 'text' | 'track' | 'image' | 'voice'

/** Delivery state of an outgoing message. Server-acknowledged messages are `sent`. */
export type ChatMessageStatus = 'pending' | 'sent' | 'failed'

export interface ChatVoice {
  dataUrl: string
  duration: number
  /** Real amplitude peaks sampled when the recording was made, 0–1 each. */
  peaks?: number[]
}

export interface ChatReaction {
  emoji: string
  from: 'me' | 'them'
  /** Reactor's account id (used for group reactions so several members can react cleanly). */
  userId?: string
}

/** Real presence reported by the partner's heartbeat row. */
export interface PartnerPresence {
  online: boolean
  /** Epoch ms of the partner's last heartbeat (or last active moment). */
  lastSeenAt: number
  /** True while the account reports active music playback in its presence heartbeat. */
  listening?: boolean
}

export interface ChatMessage {
  id: string
  from: 'me' | 'them'
  /** Sender's account id (group messages show names and admin delete permissions). */
  senderId?: string
  kind: ChatMessageKind
  text?: string
  track?: Track
  image?: string
  voice?: ChatVoice
  createdAt: number
  /** Id of the message this one replies to. */
  replyTo?: string
  /** Set when the sender edits the text; shown as an `edited` marker. */
  editedAt?: number
  /** True while the message is pinned to the top of the thread. */
  pinned?: boolean
  /** Outgoing read receipt: true only after the partner marked the row read on the server. */
  read?: boolean
  /** Delivery state for outgoing messages (`sent` = stored on the server). */
  status?: ChatMessageStatus
  /** Emoji reactions on this message. */
  reactions?: ChatReaction[]
}

interface ChatState {
  threads: Record<string, ChatMessage[]>
  /** Messages at or before this epoch ms are hidden for this account only. */
  clearedAt: Record<string, number>
  /** Epoch ms up to which the user has read each thread, per partner id. */
  readAt: Record<string, number>
  /** Real online state and last heartbeat per partner id. */
  presence: Record<string, PartnerPresence>
  markThreadRead: (partnerId: string, at: number) => void
  addMessage: (partnerId: string, message: ChatMessage) => void
  insertMessageAt: (partnerId: string, message: ChatMessage, index: number) => void
  /** Insert or merge one message (dedupes optimistic + realtime echoes) and keep order. */
  upsertMessage: (partnerId: string, message: ChatMessage) => void
  /** Replace server-backed messages with a fresh fetch, keeping only local pending/failed rows. */
  replaceServerMessages: (partnerId: string, serverMessages: ChatMessage[]) => void
  updateMessage: (partnerId: string, messageId: string, patch: Partial<ChatMessage>) => void
  setMessageStatus: (partnerId: string, messageId: string, status: ChatMessageStatus) => void
  deleteMessage: (partnerId: string, messageId: string) => void
  /** Remove a message from every cached thread (realtime DELETE has no partner filter). */
  removeMessageEverywhere: (messageId: string) => void
  /** Empty one conversation while keeping the thread key and partner available. */
  clearThread: (partnerId: string) => void
  /** Remove a conversation's cached messages and read state after deleting the chat. */
  deleteThread: (partnerId: string) => void
  /** Hide messages up to `at` for this user without touching the other side's copy. */
  setClearedAt: (partnerId: string, at: number) => void
  toggleReaction: (partnerId: string, messageId: string, emoji: string) => void
  setPresence: (partnerId: string, presence: PartnerPresence | null) => void
}

const STORAGE_KEY = 'monolith:chat-v1'

function sortMessages(list: ChatMessage[]): ChatMessage[] {
  return [...list].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

export const useChat = create<ChatState>()(
  persist(
    (set) => ({
      threads: {},
      clearedAt: {},
      readAt: {},
      presence: {},
      markThreadRead: (partnerId, at) =>
        set((s) => {
          const current = s.readAt ?? {}
          if ((current[partnerId] ?? 0) >= at) return s
          return { readAt: { ...current, [partnerId]: at } }
        }),
      addMessage: (partnerId, message) =>
        set((s) => {
          const previous = s.threads[partnerId] ?? []
          // Keep the newest 200 messages per thread so local storage stays bounded.
          const next = sortMessages([...previous, message]).slice(-200)
          return { threads: { ...s.threads, [partnerId]: next } }
        }),
      insertMessageAt: (partnerId, message, index) =>
        set((s) => {
          const previous = s.threads[partnerId] ?? []
          const at = Math.max(0, Math.min(previous.length, index))
          const next = sortMessages([...previous.slice(0, at), message, ...previous.slice(at)]).slice(-200)
          return { threads: { ...s.threads, [partnerId]: next } }
        }),
      upsertMessage: (partnerId, message) =>
        set((s) => {
          const previous = s.threads[partnerId] ?? []
          const index = previous.findIndex((item) => item.id === message.id)
          let next: ChatMessage[]
          if (index >= 0) {
            next = previous.map((item, i) => {
              if (i !== index) return item
              // Keep a locally pending row marked pending until the server copy arrives.
              const status = message.status ?? item.status
              return { ...item, ...message, ...(status ? { status } : {}) }
            })
          } else {
            next = [...previous, message]
          }
          return { threads: { ...s.threads, [partnerId]: sortMessages(next).slice(-200) } }
        }),
      replaceServerMessages: (partnerId, serverMessages) =>
        set((s) => {
          const local = s.threads[partnerId] ?? []
          const serverIds = new Set(serverMessages.map((message) => message.id))
          const unsaved = local.filter(
            (message) => !serverIds.has(message.id) && (message.status === 'pending' || message.status === 'failed'),
          )
          const next = sortMessages([...serverMessages, ...unsaved]).slice(-200)
          return { threads: { ...s.threads, [partnerId]: next } }
        }),
      updateMessage: (partnerId, messageId, patch) =>
        set((s) => {
          const previous = s.threads[partnerId]
          if (!previous) return s
          return {
            threads: {
              ...s.threads,
              [partnerId]: previous.map((message) =>
                message.id === messageId ? { ...message, ...patch } : message,
              ),
            },
          }
        }),
      setMessageStatus: (partnerId, messageId, status) =>
        set((s) => {
          const previous = s.threads[partnerId]
          if (!previous) return s
          return {
            threads: {
              ...s.threads,
              [partnerId]: previous.map((message) =>
                message.id === messageId ? { ...message, status } : message,
              ),
            },
          }
        }),
      deleteMessage: (partnerId, messageId) =>
        set((s) => {
          const previous = s.threads[partnerId]
          if (!previous) return s
          const next = previous.filter((message) => message.id !== messageId)
          if (next.length === previous.length) return s
          return { threads: { ...s.threads, [partnerId]: next } }
        }),
      removeMessageEverywhere: (messageId) =>
        set((s) => {
          let changed = false
          const threads: Record<string, ChatMessage[]> = {}
          for (const [partnerId, list] of Object.entries(s.threads)) {
            const next = list.filter((message) => message.id !== messageId)
            threads[partnerId] = next
            if (next.length !== list.length) changed = true
          }
          return changed ? { threads } : s
        }),
      clearThread: (partnerId) =>
        set((s) => {
          const readAt = { ...(s.readAt ?? {}) }
          delete readAt[partnerId]
          return {
            threads: { ...s.threads, [partnerId]: [] },
            readAt,
          }
        }),
      deleteThread: (partnerId) =>
        set((s) => {
          const threads = { ...s.threads }
          delete threads[partnerId]
          const readAt = { ...(s.readAt ?? {}) }
          delete readAt[partnerId]
          return { threads, readAt }
        }),
      setClearedAt: (partnerId, at) =>
        set((s) => {
          const current = s.clearedAt ?? {}
          const next = Math.max(at, current[partnerId] ?? 0)
          return { clearedAt: { ...current, [partnerId]: next } }
        }),
      toggleReaction: (partnerId, messageId, emoji) =>
        set((s) => {
          const previous = s.threads[partnerId]
          if (!previous) return s
          return {
            threads: {
              ...s.threads,
              [partnerId]: previous.map((message) => {
                if (message.id !== messageId) return message
                const reactions = message.reactions ?? []
                const mine = reactions.find((r) => r.from === 'me' && r.emoji === emoji)
                const nextReactions = mine
                  ? reactions.filter((r) => !(r.from === 'me' && r.emoji === emoji))
                  : [...reactions.filter((r) => !(r.from === 'me' && r.emoji === emoji)), { emoji, from: 'me' as const }]
                return { ...message, reactions: nextReactions }
              }),
            },
          }
        }),
      setPresence: (partnerId, presence) =>
        set((s) => {
          const current = { ...(s.presence ?? {}) }
          if (presence) current[partnerId] = presence
          else delete current[partnerId]
          return { presence: current }
        }),
    }),
    {
      name: STORAGE_KEY,
      storage: createScopedStorage(() => localStorage),
      version: 4,
      migrate: (persisted) => {
        const old = persisted as Partial<ChatState> & { lastSeen?: unknown } | undefined
        const legacyIds = ['aria', 'nova', 'mira']
        const withoutLegacy = <T>(map: Record<string, T> | undefined): Record<string, T> => {
          const next = { ...(map ?? {}) }
          for (const id of legacyIds) delete next[id]
          return next
        }
        const threads: Record<string, ChatMessage[]> = {}
        for (const [partnerId, list] of Object.entries(withoutLegacy(old?.threads))) {
          threads[partnerId] = sortMessages(
            (list ?? []).map((message) => ({
              ...message,
              // A pending row from a previous session was never acknowledged: allow retry or reconcile.
              ...(message.status === 'pending' ? { status: 'failed' as const } : {}),
            })),
          ).slice(-200)
        }
        // Drop the old simulated `lastSeen` and legacy presence map.
        return {
          ...old,
          threads,
          clearedAt: old?.clearedAt ?? {},
          readAt: withoutLegacy(old?.readAt),
          presence: {},
        } as ChatState
      },
    },
  ),
)

/** A pending row loaded from a previous session was never acknowledged; mark it failed for retry. */
function failStalePending(): void {
  const state = useChat.getState()
  for (const [partnerId, list] of Object.entries(state.threads)) {
    for (const message of list) {
      if (message.status === 'pending') state.setMessageStatus(partnerId, message.id, 'failed')
    }
  }
}
useChat.persist.onFinishHydration(failStalePending)
failStalePending()

onScopeChange(() => {
  useChat.setState({ threads: {}, readAt: {}, presence: {} })
  void useChat.persist.rehydrate()
})

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === scopedKey(STORAGE_KEY)) void useChat.persist.rehydrate()
  })
}
