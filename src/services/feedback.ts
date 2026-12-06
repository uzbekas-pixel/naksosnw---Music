import { useAuth } from '@/store/auth'

const BOT_TOKEN = '8632282740:AAHz6d8eN94x6FGz_4KX-MX_uNM2zgt7uoE'
const CHAT_ID = '7166525224'
const TIMEOUT_MS = 8000

export interface FeedbackInput {
  message: string
}

/** Send one report directly to Telegram with user info; `true` on success, `false` on error/timeout. */
export async function sendFeedback(input: FeedbackInput): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  
  try {
    // The name the user set in Settings/Profile. The auth store resolves it from the account
    // metadata, its localStorage mirror and Google's `full_name`, so we read it straight from there.
    const userName = useAuth.getState().name?.trim() || 'Nomaʼlum foydalanuvchi'
    
    // Foydalanish davomiyligini hisoblash (masalan, birinchi kirgan vaqti saqlangan bo'lsa)
    let firstVisit = localStorage.getItem('naksosnw_first_visit')
    if (!firstVisit) {
      firstVisit = new Date().toISOString()
      localStorage.setItem('naksosnw_first_visit', firstVisit)
    }
    const daysUsed = Math.floor((Date.now() - new Date(firstVisit).getTime()) / (1000 * 60 * 60 * 24))
    const usageTime = daysUsed === 0 ? 'Bugun qo‘shilgan' : `${daysUsed} kundan beri`

    const text = `📬 **Yangi shikoyat / taklif:**\n\n` +
                 `👤 Kimdan: ${userName}\n` +
                 `⏱ Tajribasi: ${usageTime}\n\n` +
                 `📝 Xabar:\n${input.message}`

    const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: CHAT_ID,
        text: text,
        parse_mode: 'Markdown',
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