import { useAuth } from '@/store/auth'
import { useSettings } from '@/store/settings'

const TIMEOUT_MS = 8000
/** Same-origin endpoint; the Vite middleware / Vercel function forwards it to Telegram. */
const ENDPOINT = '/api/feedback'

export interface FeedbackInput {
  message: string
}

/**
 * Post one report to our own `/api/feedback` endpoint, which forwards it to Telegram using
 * server-only credentials — the bot token and chat id never reach the browser. Resolves `true` on
 * success, `false` on any error or timeout.
 */
export async function sendFeedback(input: FeedbackInput): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)

  try {
    // The name the user set in Settings/Profile. The auth store resolves it from the account
    // metadata, its localStorage mirror and Google's `full_name`, so we read it straight from there.
    const userName = useAuth.getState().name?.trim() || 'Nomaʼlum foydalanuvchi'

    // Usage time: how long the user has been around, measured from the first visit we ever recorded.
    let firstVisit = localStorage.getItem('naksosnw_first_visit')
    if (!firstVisit) {
      firstVisit = new Date().toISOString()
      localStorage.setItem('naksosnw_first_visit', firstVisit)
    }
    const daysUsed = Math.floor((Date.now() - new Date(firstVisit).getTime()) / (1000 * 60 * 60 * 24))
    const usage = daysUsed <= 0 ? 'Bugun qo‘shilgan' : `${daysUsed} kundan beri`

    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: input.message,
        userName,
        usage,
        lang: useSettings.getState().language,
        page: window.location.pathname,
      }),
      signal: controller.signal,
    })

    return res.ok
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}
