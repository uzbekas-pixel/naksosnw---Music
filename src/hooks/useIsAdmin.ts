import { useAdminAccess } from '@/lib/adminAccess'

/**
 * True when the current visitor is allowed to use admin controls — a signed-in account verified as
 * an admin by Supabase, or a local development host when no cloud backend is configured. It
 * follows the same rules as the Admin Panel route.
 */
export function useIsAdmin(): boolean {
  return useAdminAccess().allowed
}
