import { memo, useEffect, useMemo, useState } from 'react'
import { prefetchTrack } from '@/audio/prefetch'
import { LyricsIcon, PauseIcon, PlayIcon } from '@/components/icons'
import { CheckIcon, PlusIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import { formatTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { useLibrary } from '@/store/library'
import { maybeShowLyricHint } from '@/store/localTracks'
import { useOnlineTracks } from '@/store/onlineTracks'
import { usePlayer } from '@/store/player'
import { useOnlineSearch } from '@/store/search'
import { useSearchHistory } from '@/store/searchHistory'
import { parseArtists } from '@/lib/artists'
import { useSearchMusicVideos } from '@/hooks/useMusicVideos'
import { MusicVideoRow } from '@/components/video/MusicVideoRow'
import { trackIdentityKey } from '@/services/trackMetadata'
import { clipsDeferredUntilTap, subscribeDataSaver } from '@/services/dataSaver'
import type { Track } from '@/data/types'

interface RowProps {
  track: Track
  index: number
  /** The full result list, so a click plays it as one queue. */
  results: Track[]
  query: string
  /** Already in the library: the save action becomes a no-op "Saved" state. */
  added: boolean
  /** Lyric line that matched the query, when this track came from a lyrics search. */
  snippet?: string
}

const OnlineRow = memo(function OnlineRow({ track, index, results, query, added, snippet }: RowProps) {
  const t = useT()
  const isCurrent = usePlayer((s) => s.current?.id === track.id)
  const isPlaying = usePlayer((s) => isCurrent && s.status === 'playing')

  // Clicking streams the track straight from the provider; the list stays open so more can be
  // picked, and the mini player surfaces what is playing.
  const play = () => {
    const player = usePlayer.getState()
    if (player.current?.id === track.id) player.togglePlay()
    else {
      // Only the track the user explicitly clicks enters Search History; later auto-advanced
      // queue tracks never call `add`.
      useSearchHistory.getState().add(track)
      player.playQueue(results, index, { type: 'search', query })
    }
  }

  const label = isCurrent && isPlaying ? t('action.pause') : t('action.play')

  return (
    <li>
      <div
        className={`group grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 border-b border-line/50 px-3 py-2.5 transition-colors last:border-b-0 hover:bg-fg/[0.04] ${
          isCurrent ? 'bg-accent/[0.06] shadow-[inset_2px_0_0_var(--color-accent)]' : ''
        }`}
        // Resting the pointer (or keyboard focus) on a row warms its stream, so a click starts from
        // an already-open connection rather than a cold resolve.
        onPointerEnter={() => prefetchTrack(track)}
        onFocus={() => prefetchTrack(track)}
      >
        <button type="button" onClick={play} aria-label={label} title={label} className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg">
          <Artwork track={track} className="h-10 w-10" />
          <span
            className={`absolute inset-0 grid place-items-center rounded-lg bg-black/45 transition-opacity duration-200 group-hover:opacity-100 ${
              isCurrent ? 'opacity-100' : 'opacity-0'
            }`}
          >
            {isCurrent && isPlaying ? (
              <PauseIcon size={16} className="text-accent" />
            ) : (
              <PlayIcon size={16} className="text-white" />
            )}
          </span>
        </button>

        <button type="button" onClick={play} className="min-w-0 text-left">
          <span className={`block truncate text-sm ${isCurrent ? 'text-accent' : 'text-fg'}`}>{track.title}</span>
          <span className="flex items-center gap-2 text-xs text-dim">
            <span className="truncate">{track.artist}</span>
            {track.duration ? <span className="tnum shrink-0 font-mono text-[11px] text-dim/70">{formatTime(track.duration)}</span> : null}
          </span>
          {/* Why a lyrics search surfaced this track: the line the query was found in. */}
          {snippet ? (
            <span className="mt-1 flex items-start gap-1.5 text-xs italic text-dim">
              <LyricsIcon size={12} className="mt-0.5 shrink-0 text-accent/70" />
              <span className="line-clamp-2">{snippet}</span>
            </span>
          ) : null}
        </button>

        <button
          type="button"
          disabled={added}
          aria-label={added ? t('search.saved') : t('search.save')}
          title={added ? t('search.saved') : t('search.save')}
          onClick={() => {
            if (useOnlineTracks.getState().add([track]) > 0) maybeShowLyricHint()
          }}
          className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors ${
            added
              ? 'cursor-default border-line/60 bg-fg/[0.02] text-dim'
              : 'border-accent/35 bg-accent/10 text-accent hover:bg-accent/15'
          }`}
        >
          {added ? <CheckIcon size={14} /> : <PlusIcon size={14} />}
          <span className="hidden sm:inline">{added ? t('search.saved') : t('search.save')}</span>
        </button>
      </div>
    </li>
  )
})

/** Row placeholders rendered while the online lookup is in flight (a fixed set of stable keys). */
const SKELETON_ROWS = [0, 1, 2, 3, 4]

/** A shimmering placeholder row shown while the online lookup is in flight. */
function SkeletonRow() {
  return (
    <li className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 border-b border-line/50 px-3 py-2.5 last:border-b-0">
      <span className="h-10 w-10 animate-pulse rounded-lg bg-raised-2 motion-reduce:animate-none" />
      <span className="min-w-0 space-y-1.5">
        <span className="block h-3 w-2/3 animate-pulse rounded-full bg-raised-2 motion-reduce:animate-none" />
        <span className="block h-2.5 w-1/3 animate-pulse rounded-full bg-raised-2 motion-reduce:animate-none" />
      </span>
      <span className="h-6 w-12 animate-pulse rounded-full bg-raised-2 motion-reduce:animate-none" />
    </li>
  )
}

/**
 * Playable tracks found online for the current search text, shown above the local library
 * matches. Each row streams on click, and the trailing button saves it into the library. Direct
 * title/artist hits and tracks surfaced by a lyric-snippet match are shown as two clear sections.
 */
export function OnlineResults() {
  const t = useT()
  const status = useOnlineSearch((s) => s.status)
  const results = useOnlineSearch((s) => s.results)
  const snippets = useOnlineSearch((s) => s.snippets)
  const failed = useOnlineSearch((s) => s.failed)
  const query = useLibrary((s) => s.query)
  const tracksById = useLibrary((s) => s.tracksById)
  // Canonical identities of everything already saved, so an online result that is the same song as a
  // local track reads as "Saved" instead of offering to add a second copy of it.
  const savedKeys = useMemo(() => {
    const keys = new Set<string>()
    for (const track of Object.values(tracksById)) keys.add(trackIdentityKey(track.artist, track.title))
    return keys
  }, [tracksById])

  const trimmed = query.trim()
  const loading = status === 'loading'
  // Candidate artists from the current search results, used to validate clip ownership strictly.
  const videoArtists = useMemo(() => {
    const out: string[] = []
    const seen = new Set<string>()
    for (const track of results.slice(0, 8)) {
      for (const name of parseArtists(track.artist)) {
        const clean = name.trim()
        const key = clean.toLocaleLowerCase()
        if (!clean || seen.has(key)) continue
        seen.add(key)
        out.push(clean)
        if (out.length >= 6) return out
      }
    }
    return out
  }, [results])
  // Data saver: clips do not auto-fetch; a compact prompt waits for an explicit tap.
  const [, setSaverTick] = useState(0)
  useEffect(() => subscribeDataSaver(() => setSaverTick((value) => value + 1)), [])
  const deferred = clipsDeferredUntilTap()
  const [unlockedQuery, setUnlockedQuery] = useState<string | null>(null)
  const clipsUnlocked = unlockedQuery === trimmed
  const videos = useSearchMusicVideos(
    trimmed,
    videoArtists,
    Boolean(trimmed) && status === 'ready' && !loading && !failed && (!deferred || clipsUnlocked),
  )

  if (!trimmed || status === 'idle') return null
  const canOfferClips = Boolean(trimmed) && status === 'ready' && !loading && !failed

  const isSaved = (track: Track) => Boolean(tracksById[track.id]) || savedKeys.has(trackIdentityKey(track.artist, track.title))
  // A lyric match carries the snippet that earned its place; everything else is a direct hit.
  const direct = results.filter((track) => !snippets[track.id])
  const lyricMatches = results.filter((track) => snippets[track.id])
  if (!loading && results.length === 0) {
    if (failed) {
      return (
        <section className="mt-3" aria-label={t('search.results')}>
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line/70 bg-raised/55 px-4 py-3 text-xs text-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-md">
            <span className="min-w-0 flex-1 leading-relaxed">{t('search.failed')}</span>
            <button
              type="button"
              onClick={() => useOnlineSearch.getState().run(trimmed)}
              className="shrink-0 rounded-full border border-accent/50 bg-accent/15 px-3 py-1 font-medium text-accent transition-colors hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              {t('search.retry')}
            </button>
          </div>
        </section>
      )
    }
    // An empty ready result is handled by the Search view's no-results card with suggestions.
    return null
  }

  return (
    <section className="mt-3 min-w-0" aria-label={t('search.results')}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-dim">
          <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent/80" />
          {t('search.results')}
        </h3>
        {loading && <span className="text-xs text-dim">{t('search.searching')}</span>}
      </div>

      {loading && (
        <ul aria-hidden="true" className="overflow-hidden rounded-2xl border border-line/70 bg-raised/50 backdrop-blur-md">
          {SKELETON_ROWS.map((row) => (
            <SkeletonRow key={row} />
          ))}
        </ul>
      )}

      {direct.length > 0 && (
        <ul className="overflow-hidden rounded-2xl border border-line/70 bg-raised/50 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-md">
          {direct.map((track) => (
            <OnlineRow
              key={track.id}
              track={track}
              index={results.indexOf(track)}
              results={results}
              query={trimmed}
              added={isSaved(track)}
            />
          ))}
        </ul>
      )}

      {lyricMatches.length > 0 && (
        <>
          <div className="pb-2 pt-4">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.16em] text-dim">
              <LyricsIcon size={13} className="shrink-0 text-accent/70" />
              {t('search.lyrics')}
            </h3>
          </div>
          <ul className="overflow-hidden rounded-2xl border border-line/70 bg-raised/50 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-md">
            {lyricMatches.map((track) => (
              <OnlineRow
                key={track.id}
                track={track}
                index={results.indexOf(track)}
                results={results}
                query={trimmed}
                added={isSaved(track)}
                snippet={snippets[track.id]}
              />
            ))}
          </ul>
        </>
      )}

      {deferred && !clipsUnlocked && canOfferClips && (
        <div className="mt-4">
          <button
            type="button"
            onClick={() => setUnlockedQuery(trimmed)}
            className="w-full rounded-xl border border-line/70 bg-raised/50 px-3.5 py-2.5 text-left text-xs text-dim backdrop-blur-md transition-colors hover:border-accent/45 hover:text-fg"
          >
            {t('saver.clipsPrompt')}
          </button>
        </div>
      )}

      {videos.length > 0 && (
        <div className="mt-5">
          <div className="mb-2">
            <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-dim">
              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent/80" />
              {t('home.videos')}
            </h3>
          </div>
          <MusicVideoRow videos={videos} className="-mx-2 px-2 pb-2" />
        </div>
      )}
    </section>
  )
}
