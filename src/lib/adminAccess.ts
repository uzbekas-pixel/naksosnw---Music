import { useEffect } from 'react'
import { create } from 'zustand'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/store/auth'

/**
 * Who may open the Admin Panel (`/admin`) and who may publish global edits.
 *
 * - On `localhost` / `127.0.0.1` the panel always opens (local development). Edits stay on this
 *   device unless the signed-in account is a verified admin.
 * - On any other host it opens only when `VITE_ENABLE_ADMIN=true` AND the signed-in account is a
 *   verified admin. Everyone else is redirected home and never downloads the panel's code.
 *
 * "Verified" means the server answered `is_app_admin()` with true (see `supabase/schema.sql`). The
 * same function backs the Row Level Security policies, so the database rejects global writes from
 * anyone else even if this client-side gate were bypassed.
 */

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

export function isLocalHost(): boolean {
  return typeof window !== 'undefined' && LOCAL_HOSTS.has(window.location.hostname)
}

export const ADMIN_ENABLED: boolean =
  String(import.meta.env.VITE_ENABLE_ADMIN ?? '').trim().toLowerCase() === 'true'

interface VerifyState {
  /** The account the current answer belongs to. */
  userId: string | null
  status: 'idle' | 'checking' | 'done'
  isAdmin: boolean
}

const useVerify = create<VerifyState>(() => ({ userId: null, status: 'idle', isAdmin: false }))

async function verify(userId: string): Promise<void> {
  const current = useVerify.getState()
  if (!supabase || (current.userId === userId && current.status !== 'idle')) return
  useVerify.setState({ userId, status: 'checking', isAdmin: false })
  let isAdmin = false
  try {
    const { data, error } = await supabase.rpc('is_app_admin')
    isAdmin = !error && data === true
  } catch {
    isAdmin = false
  }
  if (useVerify.getState().userId === userId) useVerify.setState({ status: 'done', isAdmin })
}

/** Whether the signed-in account is a server-verified admin right now (for non-React callers). */
export function canPublishGlobally(): boolean {
  const { userId, status, isAdmin } = useVerify.getState()
  return !!userId && userId === useAuth.getState().userId && status === 'done' && isAdmin
}

export interface AdminAccess {
  /** The Admin Panel and admin-only controls may be shown. */
  allowed: boolean
  /** The server check that decides `allowed` is still in flight. */
  checking: boolean
  /** Edits are written to the shared database and seen by every user. */
  canPublish: boolean
}

export function useAdminAccess(): AdminAccess {
  const userId = useAuth((s) => s.userId)
  const local = isLocalHost()
  // Only ask the server when its answer can change anything.
  const shouldVerify = !!supabase && !!userId && (local || ADMIN_ENABLED)
  const verifiedFor = useVerify((s) => s.userId)
  const status = useVerify((s) => s.status)
  const isAdmin = useVerify((s) => s.isAdmin)

  useEffect(() => {
    if (shouldVerify && userId) void verify(userId)
  }, [shouldVerify, userId])

  const answered = shouldVerify && verifiedFor === userId && status === 'done'
  const verified = answered && isAdmin
  return {
    allowed: local || (ADMIN_ENABLED && verified),
    checking: !local && shouldVerify && !answered,
    canPublish: verified,
  }
}
