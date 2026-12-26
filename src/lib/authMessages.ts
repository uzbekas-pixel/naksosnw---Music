import type { Translator } from '@/lib/i18n'

/**
 * Turn auth errors and notices into localized text. Supabase returns English strings (and the
 * store uses a few short codes for profile validation), so known cases map to i18n keys and any
 * unknown error falls back to a localized generic message instead of leaking English.
 */
export function authErrorMessage(t: Translator, raw: string | null): string | null {
  if (!raw) return null
  const code = raw.trim()
  if (code === 'usernameInvalid') return t('auth.usernameInvalid')
  if (code === 'usernameTaken') return t('auth.usernameTaken')
  const text = code.toLowerCase()
  if (/invalid login credentials|invalid_credentials/.test(text)) return t('auth.errorInvalidCredentials')
  if (/email not confirmed|email_not_confirmed/.test(text)) return t('auth.errorEmailNotConfirmed')
  if (/already registered|already exists|user_already_exists/.test(text)) return t('auth.errorUserExists')
  if (/password should be at least|password.*(?:too short|weak)|weak_password/.test(text)) {
    return t('auth.errorWeakPassword')
  }
  if (/rate limit|too many requests|over_.*rate/.test(text)) return t('auth.errorRateLimit')
  if (/failed to fetch|network|load failed|timeout|offline/.test(text)) return t('auth.errorNetwork')
  return t('auth.errorGeneric')
}

/** Localize a transient auth notice; unknown notices are hidden instead of shown in English. */
export function authNoticeMessage(t: Translator, raw: string | null): string | null {
  if (!raw) return null
  if (raw === 'confirmEmail') return t('auth.confirmEmail')
  return null
}
