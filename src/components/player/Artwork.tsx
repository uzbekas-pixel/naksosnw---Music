import { useMemo, useState } from 'react'
import { CoverArt } from '@/components/ui/CoverArt'
import { resolveArtwork } from '@/services/defaultCovers'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'
import { findFallbackArtwork, usableArtwork } from '@/services/trackArtwork'
import { useHistory } from '@/store/history'
import { useLibrary } from '@/store/library'
import { useOnlineTracks } from '@/store/onlineTracks'
import { useSearchHistory } from '@/store/searchHistory'
import { useSettings } from '@/store/settings'
import type { Track } from '@/data/types'

/** A standard YouTube video still URL (with any of its resolution names). */
const YT_STILL = /^https:\/\/i\.ytimg\.com\/vi\/([\w-]{11})\/(?:maxresdefault|hq720|sddefault|hqdefault|mqdefault|default)\.(?:jpe?g|webp)$/i

/**
 * Ordered image URLs to try for one source. Standard YouTube stills are upgraded to the sharpest
 * 16:9 frame first (1280×720 maxres, then 720p, then the 320×180 16:9 still) so a Hub or media card
 * never settles for the blurry 4:3 `hqdefault` with black bars when a clean frame exists. The
 * caller steps through them on error; anything else keeps its single URL.
 */
function imageCandidates(src: string | undefined): string[] {
  if (!src) return []
  const match = YT_STILL.exec(src)
  if (!match) return [src]
  const id = match[1]
  return [
    `https://i.ytimg.com/vi/${id}/maxresdefault.jpg`,
    `https://i.ytimg.com/vi/${id}/hq720.jpg`,
    `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
  ]
}

/**
 * Track cover art. A built-in generated cover is re-rendered in the live accent, while an embedded
 * cover, user-uploaded cover or metadata catalogue album cover loads as an image. A missing,
 * blocked or broken remote image falls back to the built-in generative cover instead of leaving a
 * broken card. `position="top"` keeps faces/top-aligned artwork from being cut off where a card
 * uses a tall crop; the default centre crop suits square covers and 16:9 stills.
 */
export function Artwork({
  track,
  className = '',
  position = 'center',
}: {
  track: Track
  className?: string
  position?: 'center' | 'top'
}) {
  const album = useLibrary((s) => (track.albumId ? s.albumsById[track.albumId] : undefined))
  const libraryTracks = useLibrary((s) => s.tracks)
  const albumsById = useLibrary((s) => s.albumsById)
  const savedOnline = useOnlineTracks((s) => s.tracks)
  const historyEntries = useHistory((s) => s.entries)
  const searchEntries = useSearchHistory((s) => s.entries)
  const accent = useSettings((s) => s.accent)
  // Preserve a real cover; when the track only has a missing/generated one, borrow the matching
  // cover from the library, saved online tracks, listening history or search history by normalized
  // title + primary artist, so collaboration credits also match.
  const resolvedArtwork = useMemo(() => {
    if (usableArtwork(track.artwork)) return track.artwork
    const pool = [
      ...libraryTracks,
      ...savedOnline,
      ...historyEntries.map((entry) => entry.track),
      ...searchEntries,
    ]
    return (
      findFallbackArtwork(track, pool, albumsById) ??
      track.artwork ??
      album?.artwork
    )
  }, [track, libraryTracks, savedOnline, historyEntries, searchEntries, albumsById, album?.artwork])
  // Re-render a built-in generated cover in the live accent, so it re-tints the moment the theme
  // changes; embedded / uploaded covers pass straight through.
  const src = resolveArtwork(resolvedArtwork, accent)
  const candidates = useMemo(() => imageCandidates(src), [src])
  // Which candidate failed last, tied to its `src`: switching tracks starts from candidate 0 again
  // without an extra effect or remount.
  const [attempt, setAttempt] = useState<{ src: string; index: number }>({ src: '', index: 0 })
  const index = src && attempt.src === src ? attempt.index : 0
  const currentSrc = index < candidates.length ? candidates[index] : undefined
  // Album tracks share one cover; singles get their own.
  const seed = `${album?.title ?? track.title}|${track.artist}`

  const advance = () => {
    if (src) setAttempt({ src, index: index + 1 })
  }

  return (
    <div className={`hairline relative overflow-hidden rounded-sm bg-raised ${className}`}>
      {currentSrc ? (
        <img
          src={imageSrc(currentSrc)}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className={`h-full w-full object-cover ${position === 'top' ? 'object-top' : 'object-center'}`}
          onLoad={(event) => {
            // The image relay answers a dead/timed-out host with a 1×1 transparent GIF (+ HTTP 200):
            // treat that as a miss so the next candidate or the built-in cover appears instead.
            if (isProxyFailure(event.currentTarget, currentSrc)) advance()
          }}
          onError={advance}
        />
      ) : (
        <CoverArt seed={seed} className="h-full w-full" />
      )}
    </div>
  )
}
