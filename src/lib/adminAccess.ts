import { useEffect } from 'react'
import { create } from 'zustand'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/store/auth'

/**
 * Who may open the Admin Panel (`/admin`) and who may publish global edits.
 *
 * Access is strictly role-gated: the signed-in account's public `profiles` row must have
 * `role = 'admin'` (the role is read from Supabase on sign-in), and the server must confirm it
 * through `is_app_admin()`. The same server function backs every Row Level Security policy, so
 * regular users cannot read or change admin data even if the UI gate were bypassed.
 */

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

/** Whether the signed-in account is a verified admin right now (for non-React callers). */
export function canPublishGlobally(): boolean {
  const { userId, status, isAdmin } = useVerify.getState()
  const auth = useAuth.getState()
  return (
    !!userId &&
    userId === auth.userId &&
    auth.roleReady &&
    auth.role === 'admin' &&
    status === 'done' &&
    isAdmin
  )
}

export interface AdminAccess {
  /** The Admin Panel and admin-only controls may be shown. */
  allowed: boolean
  /** The role / server check that decides `allowed` is still in flight. */
  checking: boolean
  /** Edits are written to the shared database and seen by every user. */
  canPublish: boolean
}

export function useAdminAccess(): AdminAccess {
  const userId = useAuth((s) => s.userId)
  const role = useAuth((s) => s.role)
  const roleReady = useAuth((s) => s.roleReady)
  const cloud = !!supabase
  const shouldVerify = cloud && !!userId
  const verifiedFor = useVerify((s) => s.userId)
  const status = useVerify((s) => s.status)
  const isAdmin = useVerify((s) => s.isAdmin)

  useEffect(() => {
    if (shouldVerify && userId) void verify(userId)
  }, [shouldVerify, userId])

  const answered = shouldVerify && verifiedFor === userId && status === 'done'
  const verified = answered && isAdmin
  const roleAdmin = roleReady && role === 'admin'
  return {
    allowed: verified && roleAdmin,
    checking: shouldVerify && (!answered || !roleReady),
    canPublish: verified && roleAdmin,
  }
}
