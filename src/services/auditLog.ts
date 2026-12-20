import { supabase } from '@/lib/supabase'

/**
 * Account change history (`public.account_activity_log`). Every entry stores the affected user,
 * what changed, and JSON snapshots of the previous and new state, so the Admin Panel can show a
 * timeline and restore a deleted or overwritten item from `previous_data`.
 *
 * Logging is best-effort: a failure (for example before the migration has been applied) is logged
 * to the console and never breaks the user's action. Callers that refresh the admin timeline right
 * after a change should `await logActivity(...)` so the new row exists before the reload.
 */

export type ActivitySnapshot = Record<string, unknown>

export interface ActivityRow {
  id: string
  user_id: string
  actor_id: string | null
  actor_role: string | null
  action: string
  entity_type: string
  entity_id: string
  previous_data: ActivitySnapshot | null
  new_data: ActivitySnapshot | null
  created_at: string
}

export interface LogActivityInput {
  /** The account whose data changed. */
  userId: string
  action: string
  entityType: 'track' | 'playlist' | 'profile' | string
  entityId: string
  previousData?: unknown
  newData?: unknown
  /** The signed-in account that made the change; defaults to the current Supabase session user. */
  actorId?: string | null
  /** 'admin' for Admin Panel actions; defaults to 'user'. */
  actorRole?: 'user' | 'admin'
}

function toSnapshot(value: unknown): ActivitySnapshot | null {
  if (value === undefined || value === null) return null
  if (typeof value === 'object' && !Array.isArray(value)) return value as ActivitySnapshot
  return { value }
}

/** Record one change. Resolves after the insert finishes (success or failure). */
export async function logActivity(input: LogActivityInput): Promise<void> {
  if (!supabase) return
  try {
    let actorId = input.actorId ?? null
    if (!actorId) {
      const { data } = await supabase.auth.getSession()
      actorId = data.session?.user?.id ?? null
    }
    const { error } = await supabase.from('account_activity_log').insert({
      user_id: input.userId,
      actor_id: actorId,
      actor_role: input.actorRole ?? 'user',
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId,
      previous_data: toSnapshot(input.previousData),
      new_data: toSnapshot(input.newData),
    })
    if (error) {
      console.warn(
        '[audit] could not record change',
        error.code ?? '',
        error.message,
        error.details ?? '',
      )
    }
  } catch (err) {
    console.warn('[audit] could not record change', err)
  }
}
