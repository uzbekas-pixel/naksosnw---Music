/**
 * Access rules for the local-only Admin Panel.
 *
 * The panel is deliberately invisible to regular users and is only reachable when BOTH:
 *   • the app is served from a local development host (localhost / 127.0.0.1 / ::1), or the
 *     deployment explicitly opts in with `VITE_ENABLE_ADMIN=true`; and
 *   • nothing contradicts the account check — on a public host a verified admin email allowlist
 *     (`VITE_ADMIN_EMAILS`) is mandatory, so the env flag alone can never open the panel for the
 *     public.
 *
 * These are build-time constants (Vite inlines `import.meta.env`), so a production bundle built
 * without the flag contains no way to enable the panel at all.
 */

/** `VITE_ENABLE_ADMIN === 'true'` — the explicit, deploy-time opt-in. */
const ADMIN_FLAG = String(import.meta.env.VITE_ENABLE_ADMIN ?? '').trim().toLowerCase() === 'true'

/** `VITE_ADMIN_EMAILS` — a comma-separated allowlist of the admin account(s). */
const ADMIN_EMAILS: string[] = String(import.meta.env.VITE_ADMIN_EMAILS ?? '')
  .split(',')
  .map((entry) => entry.trim().toLowerCase())
  .filter(Boolean)

/** Whether the current page is served from a local development host. */
export function isLocalHost(): boolean {
  if (typeof window === 'undefined') return false
  const host = window.location.hostname
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || host.endsWith('.localhost')
}

/** Whether the Admin Panel may exist at all on this host (explicit env opt-in or a local host). */
export function isAdminSurfaceEnabled(): boolean {
  return ADMIN_FLAG || isLocalHost()
}

/**
 * Whether the given signed-in account may use the Admin Panel. Off localhost a configured email
 * allowlist is required — the flag on its own never grants access on a public deployment.
 */
export function isAdminAuthorized(email: string | null | undefined): boolean {
  if (!isAdminSurfaceEnabled()) return false
  const account = email?.trim().toLowerCase() ?? ''
  if (!isLocalHost()) return ADMIN_EMAILS.length > 0 && ADMIN_EMAILS.includes(account)
  // On localhost the allowlist is optional; when it is set, a signed-in account must still match.
  if (ADMIN_EMAILS.length > 0 && account) return ADMIN_EMAILS.includes(account)
  return true
}
