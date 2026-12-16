import { useEffect } from 'react'
import { create } from 'zustand'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/store/auth'

/**
 * Who may open the Admin Panel (`/admin`) and who may publish global edits.
 *
 * - When Supabase is configured, `/admin` opens only for a signed-in account that the server
 *   confirms in `public.app_admins` through `is_app_admin()`. This works on every host, including
 *   `vercel.app`, and does not depend on a build-time flag.
 * - Only when Supabase is not configured, a local development host may open the panel for
 *   device-local edits.
 *
 * "Verified" means the server answered `is_app_admin()` with true (see `supabase/schema.sql`). The
 * same function backs the Row Level Security policies, so the database rejects global writes from
 * anyone else even if this client-side gate were bypassed.
 */

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

export function isLocalHost(): boolean {
  return typeof window !== 'undefined' && LOCAL_HOSTS.has(window.location.hostname)
}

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
  const cloud = !!supabase
  const local = isLocalHost()
  // With cloud enabled, every host uses the same signed-in admin check. Without cloud, only a
  // local development host may open the panel for device-local edits.
  const shouldVerify = cloud && !!userId
  const verifiedFor = useVerify((s) => s.userId)
  const status = useVerify((s) => s.status)
  const isAdmin = useVerify((s) => s.isAdmin)

  useEffect(() => {
    if (shouldVerify && userId) void verify(userId)
  }, [shouldVerify, userId])

  const answered = shouldVerify && verifiedFor === userId && status === 'done'
  const verified = answered && isAdmin
  return {
    allowed: verified || (!cloud && local),
    checking: shouldVerify && !answered,
    canPublish: verified,
  }
}
