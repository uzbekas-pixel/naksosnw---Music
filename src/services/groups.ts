import { supabase } from '@/lib/supabase'
import { fetchProfilesByIds, type UserProfile } from '@/services/profiles'
import { rowToChatMessage, toDbReactions } from '@/services/chat'
import type { ChatMessage, ChatReaction } from '@/store/chat'

export type GroupRole = 'owner' | 'admin' | 'member'
export type GroupPlaybackMode = 'admins' | 'everyone'

export interface GroupMember {
  userId: string
  role: GroupRole
  muted: boolean
  joinedAt: number
  name: string
  handle: string | null
  avatarUrl: string | null
}

export interface ChatGroup {
  id: string
  name: string
  description: string | null
  avatar: string | null
  ownerId: string
  playbackMode: GroupPlaybackMode
  createdAt: number
  members: GroupMember[]
}

export interface GroupMessageRow {
  id: string
  group_id: string
  sender_id: string
  kind: string
  body: string | null
  track: unknown
  image: string | null
  voice: unknown
  reply_to: string | null
  edited_at: string | null
  pinned: boolean | null
  reactions: unknown
  created_at: string
}

interface GroupRow {
  id: string
  name: string
  description: string | null
  avatar: string | null
  owner_id: string
  playback_mode: string
  created_at: string
}

interface MemberRow {
  group_id: string
  user_id: string
  role: string
  muted: boolean
  joined_at: string
}

function requireClient() {
  if (!supabase) throw new Error('Cloud is not configured')
  return supabase
}

function parseTime(value: unknown): number {
  if (typeof value === 'string') {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return Date.now()
}

function asRole(value: unknown): GroupRole {
  return value === 'owner' || value === 'admin' ? value : 'member'
}

function asPlayback(value: unknown): GroupPlaybackMode {
  return value === 'admins' ? 'admins' : 'everyone'
}

function memberFrom(row: MemberRow, profile: UserProfile | undefined): GroupMember {
  return {
    userId: row.user_id,
    role: asRole(row.role),
    muted: Boolean(row.muted),
    joinedAt: parseTime(row.joined_at),
    name: profile?.displayName?.trim() || profile?.username?.trim() || 'Listener',
    handle: profile?.username ?? null,
    avatarUrl: profile?.avatarUrl ?? null,
  }
}

async function attachMembers(groups: GroupRow[]): Promise<ChatGroup[]> {
  if (groups.length === 0) return []
  const client = requireClient()
  const ids = groups.map((group) => group.id)
  const { data, error } = await client.from('chat_group_members').select('*').in('group_id', ids)
  if (error) throw error
  const memberRows = (data ?? []) as MemberRow[]
  let profiles: UserProfile[] = []
  try {
    profiles = await fetchProfilesByIds(memberRows.map((row) => row.user_id))
  } catch {
    // Keep group usable even if profile cards cannot load.
  }
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]))
  const membersByGroup = new Map<string, GroupMember[]>()
  for (const row of memberRows) {
    const list = membersByGroup.get(row.group_id) ?? []
    list.push(memberFrom(row, profileById.get(row.user_id)))
    membersByGroup.set(row.group_id, list)
  }
  return groups.map((group) => {
    const members = (membersByGroup.get(group.id) ?? []).sort((a, b) => {
      const rank = (role: GroupRole) => (role === 'owner' ? 0 : role === 'admin' ? 1 : 2)
      return rank(a.role) - rank(b.role) || a.name.localeCompare(b.name)
    })
    return {
      id: group.id,
      name: group.name,
      description: group.description,
      avatar: group.avatar,
      ownerId: group.owner_id,
      playbackMode: asPlayback(group.playback_mode),
      createdAt: parseTime(group.created_at),
      members,
    }
  })
}

/** Groups the user belongs to, with member lists and roles. */
export async function fetchMyGroups(selfId: string): Promise<ChatGroup[]> {
  const client = requireClient()
  const { data: membership, error: membershipError } = await client
    .from('chat_group_members')
    .select('group_id')
    .eq('user_id', selfId)
  if (membershipError) throw membershipError
  const ids = ((membership ?? []) as { group_id: string }[]).map((row) => row.group_id)
  if (ids.length === 0) return []
  const { data, error } = await client
    .from('chat_groups')
    .select('*')
    .in('id', ids)
    .order('created_at', { ascending: false })
  if (error) throw error
  const groups = await attachMembers((data ?? []) as GroupRow[])
  return groups.sort((a, b) => b.createdAt - a.createdAt)
}

export async function fetchGroupById(groupId: string): Promise<ChatGroup | null> {
  const client = requireClient()
  const { data, error } = await client.from('chat_groups').select('*').eq('id', groupId).maybeSingle()
  if (error) throw error
  if (!data) return null
  const groups = await attachMembers([data as GroupRow])
  return groups[0] ?? null
}

export interface CreateGroupInput {
  name: string
  description?: string
  avatar?: string | null
  memberIds: string[]
}

export type GroupCreateErrorCode =
  | 'not_signed_in'
  | 'invalid_name'
  | 'invalid_description'
  | 'invalid_avatar'
  | 'permission'
  | 'members'
  | 'load_failed'
  | 'unknown'

/** Typed error so the dialog can show a clear, specific message for each failure. */
export class GroupCreateError extends Error {
  code: GroupCreateErrorCode

  constructor(code: GroupCreateErrorCode, message: string) {
    super(message)
    this.name = 'GroupCreateError'
    this.code = code
  }
}

function isRlsError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const e = error as { code?: unknown; message?: unknown }
  return e.code === '42501' || /row-level security|permission denied/i.test(String(e.message ?? ''))
}

function errorCodeOf(error: unknown): string {
  if (!error || typeof error !== 'object') return ''
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : ''
}

function errorMessageOf(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message)
  return 'Unknown error'
}

/** Create a group, add the creator as owner + selected friends, roll back on partial failure. */
export async function createGroup(selfId: string, input: CreateGroupInput): Promise<ChatGroup> {
  const client = requireClient()
  const name = input.name.trim()
  if (!name || name.length > 80) {
    throw new GroupCreateError('invalid_name', 'Group name must be 1 to 80 characters')
  }
  const description = input.description?.trim() ?? ''
  if (description.length > 240) {
    throw new GroupCreateError('invalid_description', 'Group description must be 240 characters or less')
  }
  const avatar = input.avatar || null
  if (avatar && avatar.length > 400_000) {
    throw new GroupCreateError('invalid_avatar', 'Group avatar is too large')
  }
  // Creating a group is only allowed for a signed-in user: RLS checks auth.uid().
  const { data: sessionData, error: sessionError } = await client.auth.getSession()
  if (sessionError || !sessionData.session?.user) {
    throw new GroupCreateError('not_signed_in', 'Sign in again to create a group')
  }
  const { data, error } = await client
    .from('chat_groups')
    .insert({
      name,
      description: description || null,
      avatar,
      owner_id: selfId,
      playback_mode: 'everyone',
    })
    .select('*')
    .single()
  if (error) {
    if (isRlsError(error)) throw new GroupCreateError('permission', errorMessageOf(error))
    const code = errorCodeOf(error)
    if (code === '23514' || code === '23502' || code === '22001' || code === '22P02') {
      throw new GroupCreateError('invalid_name', errorMessageOf(error))
    }
    throw new GroupCreateError('unknown', errorMessageOf(error))
  }
  const group = data as GroupRow
  const rows = [
    { group_id: group.id, user_id: selfId, role: 'owner' },
    ...[...new Set(input.memberIds)]
      .filter((id) => id !== selfId)
      .map((id) => ({ group_id: group.id, user_id: id, role: 'member' })),
  ]
  const { error: memberError } = await client.from('chat_group_members').insert(rows)
  if (memberError) {
    // Roll back the empty group so no orphaned group is left behind.
    await client.from('chat_groups').delete().eq('id', group.id)
    if (isRlsError(memberError)) throw new GroupCreateError('permission', errorMessageOf(memberError))
    throw new GroupCreateError('members', errorMessageOf(memberError))
  }
  let created: ChatGroup | null = null
  try {
    created = await fetchGroupById(group.id)
  } catch (err) {
    throw new GroupCreateError('load_failed', errorMessageOf(err))
  }
  if (!created) throw new GroupCreateError('load_failed', 'Group could not be loaded')
  return created
}

export interface GroupPatch {
  name?: string
  description?: string | null
  avatar?: string | null
  playbackMode?: GroupPlaybackMode
}

export async function updateGroup(groupId: string, patch: GroupPatch): Promise<void> {
  const client = requireClient()
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name) throw new Error('Group name is required')
    row.name = name
  }
  if (patch.description !== undefined) row.description = patch.description?.trim() || null
  if (patch.avatar !== undefined) row.avatar = patch.avatar || null
  if (patch.playbackMode !== undefined) row.playback_mode = patch.playbackMode
  const { data, error } = await client.from('chat_groups').update(row).eq('id', groupId).select('id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('Group update was rejected')
}

export async function deleteGroup(groupId: string): Promise<void> {
  const client = requireClient()
  const { data, error } = await client.from('chat_groups').delete().eq('id', groupId).select('id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('Group delete was rejected')
}

export async function leaveGroup(groupId: string, userId: string): Promise<void> {
  const client = requireClient()
  const { data, error } = await client
    .from('chat_group_members')
    .delete()
    .eq('group_id', groupId)
    .eq('user_id', userId)
    .select('user_id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('Leaving the group was rejected')
}

export async function addGroupMember(groupId: string, userId: string): Promise<void> {
  const client = requireClient()
  const { error } = await client
    .from('chat_group_members')
    .upsert({ group_id: groupId, user_id: userId, role: 'member' }, { onConflict: 'group_id,user_id' })
  if (error) throw error
}

export async function removeGroupMember(groupId: string, userId: string): Promise<void> {
  const client = requireClient()
  const { data, error } = await client
    .from('chat_group_members')
    .delete()
    .eq('group_id', groupId)
    .eq('user_id', userId)
    .select('user_id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('Member removal was rejected')
}

export async function setGroupMemberRole(groupId: string, userId: string, role: 'admin' | 'member'): Promise<void> {
  const client = requireClient()
  const { data, error } = await client
    .from('chat_group_members')
    .update({ role })
    .eq('group_id', groupId)
    .eq('user_id', userId)
    .select('user_id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('Role update was rejected')
}

export async function setGroupMemberMuted(groupId: string, userId: string, muted: boolean): Promise<void> {
  const client = requireClient()
  const { data, error } = await client
    .from('chat_group_members')
    .update({ muted })
    .eq('group_id', groupId)
    .eq('user_id', userId)
    .select('user_id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('Mute update was rejected')
}

// ---------------------------------------------------------------------------
// Group messages
// ---------------------------------------------------------------------------

export function rowToGroupMessage(row: GroupMessageRow, selfId: string): ChatMessage {
  return rowToChatMessage(row as unknown as Parameters<typeof rowToChatMessage>[0], selfId)
}

export async function fetchGroupMessages(groupId: string, selfId: string, limit = 200): Promise<ChatMessage[]> {
  const client = requireClient()
  const { data, error } = await client
    .from('chat_group_messages')
    .select('*')
    .eq('group_id', groupId)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  const rows = ((data ?? []) as GroupMessageRow[]).slice().reverse()
  return rows.map((row) => rowToGroupMessage(row, selfId))
}

function toGroupInsertRow(groupId: string, selfId: string, message: ChatMessage): Record<string, unknown> {
  return {
    id: message.id,
    group_id: groupId,
    sender_id: selfId,
    kind: message.kind,
    body: message.text ?? null,
    track: message.track ?? null,
    image: message.image ?? null,
    voice: message.voice ?? null,
    reply_to: message.replyTo ?? null,
    pinned: Boolean(message.pinned),
    reactions: toDbReactions(message.reactions, selfId, selfId),
    created_at: new Date(message.createdAt).toISOString(),
  }
}

export async function sendGroupMessage(groupId: string, selfId: string, message: ChatMessage): Promise<ChatMessage> {
  const client = requireClient()
  const { data, error } = await client
    .from('chat_group_messages')
    .upsert(toGroupInsertRow(groupId, selfId, message), { onConflict: 'id' })
    .select('*')
    .single()
  if (error) throw error
  return rowToGroupMessage(data as GroupMessageRow, selfId)
}

export async function editGroupMessage(
  groupId: string,
  selfId: string,
  messageId: string,
  text: string,
): Promise<void> {
  const client = requireClient()
  const { data, error } = await client
    .from('chat_group_messages')
    .update({ body: text, edited_at: new Date().toISOString() })
    .eq('group_id', groupId)
    .eq('id', messageId)
    .eq('sender_id', selfId)
    .select('id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('Edit was rejected')
}

export async function updateGroupMessageRemote(
  groupId: string,
  selfId: string,
  messageId: string,
  patch: { pinned?: boolean; reactions?: ChatReaction[]; text?: string },
): Promise<void> {
  const client = requireClient()
  const row: Record<string, unknown> = {}
  if (patch.pinned !== undefined) row.pinned = patch.pinned
  if (patch.reactions !== undefined) row.reactions = toDbReactions(patch.reactions, selfId, selfId)
  if (patch.text !== undefined) {
    row.body = patch.text
    row.edited_at = new Date().toISOString()
  }
  const { data, error } = await client
    .from('chat_group_messages')
    .update(row)
    .eq('group_id', groupId)
    .eq('id', messageId)
    .select('id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('Message update was rejected')
}

/** Delete messages for the entire group. RLS allows own messages or (for admins) any message. */
export async function deleteGroupMessages(groupId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return
  const client = requireClient()
  const { data, error } = await client
    .from('chat_group_messages')
    .delete()
    .eq('group_id', groupId)
    .in('id', ids)
    .select('id')
  if (error) throw error
  const deleted = new Set(((data ?? []) as { id: string }[]).map((row) => row.id))
  const missing = ids.filter((id) => !deleted.has(id))
  if (missing.length > 0) throw new Error('Some messages could not be deleted')
}

/** Restore deleted own messages (Undo). Used only for messages sent by the current user. */
export async function restoreGroupMessages(groupId: string, selfId: string, messages: ChatMessage[]): Promise<void> {
  if (messages.length === 0) return
  const client = requireClient()
  const rows = messages
    .filter((message) => !message.senderId || message.senderId === selfId)
    .map((message) => toGroupInsertRow(groupId, selfId, message))
  if (rows.length === 0) return
  const { error } = await client.from('chat_group_messages').upsert(rows, { onConflict: 'id' })
  if (error) throw error
}
