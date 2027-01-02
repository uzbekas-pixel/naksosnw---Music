import { supabase } from '@/lib/supabase'
import { fetchProfilesByIds, profileFromRow, type UserProfile } from '@/services/profiles'

/** Friendships live in `public.friendships` (see 20270102000000_chat_groups_friends.sql). */
export interface FriendshipEntry {
  id: string
  requesterId: string
  addresseeId: string
  status: 'pending' | 'accepted'
  createdAt: number
  /** The other person in the friendship (never the signed-in user). */
  userId: string
  profile: UserProfile | null
}

export interface FriendsSnapshot {
  friends: FriendshipEntry[]
  incoming: FriendshipEntry[]
  outgoing: FriendshipEntry[]
}

interface FriendshipRow {
  id: string
  requester_id: string
  addressee_id: string
  status: string
  created_at: string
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

function asStatus(value: unknown): 'pending' | 'accepted' {
  return value === 'accepted' ? 'accepted' : 'pending'
}

/** Load friends + both pending request lists for the signed-in user. */
export async function fetchFriendsSnapshot(selfId: string): Promise<FriendsSnapshot> {
  const client = requireClient()
  const { data, error } = await client
    .from('friendships')
    .select('*')
    .or(`requester_id.eq.${selfId},addressee_id.eq.${selfId}`)
    .order('created_at', { ascending: false })
  if (error) throw error
  const rows = (data ?? []) as FriendshipRow[]
  const otherIds = rows.map((row) => (row.requester_id === selfId ? row.addressee_id : row.requester_id))
  let profiles: UserProfile[] = []
  try {
    profiles = await fetchProfilesByIds(otherIds)
  } catch {
    // Profile directory can be unavailable (older schema); keep requests usable without profile cards.
  }
  const byId = new Map(profiles.map((profile) => [profile.id, profile]))
  const entries: FriendshipEntry[] = rows.map((row) => {
    const otherId = row.requester_id === selfId ? row.addressee_id : row.requester_id
    return {
      id: row.id,
      requesterId: row.requester_id,
      addresseeId: row.addressee_id,
      status: asStatus(row.status),
      createdAt: parseTime(row.created_at),
      userId: otherId,
      profile: byId.get(otherId) ?? null,
    }
  })
  return {
    friends: entries.filter((entry) => entry.status === 'accepted'),
    incoming: entries.filter((entry) => entry.status === 'pending' && entry.addresseeId === selfId),
    outgoing: entries.filter((entry) => entry.status === 'pending' && entry.requesterId === selfId),
  }
}

/** Search public profiles by username or exact user ID. Excludes the viewer. */
export async function searchFriendCandidates(query: string, selfId: string): Promise<UserProfile[]> {
  const client = requireClient()
  const q = query.trim().replace(/^@+/, '')
  if (!q) return []
  const escaped = q.replace(/[\\%_]/g, '\\$&')
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(q)
  const { data, error } = await client
    .from('profiles')
    .select('*')
    .ilike('username', `%${escaped}%`)
    .neq('id', selfId)
    .limit(20)
  const found: UserProfile[] = error ? [] : ((data ?? []) as unknown[]).map(profileFromRow).filter((p) => p.id !== selfId)
  if (found.length === 0 && isUuid) {
    const byId = await client.from('profiles').select('*').eq('id', q).maybeSingle()
    if (!byId.error && byId.data) {
      const profile = profileFromRow(byId.data)
      if (profile.id !== selfId) return [profile]
    }
  }
  return found
}

export async function sendFriendRequest(selfId: string, addresseeId: string): Promise<void> {
  const client = requireClient()
  const { error } = await client.from('friendships').insert({
    requester_id: selfId,
    addressee_id: addresseeId,
    status: 'pending',
  })
  if (error) {
    if (error.code === '23505' || error.code === '23P01') throw new Error('already_requested')
    throw error
  }
}

export async function acceptFriendRequest(selfId: string, friendshipId: string): Promise<void> {
  const client = requireClient()
  const { data, error } = await client
    .from('friendships')
    .update({ status: 'accepted', responded_at: new Date().toISOString() })
    .eq('id', friendshipId)
    .eq('addressee_id', selfId)
    .select('id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('Request is no longer available')
}

/** Decline an incoming request or cancel an outgoing one: removes the pending row. */
export async function removeFriendship(selfId: string, friendshipId: string): Promise<void> {
  const client = requireClient()
  const { data, error } = await client
    .from('friendships')
    .delete()
    .eq('id', friendshipId)
    .or(`requester_id.eq.${selfId},addressee_id.eq.${selfId}`)
    .select('id')
  if (error) throw error
  if (!data || data.length === 0) throw new Error('Friendship is no longer available')
}
