import { supabase } from '@/lib/supabase'
import type { FeedbackMessage, FeedbackThread } from '@/services/feedback'

/**
 * Admin Panel feedback inbox API client. Calls the same same-origin `/api/feedback` endpoint with
 * an admin action; the server verifies the Supabase access token belongs to an admin profile
 * (`profiles.role = 'admin'`) before reading or writing any thread. Tokens travel in the JSON body
 * to avoid HTTP 431 from large JWTs.
 */

const ENDPOINT = '/api/feedback'
const TIMEOUT_MS = 15000

export type FeedbackThreadStatus = 'open' | 'closed'

export interface AdminFeedbackThread extends FeedbackThread {
  status: FeedbackThreadStatus
  messages: FeedbackMessage[]
}

async function accessToken(): Promise<string | null> {
  if (!supabase) return null
  try {
    const { data } = await supabase.auth.getSession()
    return data.session?.access_token ?? null
  } catch {
    return null
  }
}

async function call<T>(payload: Record<string, unknown>, timeoutMs = TIMEOUT_MS): Promise<T> {
  const token = await accessToken()
  if (!token) throw new Error('Admin sign-in is required')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...payload, accessToken: token }),
      signal: controller.signal,
    })
    const data = (await res.json().catch(() => null)) as (T & { error?: string; code?: string }) | null
    if (!res.ok || !data) {
      const error = new Error(data?.error || `Request failed (${res.status})`) as Error & { code?: string }
      if (data?.code) error.code = data.code
      throw error
    }
    return data
  } finally {
    clearTimeout(timer)
  }
}

export async function loadFeedbackInbox(): Promise<AdminFeedbackThread[]> {
  const data = await call<{ ok?: boolean; threads?: AdminFeedbackThread[] }>({ action: 'adminList' })
  return Array.isArray(data.threads) ? data.threads : []
}

export async function replyToFeedbackThread(
  threadId: string,
  message: string,
): Promise<{ message: FeedbackMessage | null; telegramDelivered: boolean }> {
  const data = await call<{ ok?: boolean; message?: FeedbackMessage | null; telegramDelivered?: boolean }>({
    action: 'adminReply',
    threadId,
    message,
  })
  return { message: data.message ?? null, telegramDelivered: Boolean(data.telegramDelivered) }
}

export async function setFeedbackThreadStatus(
  threadId: string,
  status: FeedbackThreadStatus,
): Promise<FeedbackThreadStatus> {
  const data = await call<{ ok?: boolean; status?: FeedbackThreadStatus }>({
    action: 'adminStatus',
    threadId,
    status,
  })
  return data.status === 'closed' ? 'closed' : 'open'
}
