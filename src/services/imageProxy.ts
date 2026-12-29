/**
 * Browser helper for the same-origin image relay (`/api/image`).
 *
 * Remote artwork URLs go through the relay, so an unreachable, timed-out or 503 image host never
 * shows up as a failed cross-origin `<img>` request in the console. The relay answers a missing
 * image with a 1×1 transparent GIF and HTTP 200; `isProxyFailure` lets an `<img>` detect that
 * (natural width <= 1) and fall back to its next candidate or built-in cover. YouTube's own still
 * CDN and local / `data:` / `blob:` URLs stay direct, so the sharp-still fallback chain keeps its
 * instant error feedback.
 */

const REMOTE = /^https?:\/\//i
const DIRECT_HOSTS = new Set(['i.ytimg.com', 'img.youtube.com'])

/** Same-origin URL for a remote image; local / inline / YouTube-CDN sources stay unchanged. */
export function imageSrc(url: string | undefined): string | undefined {
  if (!url) return undefined
  if (!REMOTE.test(url)) return url
  try {
    const parsed = new URL(url)
    if (parsed.protocol === 'https:' && DIRECT_HOSTS.has(parsed.hostname.toLowerCase())) return url
  } catch {
    return url
  }
  return `/api/image?url=${encodeURIComponent(url)}`
}

/** True when an `<img>` loaded the relay's transparent placeholder instead of a real picture. */
export function isProxyFailure(img: HTMLImageElement, original: string | undefined): boolean {
  return Boolean(original && REMOTE.test(original) && img.naturalWidth <= 1)
}
