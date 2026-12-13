import { isAdminAuthorized } from '@/lib/adminAccess'
import { useAuth } from '@/store/auth'

/**
 * True when the current visitor is allowed to use the Admin Panel — a local development host, or an
 * opted-in deployment whose signed-in account matches the configured admin allowlist. Regular users
 * (and every public deployment without the env opt-in) always get `false`.
 */
export function useIsAdmin(): boolean {
  const email = useAuth((s) => s.email)
  return isAdminAuthorized(email)
}
