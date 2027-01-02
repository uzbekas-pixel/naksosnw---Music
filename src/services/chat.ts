import { supabase, supabaseAnonKey, supabaseUrl } from '@/lib/supabase'
import type { Track } from '@/data/types'
import {
  useChat,
  type ChatMessage,
  type ChatMessageKind,
  type ChatReaction,
  type ChatVoice,
  type PartnerPresence,
} from '@/store/chat'

/** Presence heartbeat settings. A partner is online only with `is_online` and a fresh heartbeat. */
export const CHAT_PRESENCE_HEARTBEAT_MS = 15_000
export const CHAT_PRESENCE_TTL_MS = 45_000

const CHAT_KINDS: readonly ChatMessageKind[] = ['text', 'track', 'image', 'voice']

interface ChatMessageRow {
  id: string
  sender_id: string
  recipient_id: string
  kind: string
  body: string | null
  track: unknown
  image: string | null
  voice: unknown
  reply_to: string | null
  edited_at: string | null
  pinned: boolean | null
  read_at: string | null
  reactions: unknown
  created_at: string
}

interface ChatPresenceRow {
  user_id: string
  is_online: boolean
  last_seen_at: string
  is_listening?: boolean | null
}

interface DbReaction {
  emoji: string
  user_id: string
}

function requireClient() {
  if (!supabase) throw new Error('Cloud is not configured')
  return supabase
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseTime(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return Date.now()
}

function asKind(value: unknown): ChatMessageKind {
  return typeof value === 'string' && (CHAT_KINDS as readonly string[]).includes(value)
    ? (value as ChatMessageKind)
    : 'text'
}

function asTrack(value: unknown): Track | undefined {
  return isRecord(value) && typeof value.id === 'string' && typeof value.title === 'string'
    ? (value as unknown as Track)
    : undefined
}

function asVoice(value: unknown): ChatVoice | undefined {
  if (!isRecord(value) || typeof value.dataUrl !== 'string') return undefined
  const peaks = Array.isArray(value.peaks)
    ? value.peaks.filter((item): item is number => typeof item === 'number')
    : undefined
  return {
    dataUrl: value.dataUrl,
    duration: typeof value.duration === 'number' ? value.duration : 0,
    ...(peaks && peaks.length > 0 ? { peaks } : {}),
  }
}

function readDbReactions(value: unknown): DbReaction[] {
  if (!Array.isArray(value)) return []
  const out: DbReaction[] = []
  for (const item of value) {
    if (!isRecord(item)) continue
    if (typeof item.emoji !== 'string' || typeof item.user_id !== 'string') continue
    out.push({ emoji: item.emoji, user_id: item.user_id })
  }
  return out
}

/** Convert a database row into the UI message shape, relative to the signed-in viewer. */
export function rowToChatMessage(row: ChatMessageRow, selfId: string): ChatMessage {
  const mine = row.sender_id === selfId
  const reactions: ChatReaction[] = readDbReactions(row.reactions).map((reaction) => ({
    emoji: reaction.emoji,
    from: reaction.user_id === selfId ? 'me' : 'them',
    userId: reaction.user_id,
  }))
  return {
    id: row.id,
    from: mine ? 'me' : 'them',
    senderId: row.sender_id,
    kind: asKind(row.kind),
    ...(row.body ? { text: row.body } : {}),
    ...(row.track ? { track: asTrack(row.track) } : {}),
    ...(row.image ? { image: row.image } : {}),
    ...(row.voice ? { voice: asVoice(row.voice) } : {}),
    createdAt: parseTime(row.created_at),
    ...(row.reply_to ? { replyTo: row.reply_to } : {}),
    ...(row.edited_at ? { editedAt: parseTime(row.edited_at) } : {}),
    ...(row.pinned ? { pinned: true } : {}),
    read: row.read_at != null,
    status: mine ? 'sent' : undefined,
    ...(reactions.length > 0 ? { reactions } : {}),
  }
}

export function toDbReactions(reactions: ChatReaction[] | undefined, selfId: string, partnerId: string): DbReaction[] {
  return (reactions ?? []).map((reaction) => ({
    emoji: reaction.emoji,
    user_id: reaction.from === 'me' ? selfId : (reaction.userId ?? partnerId),
  }))
}

function toInsertRow(message: ChatMessage, selfId: string, partnerId: string): Record<string, unknown> {
  return {
    id: message.id,
    sender_id: selfId,
    recipient_id: partnerId,
    kind: message.kind,
    body: message.text ?? null,
    track: message.track ?? null,
    image: message.image ?? null,
    voice: message.voice ?? null,
    reply_to: message.replyTo ?? null,
    pinned: Boolean(message.pinned),
    reactions: toDbReactions(message.reactions, selfId, partnerId),
    created_at: new Date(message.createdAt).toISOString(),
  }
}

/** Load the newest messages between two accounts in chronological order. */
export async function fetchChatMessages(
  selfId: string,
  partnerId: string,
  limit = 200,
): Promise<ChatMessage[]> {
  const client = requireClient()
  const { data, error } = await client
    .from('chat_messages')
    .select('*')
    .or(
      `and(sender_id.eq.${selfId},recipient_id.eq.${partnerId}),and(sender_id.eq.${partnerId},recipient_id.eq.${selfId})`,
    )
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  const rows = ((data ?? []) as ChatMessageRow[]).slice().reverse()
  return rows.map((row) => rowToChatMessage(row, selfId))
}

/**
 * Persist a message on the server. Uses the client-generated id as the primary key so a retry or
 * the realtime echo of the same send can never create a duplicate row.
 */
export async function sendChatMessage(
  selfId: string,
  partnerId: string,
  message: ChatMessage,
): Promise<ChatMessage> {
  const client = requireClient()
  const { data, error } = await client
    .from('chat_messages')
    .upsert(toInsertRow(message, selfId, partnerId), { onConflict: 'id' })
    .select('*')
    .single()
  if (error) throw error
  return rowToChatMessage(data as ChatMessageRow, selfId)
}

/** Edit the body of an outgoing text message. */
export async function editChatMessage(
  selfId: string,
  messageId: string,
  text: string,
): Promise<ChatMessage> {
  const client = requireClient()
  const { data, error } = await client
    .from('chat_messages')
    .update({ body: text, edited_at: new Date().toISOString() })
    .eq('id', messageId)
    .eq('sender_id', selfId)
    .select('*')
    .single()
  if (error) throw error
  return rowToChatMessage(data as ChatMessageRow, selfId)
}

/** Save reaction changes or the pinned flag on an existing message. */
export async function updateChatMessageRemote(
  selfId: string,
  messageId: string,
  patch: { pinned?: boolean; reactions?: ChatReaction[]; partnerId?: string },
): Promise<ChatMessage> {
  const client = requireClient()
  const row: Record<string, unknown> = {}
  if (patch.pinned !== undefined) row.pinned = patch.pinned
  if (patch.reactions !== undefined) {
    row.reactions = toDbReactions(patch.reactions, selfId, patch.partnerId ?? '')
  }
  const { data, error } = await client
    .from('chat_messages')
    .update(row)
    .eq('id', messageId)
    .select('*')
    .single()
  if (error) throw error
  return rowToChatMessage(data as ChatMessageRow, selfId)
}

/** Hard-delete messages so both sides lose them and a refresh cannot bring them back. */
export async function deleteChatMessages(ids: string[]): Promise<void> {
  const client = requireClient()
  const wanted = ids.filter(Boolean)
  if (wanted.length === 0) return
  const { data, error } = await client.from('chat_messages').delete().in('id', wanted).select('id')
  if (error) throw error
  if ((data?.length ?? 0) < wanted.length) {
    // A row may have been deleted already by the other side. If it still exists, the delete was
    // blocked (for example a missing RLS delete policy), so report it instead of pretending success.
    const { data: still, error: checkError } = await client
      .from('chat_messages')
      .select('id')
      .in('id', wanted)
    if (checkError) throw checkError
    if ((still?.length ?? 0) > 0) throw new Error('Message delete was rejected')
  }
}

/**
 * Delete every message between two accounts, including rows older than the loaded 200-message
 * window. Verifies the delete actually landed so a missing RLS policy is reported instead of
 * pretending the history is gone.
 */
export async function deleteConversationMessages(selfId: string, partnerId: string): Promise<void> {
  const client = requireClient()
  const filter = `and(sender_id.eq.${selfId},recipient_id.eq.${partnerId}),and(sender_id.eq.${partnerId},recipient_id.eq.${selfId})`
  const { error } = await client.from('chat_messages').delete().or(filter).select('id')
  if (error) throw error
  const { data: remaining, error: checkError } = await client
    .from('chat_messages')
    .select('id')
    .or(filter)
    .limit(1)
  if (checkError) throw checkError
  if ((remaining?.length ?? 0) > 0) throw new Error('Chat clear was rejected')
}

/** Re-insert deleted outgoing messages for the short Undo window. */
export async function restoreChatMessages(
  selfId: string,
  partnerId: string,
  messages: ChatMessage[],
): Promise<void> {
  const client = requireClient()
  const rows = messages
    .filter((message) => message.from === 'me')
    .map((message) => toInsertRow(message, selfId, partnerId))
  if (rows.length === 0) return
  const { error } = await client.from('chat_messages').upsert(rows, { onConflict: 'id' })
  if (error) throw error
}

/** Mark every incoming unread message in a conversation as read by the current user. */
export async function markConversationRead(selfId: string, partnerId: string): Promise<void> {
  const client = requireClient()
  const { error } = await client
    .from('chat_messages')
    .update({ read_at: new Date().toISOString() })
    .eq('sender_id', partnerId)
    .eq('recipient_id', selfId)
    .is('read_at', null)
  if (error) throw error
}

function presenceFromRow(row: ChatPresenceRow, now = Date.now()): PartnerPresence {
  const lastSeenAt = parseTime(row.last_seen_at)
  const online = Boolean(row.is_online) && now - lastSeenAt < CHAT_PRESENCE_TTL_MS
  return {
    online,
    lastSeenAt,
    listening: online && Boolean(row.is_listening),
  }
}

/** Fetch current presence rows for the visible people list. */
export async function fetchPresence(
  userIds: string[],
): Promise<Record<string, PartnerPresence>> {
  if (!supabase || userIds.length === 0) return {}
  const { data, error } = await supabase
    .from('chat_presence')
    .select('user_id, is_online, last_seen_at, is_listening')
    .in('user_id', userIds)
  if (error) throw error
  const now = Date.now()
  const out: Record<string, PartnerPresence> = {}
  for (const row of (data ?? []) as ChatPresenceRow[]) {
    out[row.user_id] = presenceFromRow(row, now)
  }
  return out
}

/** Upsert the current account's presence heartbeat. */
export async function setMyPresence(
  userId: string,
  online: boolean,
  listening = false,
): Promise<void> {
  if (!supabase || !userId) return
  const now = new Date().toISOString()
  const { error } = await supabase.from('chat_presence').upsert(
    {
      user_id: userId,
      is_online: online,
      is_listening: online && listening,
      last_seen_at: now,
      updated_at: now,
    },
    { onConflict: 'user_id' },
  )
  if (error) console.warn('[chat] could not update presence', error.message)
}

let cachedAccessToken: string | null = null

/** Kept in sync by the chat sync bridge so keepalive requests can use the current JWT. */
export function setChatAccessToken(token: string | null): void {
  cachedAccessToken = token
}

/**
 * Best-effort offline mark when the page is closing. Uses `fetch(..., { keepalive: true })`
 * straight to PostgREST because the Supabase client does not keep the request alive on unload.
 */
export function markPresenceOfflineKeepalive(userId: string): void {
  if (!supabaseUrl || !supabaseAnonKey || !cachedAccessToken || !userId) return
  const now = new Date().toISOString()
  try {
    void fetch(`${supabaseUrl}/rest/v1/chat_presence?user_id=eq.${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      keepalive: true,
      headers: {
        apikey: supabaseAnonKey,
        Authorization: `Bearer ${cachedAccessToken}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ is_online: false, last_seen_at: now, updated_at: now }),
    }).catch(() => undefined)
  } catch {
    // The heartbeat TTL still moves the user offline if the keepalive request cannot be sent.
  }
}

export interface ChatRealtimePayload {
  eventType?: string
  new?: Record<string, unknown>
  old?: Record<string, unknown>
}

/** Route one realtime message event into the local store. */
export function applyRealtimeMessage(payload: ChatRealtimePayload, selfId: string): void {
  const event = payload.eventType
  if (event === 'DELETE') {
    const id = payload.old?.id
    if (typeof id === 'string') useChat.getState().removeMessageEverywhere(id)
    return
  }
  const row = payload.new
  if (!isRecord(row)) return
  const id = typeof row.id === 'string' ? row.id : ''
  const senderId = typeof row.sender_id === 'string' ? row.sender_id : ''
  const recipientId = typeof row.recipient_id === 'string' ? row.recipient_id : ''
  if (!id || !senderId || !recipientId) return
  if (senderId !== selfId && recipientId !== selfId) return
  const partnerId = senderId === selfId ? recipientId : senderId
  const message = rowToChatMessage(row as unknown as ChatMessageRow, selfId)
  const cutoff = useChat.getState().clearedAt?.[partnerId] ?? 0
  if (cutoff > 0 && message.createdAt <= cutoff) return
  useChat.getState().upsertMessage(partnerId, message)
}

/** Route one realtime presence event into the local store. */
export function applyRealtimePresence(payload: ChatRealtimePayload, selfId: string): void {
  const event = payload.eventType
  if (event === 'DELETE') {
    const id = payload.old?.user_id
    if (typeof id === 'string' && id !== selfId) useChat.getState().setPresence(id, null)
    return
  }
  const row = payload.new
  if (!isRecord(row)) return
  const userId = typeof row.user_id === 'string' ? row.user_id : ''
  if (!userId || userId === selfId) return
  const lastSeenAt = parseTime(row.last_seen_at)
  const online =
    Boolean(row.is_online) && Date.now() - lastSeenAt < CHAT_PRESENCE_TTL_MS
  useChat.getState().setPresence(userId, { online, lastSeenAt, listening: online && Boolean(row.is_listening) })
}
