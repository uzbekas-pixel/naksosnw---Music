import { isDataSaverActive, isSlowConnection } from '@/services/dataSaver'

/**
 * Artist portrait URL helpers for the favorite-artists picker and the shared artist avatar.
 *
 * Free catalogs often hand out small thumbnails (100–200 px) or several size variants of the same
 * photo. These helpers upgrade a known URL pattern to a crisp size, can downgrade it to a moderate
 * size for Data Saver, and build an ordered, de-duplicated fallback chain so a broken image moves
 * on to the next candidate instead of showing a broken frame.
 */

function hostAndPath(raw: string): { host: string; path: string; url: URL } | null {
  try {
    const url = new URL(raw.trim())
    if (!/^https?:$/i.test(url.protocol)) return null
    return { host: url.hostname.toLowerCase(), path: url.pathname, url }
  } catch {
    return null
  }
}

function withPath(url: URL, path: string): string {
  const copy = new URL(url.toString())
  copy.pathname = path
  return copy.toString()
}

/** Deezer CDN path looks like `/images/artist/<hash>/1000x1000-000000-80-0-0.jpg`. */
function deezerSize(path: string): { size: number; match: RegExpMatchArray } | null {
  const match = /\/(\d{1,4})x(\d{1,4})(?=[-_/.]|$)/i.exec(path)
  if (!match) return null
  const size = Math.min(Number(match[1]), Number(match[2]))
  if (!Number.isFinite(size) || size <= 0) return null
  return { size, match }
}

/** iTunes artwork URLs look like `/.../100x100bb.jpg` (or `source/600x600bb.jpg`). */
function itunesSize(path: string): { size: number; match: RegExpMatchArray } | null {
  const match = /\/(\d{1,4})x(\d{1,4})(bb|sr|wl)?\.(jpe?g|png|webp)$/i.exec(path)
  if (!match) return null
  const size = Math.min(Number(match[1]), Number(match[2]))
  if (!Number.isFinite(size) || size <= 0) return null
  return { size, match }
}

/** Resize a recognised CDN portrait URL to `target` pixels on the short side. */
function resizePortrait(raw: string, target: number, mode: 'up' | 'down'): string | null {
  const info = hostAndPath(raw)
  if (!info) return null

  // Deezer: same photo at every square size.
  if (info.host.includes('dzcdn.net') || info.host.includes('deezer.com')) {
    const found = deezerSize(info.path)
    if (!found) return null
    if (mode === 'up' && found.size >= target) return null
    if (mode === 'down' && found.size <= target) return null
    const path = info.path.replace(found.match[0], found.match[0].replace(`${found.match[1]}x${found.match[2]}`, `${target}x${target}`))
    return path === info.path ? null : withPath(info.url, path)
  }

  // iTunes / Apple Music: `100x100bb.jpg` → `600x600bb.jpg`.
  if (info.host.includes('mzstatic.com') || info.host.includes('apple.com')) {
    const found = itunesSize(info.path)
    if (!found) return null
    if (mode === 'up' && found.size >= target) return null
    if (mode === 'down' && found.size <= target) return null
    const suffix = found.match[3] ?? 'bb'
    const ext = found.match[4]
    const next = `${target}x${target}${suffix}.${ext}`
    const path = info.path.replace(found.match[0], `/${next}`)
    return path === info.path ? null : withPath(info.url, path)
  }

  // SoundCloud: `-large.jpg` (100 px) → `-t500x500.jpg`; moderate → `-t300x300.jpg`.
  if (info.host.includes('sndcdn.com')) {
    if (mode === 'up') {
      const path = info.path.replace(/-(?:large|t\d+x\d+|small|tiny|mini)\.(jpe?g|png|webp)$/i, '-t500x500.$1')
      return path === info.path ? null : withPath(info.url, path)
    }
    const path = info.path.replace(/-t\d+x\d+\.(jpe?g|png|webp)$/i, '-t300x300.$1')
    return path === info.path ? null : withPath(info.url, path)
  }

  return null
}

/** Best-effort upgrade to a crisp portrait (no-op for unknown CDN shapes). */
export function upgradePortraitUrl(raw: string): string {
  const info = hostAndPath(raw)
  if (!info) return raw
  const target = info.host.includes('mzstatic.com') || info.host.includes('apple.com') ? 600 : 1000
  return resizePortrait(raw, target, 'up') ?? raw
}

/** Best-effort moderate size for Data Saver mode (no-op when the image is already small). */
export function moderatePortraitUrl(raw: string): string | null {
  return resizePortrait(raw, 500, 'down')
}

/**
 * Build the ordered portrait fallback chain for one artist card.
 *
 * Order: the caller's sources in priority order (manual override → verified automatic sizes →
 * search-result photo). Each source becomes a crisp URL, with the original kept behind it when
 * the URL shape changed, so a CDN miss still falls back cleanly.
 *
 * In Data Saver mode a moderate 300–500 px version goes first, followed by the original, so the
 * card stays crisp without pulling a heavy uncached image on a slow link.
 */
export function buildArtistPortraitCandidates(sources: readonly (string | null | undefined)[]): string[] {
  const saveData = isDataSaverActive() || isSlowConnection()
  const out: string[] = []
  const add = (value: string | null | undefined) => {
    const url = value?.trim()
    if (!url || !/^https?:\/\//i.test(url) || out.includes(url)) return
    out.push(url)
  }
  for (const source of sources) {
    const raw = source?.trim()
    if (!raw) continue
    const info = hostAndPath(raw)
    if (!info) continue
    // Album / single poster art is never an artist portrait.
    if (/\/(?:cover|album|single|playlist|mix)\//i.test(info.path)) continue
    const high = upgradePortraitUrl(raw)
    if (saveData) {
      const moderate = moderatePortraitUrl(high)
      add(moderate)
      add(raw)
      add(high)
    } else {
      add(high)
      add(raw)
    }
  }
  return out
}
