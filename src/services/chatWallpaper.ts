import type { CSSProperties } from 'react'
import type { TKey } from '@/lib/i18n'

export type ChatWallpaperPreset = 'default' | 'aurora' | 'dusk' | 'sunrise' | 'ocean' | 'mono'
export type ChatWallpaperId = ChatWallpaperPreset | 'custom'

export interface ChatWallpaper {
  id: ChatWallpaperId
  /** Data URL for a user-picked image. Only present when `id === 'custom'`. */
  customUrl?: string
}

export const DEFAULT_CHAT_WALLPAPER: ChatWallpaper = { id: 'default' }

export const CHAT_WALLPAPERS: readonly { id: ChatWallpaperPreset; labelKey: TKey }[] = [
  { id: 'default', labelKey: 'chat.wallpaperDefault' },
  { id: 'aurora', labelKey: 'chat.wallpaperAurora' },
  { id: 'dusk', labelKey: 'chat.wallpaperDusk' },
  { id: 'sunrise', labelKey: 'chat.wallpaperSunrise' },
  { id: 'ocean', labelKey: 'chat.wallpaperOcean' },
  { id: 'mono', labelKey: 'chat.wallpaperMono' },
]

export const MAX_WALLPAPER_UPLOAD_BYTES = 8 * 1024 * 1024
/** Keeps a single custom wallpaper small enough for the usual 5 MB localStorage quota. */
export const MAX_CUSTOM_WALLPAPER_DATA_URL_LENGTH = 2_200_000

const STORAGE_KEY = 'monolith:chat-wallpaper:v1'

function isPreset(value: unknown): value is ChatWallpaperPreset {
  return typeof value === 'string' && CHAT_WALLPAPERS.some((item) => item.id === value)
}

export function isCustomWallpaperUrl(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.startsWith('data:image/') &&
    value.length > 22 &&
    value.length <= MAX_CUSTOM_WALLPAPER_DATA_URL_LENGTH
  )
}

function parseStored(value: unknown): ChatWallpaper | null {
  if (isPreset(value)) return { id: value }
  if (typeof value === 'object' && value !== null) {
    const custom = (value as { custom?: unknown; customUrl?: unknown }).custom ??
      (value as { customUrl?: unknown }).customUrl
    if (isCustomWallpaperUrl(custom)) return { id: 'custom', customUrl: custom }
  }
  return null
}

function readMap(): Record<string, ChatWallpaper> {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (typeof parsed !== 'object' || parsed === null) return {}
    const out: Record<string, ChatWallpaper> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof key !== 'string' || key.length === 0) continue
      const wallpaper = parseStored(value)
      if (wallpaper) out[key] = wallpaper
    }
    return out
  } catch {
    // Storage blocked or corrupt data: fall back to the default wallpaper.
    return {}
  }
}

export function readChatWallpaper(partnerId: string | null | undefined): ChatWallpaper {
  if (!partnerId) return DEFAULT_CHAT_WALLPAPER
  return readMap()[partnerId] ?? DEFAULT_CHAT_WALLPAPER
}

/** Persist a wallpaper safely. Returns false when storage is blocked or over quota. */
export function writeChatWallpaper(partnerId: string, wallpaper: ChatWallpaper): boolean {
  if (!partnerId || typeof window === 'undefined') return false
  try {
    const map = readMap()
    const customUrl = wallpaper.id === 'custom' ? wallpaper.customUrl : undefined
    if (wallpaper.id === 'default' || (wallpaper.id === 'custom' && !isCustomWallpaperUrl(customUrl))) {
      delete map[partnerId]
    } else if (wallpaper.id === 'custom' && customUrl) {
      map[partnerId] = { id: 'custom', customUrl }
    } else {
      map[partnerId] = { id: wallpaper.id }
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
    return true
  } catch {
    // Quota exceeded or storage disabled: the in-memory wallpaper still applies this session.
    return false
  }
}

/** CSS class for a wallpaper preset or a validated custom image. */
export function chatWallpaperClass(wallpaper: ChatWallpaper): string {
  if (wallpaper.id === 'default') return ''
  if (wallpaper.id === 'custom') return isCustomWallpaperUrl(wallpaper.customUrl) ? 'chat-wall-custom' : ''
  return `chat-wall-${wallpaper.id}`
}

/** Inline custom-property style consumed by `.chat-wall-custom`. */
export function chatWallpaperStyle(wallpaper: ChatWallpaper): CSSProperties | undefined {
  if (wallpaper.id !== 'custom' || !isCustomWallpaperUrl(wallpaper.customUrl)) return undefined
  // Base64 data URLs contain no quotes or parentheses, so a quoted CSS url() is safe.
  return { '--chat-wall-image': `url("${wallpaper.customUrl}")` } as CSSProperties
}
