import { useAdminAccess } from '@/lib/adminAccess'

/**
 * True when the current visitor is allowed to use admin controls — a local development host, or an
 * opted-in deployment whose signed-in account is a server-verified admin. It follows the same
 * host/account rules as the Admin Panel route.
 */
export function useIsAdmin(): boolean {
  return useAdminAccess().allowed
}
