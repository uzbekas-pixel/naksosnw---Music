import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { createScopedStorage, onScopeChange, scopedKey } from '@/lib/accountScope'
import type { Track } from '@/data/types'

export type ChatMessageKind = 'text' | 'track' | 'image' | 'voice'

export interface ChatVoice {
  dataUrl: string
  duration: number
  /** Real amplitude peaks sampled when the recording was made, 0–1 each. */
  peaks?: number[]
}

export interface ChatReaction {
  emoji: string
  from: 'me' | 'them'
}

export interface ChatMessage {
  id: string
  from: 'me' | 'them'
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
  /** Outgoing read receipt: false/undefined = sent, true = read by the partner. */
  read?: boolean
  /** Emoji reactions on this message. */
  reactions?: ChatReaction[]
}

interface ChatState {
  threads: Record<string, ChatMessage[]>
  /** Epoch ms when the partner was last seen active (read a message), per partner id. */
  lastSeen: Record<string, number>
  /** Epoch ms up to which the user has read each thread, per partner id. */
  readAt: Record<string, number>
  markThreadRead: (partnerId: string, at: number) => void
  addMessage: (partnerId: string, message: ChatMessage) => void
  insertMessageAt: (partnerId: string, message: ChatMessage, index: number) => void
  updateMessage: (partnerId: string, messageId: string, patch: Partial<ChatMessage>) => void
  deleteMessage: (partnerId: string, messageId: string) => void
  toggleReaction: (partnerId: string, messageId: string, emoji: string) => void
  markOutgoingRead: (partnerId: string) => void
  setLastSeen: (partnerId: string, at: number) => void
}

const STORAGE_KEY = 'monolith:chat-v1'

export const useChat = create<ChatState>()(
  persist(
    (set) => ({
      threads: {},
      lastSeen: {},
      readAt: {},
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
          const next = [...previous, message].slice(-200)
          return { threads: { ...s.threads, [partnerId]: next } }
        }),
      insertMessageAt: (partnerId, message, index) =>
        set((s) => {
          const previous = s.threads[partnerId] ?? []
          const at = Math.max(0, Math.min(previous.length, index))
          const next = [...previous.slice(0, at), message, ...previous.slice(at)].slice(-200)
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
      deleteMessage: (partnerId, messageId) =>
        set((s) => {
          const previous = s.threads[partnerId]
          if (!previous) return s
          return {
            threads: {
              ...s.threads,
              [partnerId]: previous.filter((message) => message.id !== messageId),
            },
          }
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
      markOutgoingRead: (partnerId) =>
        set((s) => {
          const previous = s.threads[partnerId]
          if (!previous) return s
          let changed = false
          const next = previous.map((message) => {
            if (message.from === 'me' && !message.read) {
              changed = true
              return { ...message, read: true }
            }
            return message
          })
          return changed ? { threads: { ...s.threads, [partnerId]: next } } : s
        }),
      setLastSeen: (partnerId, at) =>
        set((s) => ({ lastSeen: { ...(s.lastSeen ?? {}), [partnerId]: at } })),
    }),
    {
      name: STORAGE_KEY,
      storage: createScopedStorage(() => localStorage),
      version: 2,
      migrate: (persisted) => {
        const old = persisted as Partial<ChatState> | undefined
        const legacyIds = ['aria', 'nova', 'mira']
        const withoutLegacy = <T>(map: Record<string, T> | undefined): Record<string, T> => {
          const next = { ...(map ?? {}) }
          for (const id of legacyIds) delete next[id]
          return next
        }
        // Drop saved threads, presence and read marks from the removed demo contacts.
        return {
          ...old,
          threads: withoutLegacy(old?.threads),
          lastSeen: withoutLegacy(old?.lastSeen),
          readAt: withoutLegacy(old?.readAt),
        } as ChatState
      },
    },
  ),
)

onScopeChange(() => {
  useChat.setState({ threads: {}, lastSeen: {}, readAt: {} })
  void useChat.persist.rehydrate()
})

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === scopedKey(STORAGE_KEY)) void useChat.persist.rehydrate()
  })
}
