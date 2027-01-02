import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { PauseIcon, PlayIcon, RadioIcon } from '@/components/icons'
import { HeadphonesIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import { LikeButton } from '@/components/player/LikeButton'
import { fetchArtistFans } from '@/services/artistStats'
import { useArtistImage } from '@/hooks/useArtistImage'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'
import { artistCreditMatches, artistHref, parseArtists } from '@/lib/artists'
import { ArtistLikeButton } from '@/components/artist/ArtistLikeButton'
import { formatTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { startMyWave, stopMyWave } from '@/services/myWave'
import { findFallbackArtwork, usableArtwork } from '@/services/trackArtwork'
import { findOnlineSimilarTracks, findSimilarTracks } from '@/services/trackWave'
import {
  carouselFamilyKey,
  collectLocalCarouselTracks,
  fetchOnlineCarouselTracks,
} from '@/services/carouselQueue'
import { isNonArtistName, looksLikeTrackTitle, trackIdentityKey } from '@/services/trackMetadata'
import { useHistory } from '@/store/history'
import { useLibrary } from '@/store/library'
import { useOnlineTracks } from '@/store/onlineTracks'
import { useSearchHistory } from '@/store/searchHistory'
import { usePlayer } from '@/store/player'
import { useStats } from '@/store/stats'
import { useTrackWave } from '@/store/trackWave'
import { useUi } from '@/store/ui'
import type { Track } from '@/data/types'

/** Keep at least this many upcoming tracks queued while Track Wave is active. */
const MIN_AHEAD = 2
/** How many similar tracks the section lists. */
const SIMILAR_LIMIT = 4
/** How many upcoming cards the mobile mini-player carousel keeps ready. */
const CAROUSEL_AHEAD_TARGET = 8
/** Upper bound on the carousel strip so it never grows without limit. */
const CAROUSEL_HARD_LIMIT = 40
/** How many played tracks the carousel remembers to avoid short loops. */
const CAROUSEL_RECENT_LIMIT = 120

/** Grouped number display for local plays: 1234 becomes 1,234. */
function formatCount(value: number): string {
  try {
    return new Intl.NumberFormat().format(value)
  } catch {
    return String(value)
  }
}

/**
 * One poster-style artist card: the portrait (track cover fallback) fills the whole card with a
 * dark bottom scrim, and the name plus an honest local play count sit cleanly on the scrim.
 */
function WaveArtistCard({ name, track, single }: { name: string; track: Track; single: boolean }) {
  const t = useT()
  const { src: photo, onError } = useArtistImage(name)
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null)
  const showPhoto = Boolean(photo) && failedPhoto !== photo
  // Real local play count for this artist across the plays recorded on this device.
  const plays = useStats((s) => {
    let total = 0
    for (const [credit, count] of Object.entries(s.artists)) {
      if (artistCreditMatches(credit, name)) total += count
    }
    return total
  })
  // Real public fan count from Deezer (cached for 24 hours); null means show the local plays.
  const [audience, setAudience] = useState<{ name: string; fans: number | null } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    void fetchArtistFans(name, controller.signal).then((fans) => {
      if (!controller.signal.aborted) setAudience({ name, fans })
    })
    return () => controller.abort()
  }, [name])
  const fans = audience && audience.name === name ? audience.fans : null

  return (
    <div
      className={`group relative shrink-0 snap-start ${
        single
          ? 'aspect-[4/5] min-h-[320px] w-full'
          : 'aspect-[4/5] min-h-[300px] w-[82%] min-w-[260px] max-w-[300px]'
      }`}
    >
    <Link
      to={artistHref(name)}
      onClick={() => useUi.getState().closeNowPlaying()}
      aria-label={`${t('trackWave.artist')}: ${name}`}
      title={name}
      className="absolute inset-0 block overflow-hidden rounded-2xl border border-line bg-raised-2 text-left shadow-[0_18px_40px_-22px_rgba(0,0,0,0.9)] transition-colors hover:border-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
    >
      {showPhoto ? (
        <img
          src={imageSrc(photo)}
          alt={name}
          draggable={false}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={(event) => {
            if (isProxyFailure(event.currentTarget, photo)) {
              setFailedPhoto(photo ?? null)
              onError()
            }
          }}
          onError={() => {
            setFailedPhoto(photo ?? null)
            onError()
          }}
          className="absolute inset-0 h-full w-full object-cover object-[center_20%]"
        />
      ) : (
        <span className="absolute inset-0 block">
          <Artwork track={track} className="h-full w-full" />
        </span>
      )}
      {/* Bottom scrim keeps the name and listener line readable over any portrait. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] h-3/5 bg-gradient-to-t from-black/90 via-black/45 to-transparent"
      />
      <span className="absolute inset-x-0 bottom-0 z-10 min-w-0 p-3">
        <span className="block truncate font-mono text-[10px] uppercase tracking-[0.16em] text-white/70">
          {t('trackWave.artist')}
        </span>
        <span className="mt-0.5 block truncate text-base font-semibold text-white sm:text-lg">{name}</span>
        <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-white/80">
          {fans !== null ? (
            <>
              <HeadphonesIcon size={13} className="shrink-0 text-accent" />
              <span className="tnum min-w-0 truncate">
                {t('trackWave.listeners', { n: formatCount(fans) })}
              </span>
            </>
          ) : (
            <>
              <PlayIcon size={12} className="shrink-0 text-accent" />
              <span className="tnum min-w-0 truncate">
                {t('trackWave.playCount', { n: formatCount(plays) })}
              </span>
            </>
          )}
        </span>
      </span>
    </Link>
    <ArtistLikeButton name={name} className="absolute right-3 top-3 z-20" />
    </div>
  )
}

/**
 * Horizontal snap carousel with one spacious card per credited artist. A collaboration shows a
 * card for every artist and scrolls sideways inside its own row, so the page never overflows.
 */
export function TrackWaveArtists({ track }: { track: Track }) {
  const t = useT()
  const artists = useMemo(() => {
    const parsed = parseArtists(track.artist).filter((name) => !looksLikeTrackTitle(name, track.title))
    if (parsed.length > 0) return parsed
    if (!track.artist || isNonArtistName(track.artist) || looksLikeTrackTitle(track.artist, track.title)) return []
    return [track.artist]
  }, [track.artist, track.title])

  if (artists.length === 0) return null
  const single = artists.length === 1

  return (
    <section aria-label={t('trackWave.artist')} className="min-w-0 shrink-0">
      <p className="mb-2 shrink-0 truncate font-mono text-[10px] uppercase tracking-[0.16em] text-dim">
        {t('trackWave.artist')}
      </p>
      {single ? (
        <WaveArtistCard name={artists[0]} track={track} single />
      ) : (
        <div className="flex min-w-0 shrink-0 snap-x snap-mandatory gap-3 overflow-x-auto overscroll-x-contain pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {artists.map((name) => (
            <WaveArtistCard key={name} name={name} track={track} single={false} />
          ))}
        </div>
      )}
    </section>
  )
}

/**
 * My Wave banner button: starts or stops the user's own wave. Starting re-anchors playback and the
 * queue to the user's habits instead of staying on the current searched or unfamiliar track.
 */
export function TrackWaveButton() {
  const t = useT()
  const active = useTrackWave((s) => s.active)
  const onPress = () => {
    if (active) stopMyWave()
    else void startMyWave()
  }

  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={active ? t('trackWave.toggleOn') : t('trackWave.toggleOff')}
      title={active ? t('trackWave.toggleOn') : t('trackWave.toggleOff')}
      onClick={onPress}
      className={`flex w-full min-w-0 shrink-0 items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
        active ? 'border-accent/50 bg-accent/12' : 'border-line bg-fg/[0.04] hover:bg-fg/[0.06]'
      }`}
    >
      <span
        className={`grid h-10 w-10 shrink-0 place-items-center rounded-full transition-colors motion-reduce:transition-none ${
          active ? 'bg-accent text-on-accent' : 'bg-fg/[0.06] text-dim'
        }`}
      >
        <RadioIcon size={19} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm font-medium ${active ? 'text-accent' : 'text-fg'}`}>
          {t('trackWave.title')}
        </span>
        <span className="mt-0.5 block truncate text-[11px] text-dim">
          {active ? t('trackWave.active') : t('trackWave.badge')}
        </span>
      </span>
    </button>
  )
}

interface CarouselEntry {
  track: Track
  /** Position in the player play order, or null for a fallback track that is not queued. */
  orderPos: number | null
}

/** Stable empty list so the carousel memo does not re-run on every render. */
const EMPTY_TRACKS: Track[] = []

/** How long a swipe must rest before the settled card becomes the playing track. */
const SWIPE_SETTLE_MS = 160

/** Append only tracks whose id and song family are not already in the list. */
function mergeUniqueTracks(prev: readonly Track[], incoming: readonly Track[]): Track[] {
  if (incoming.length === 0) return prev as Track[]
  const ids = new Set(prev.map((track) => track.id))
  const families = new Set(prev.map((track) => carouselFamilyKey(track)))
  const out = [...prev]
  let changed = false
  for (const track of incoming) {
    if (out.length >= CAROUSEL_HARD_LIMIT) break
    if (!track || !track.id || !track.title?.trim()) continue
    const family = carouselFamilyKey(track)
    if (ids.has(track.id) || families.has(family)) continue
    ids.add(track.id)
    families.add(family)
    out.push(track)
    changed = true
  }
  return changed ? out : (prev as Track[])
}

/**
 * Mobile-only single-card mini-player: one full-width card per screen. The strip starts with the
 * current track and the upcoming queue order, then automatically extends with fresh non-duplicate
 * tracks from similar artists, the library, saves, likes, history and online autoplay. The row
 * keeps topping itself up as tracks advance or as the user nears its end. Swiping left to the next
 * card and letting it settle starts that track through the main player queue (single audio source,
 * play generation token), never a second audio element.
 */
export function MobileMiniCarousel() {
  const t = useT()
  const current = usePlayer((s) => s.current)
  const status = usePlayer((s) => s.status)
  const queue = usePlayer((s) => s.queue)
  const order = usePlayer((s) => s.order)
  const pos = usePlayer((s) => s.pos)
  const playing = status === 'playing'
  const scrollRef = useRef<HTMLDivElement>(null)
  const settleTimer = useRef<number | null>(null)
  const suppressScroll = useRef(false)
  const entriesRef = useRef<CarouselEntry[]>([])
  const currentId = current?.id ?? ''
  const [extraState, setExtraState] = useState<{ seedId: string; tracks: Track[] }>({
    seedId: '',
    tracks: [],
  })
  // Suggestions belong to the active track: a new active track starts from its own fresh tail.
  const extra = useMemo(
    () => (extraState.seedId === currentId ? extraState.tracks : EMPTY_TRACKS),
    [extraState, currentId],
  )
  const fillSeq = useRef(0)
  const fillAbort = useRef<AbortController | null>(null)
  const emptyFillSig = useRef('')
  const recentRef = useRef<{ ids: Set<string>; families: Set<string>; list: Track[] }>({
    ids: new Set(),
    families: new Set(),
    list: [],
  })

  // Current track first, then the remaining upcoming queue in play order.
  const baseEntries = useMemo<CarouselEntry[]>(() => {
    const seenIds = new Set<string>()
    const seenFamilies = new Set<string>()
    const out: CarouselEntry[] = []
    const add = (track: Track | undefined, orderPos: number | null) => {
      if (!track || !track.id || !track.title?.trim()) return
      const family = carouselFamilyKey(track)
      if (seenIds.has(track.id) || seenFamilies.has(family)) return
      seenIds.add(track.id)
      seenFamilies.add(family)
      out.push({ track, orderPos })
    }
    if (pos >= 0) {
      add(current ?? undefined, pos)
      for (let i = pos + 1; i < order.length; i++) add(queue[order[i]], i)
    }
    if (out.length === 0 && current) add(current, null)
    return out
  }, [current, queue, order, pos])

  // Queue entries followed by fresh suggested entries; deduped by id and song family.
  const entries = useMemo<CarouselEntry[]>(() => {
    if (extra.length === 0) return baseEntries
    const out = [...baseEntries]
    const seenIds = new Set(out.map((entry) => entry.track.id))
    const seenFamilies = new Set(out.map((entry) => carouselFamilyKey(entry.track)))
    for (const track of extra) {
      if (out.length >= CAROUSEL_HARD_LIMIT) break
      const family = carouselFamilyKey(track)
      if (seenIds.has(track.id) || seenFamilies.has(family)) continue
      seenIds.add(track.id)
      seenFamilies.add(family)
      out.push({ track, orderPos: null })
    }
    return out
  }, [baseEntries, extra])

  // Latest entry list for the settle timer and the top-up logic, kept in sync outside render.
  useEffect(() => {
    entriesRef.current = entries
  }, [entries])

  // Remember recently active tracks so the carousel cannot cycle back to the same few songs.
  useEffect(() => {
    if (!current || !current.id) return
    const recent = recentRef.current
    if (recent.ids.has(current.id)) return
    const family = carouselFamilyKey(current)
    recent.ids.add(current.id)
    recent.families.add(family)
    recent.list.push(current)
    while (recent.list.length > CAROUSEL_RECENT_LIMIT) {
      const dropped = recent.list.shift()
      if (!dropped) break
      if (!recent.list.some((entry) => entry.id === dropped.id)) recent.ids.delete(dropped.id)
      const droppedFamily = carouselFamilyKey(dropped)
      if (!recent.list.some((entry) => carouselFamilyKey(entry) === droppedFamily)) {
        recent.families.delete(droppedFamily)
      }
    }
  }, [current])

  // A new active track cancels any lookup started for the previous one.
  useEffect(() => {
    fillSeq.current += 1
    fillAbort.current?.abort()
    fillAbort.current = null
    emptyFillSig.current = ''
  }, [currentId])

  const appendExtra = useCallback(
    (incoming: Track[]) => {
      if (incoming.length === 0) return
      setExtraState((prev) => {
        const base = prev.seedId === currentId ? prev.tracks : []
        const next = mergeUniqueTracks(base, incoming)
        if (next === base && prev.seedId === currentId) return prev
        return { seedId: currentId, tracks: next }
      })
    },
    [currentId],
  )

  // Top the strip up when it is short or when the user nears its end.
  const ensureFilled = useCallback(() => {
    const list = entriesRef.current
    if (list.length === 0 || list.length >= CAROUSEL_HARD_LIMIT) return
    const upcoming = list.length - 1
    if (upcoming >= CAROUSEL_AHEAD_TARGET) return
    const seed = list[list.length - 1]?.track
    if (!seed) return
    const need = Math.min(CAROUSEL_AHEAD_TARGET - upcoming, CAROUSEL_HARD_LIMIT - list.length)
    if (need <= 0) return
    const sig = `${seed.id}:${list.length}`
    if (emptyFillSig.current === sig) return
    const exclude: Track[] = [...list.map((entry) => entry.track), ...recentRef.current.list]
    const seq = ++fillSeq.current
    fillAbort.current?.abort()
    const controller = new AbortController()
    fillAbort.current = controller
    const local = collectLocalCarouselTracks(seed, exclude, need)
    appendExtra(local)
    const remaining = need - local.length
    if (remaining <= 0) {
      emptyFillSig.current = ''
      return
    }
    void fetchOnlineCarouselTracks(
      seed,
      [...exclude, ...local],
      remaining,
      controller.signal,
    ).then((online) => {
      if (seq !== fillSeq.current || controller.signal.aborted) return
      if (online.length === 0) {
        emptyFillSig.current = sig
        return
      }
      emptyFillSig.current = ''
      appendExtra(online)
    })
  }, [appendExtra])

  useEffect(() => {
    if (entries.length === 0) return
    ensureFilled()
  }, [entries.length, currentId, ensureFilled])

  // The playing track is always the first slide: when playback switches (swipe, next, queue
  // advance), return the strip to slide 0 before paint and ignore the programmatic scroll event.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    suppressScroll.current = true
    el.scrollLeft = 0
    const release = window.setTimeout(() => {
      suppressScroll.current = false
    }, 100)
    return () => window.clearTimeout(release)
  }, [currentId])

  useEffect(
    () => () => {
      if (settleTimer.current !== null) window.clearTimeout(settleTimer.current)
      fillAbort.current?.abort()
    },
    [],
  )

  if (entries.length === 0) return null

  const playEntry = (entry: CarouselEntry) => {
    const player = usePlayer.getState()
    if (player.current?.id === entry.track.id) {
      player.togglePlay()
      return
    }
    if (
      entry.orderPos !== null &&
      entry.orderPos < player.order.length &&
      player.queue[player.order[entry.orderPos]]?.id === entry.track.id
    ) {
      player.jumpToQueue(entry.orderPos)
      return
    }
    // A suggested track that is not queued yet: append it, then start it through the same path.
    const existing = player.order.findIndex((qi) => player.queue[qi]?.id === entry.track.id)
    if (existing > player.pos) {
      player.jumpToQueue(existing)
      return
    }
    player.addToQueue(entry.track)
    const next = usePlayer.getState()
    const orderPos = next.order.findIndex((qi) => next.queue[qi]?.id === entry.track.id)
    if (orderPos >= 0) next.jumpToQueue(orderPos)
  }

  // Once a horizontal swipe settles on another card, start that track. Rapid swipes reset the
  // timer, so only the final resting card starts, and the player's load token cancels stale loads.
  const handleScroll = () => {
    if (suppressScroll.current) return
    if (settleTimer.current !== null) window.clearTimeout(settleTimer.current)
    settleTimer.current = window.setTimeout(() => {
      settleTimer.current = null
      const el = scrollRef.current
      if (!el || el.clientWidth <= 0) return
      const index = Math.max(
        0,
        Math.min(entriesRef.current.length - 1, Math.round(el.scrollLeft / el.clientWidth)),
      )
      const entry = entriesRef.current[index]
      if (!entry) return
      // Near the end of the strip: request more upcoming tracks early.
      if (index >= entriesRef.current.length - 3) ensureFilled()
      const player = usePlayer.getState()
      if (player.current?.id === entry.track.id) return
      playEntry(entry)
    }, SWIPE_SETTLE_MS)
  }

  return (
    <section aria-label={t('miniPlayer.carousel')} className="-mx-6 min-w-0 shrink-0">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="flex w-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {entries.map((entry) => {
          const track = entry.track
          const isCurrent = current?.id === track.id
          const showPause = isCurrent && playing
          return (
            <div key={track.id} className="w-full min-w-full shrink-0 snap-center px-4">
              <div
                className={`flex w-full min-w-0 items-center gap-2 rounded-2xl border p-2.5 shadow-[0_18px_40px_-24px_rgba(0,0,0,0.9)] backdrop-blur-sm transition-colors motion-reduce:transition-none ${
                  isCurrent ? 'border-accent/50 bg-accent/10' : 'border-line bg-fg/[0.05]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => playEntry(entry)}
                  aria-label={t('trackWave.play', { title: track.title })}
                  title={track.title}
                  className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                >
                  <Artwork track={track} className="h-12 w-12 shrink-0 rounded-xl object-cover" />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-sm font-medium ${isCurrent ? 'text-accent' : 'text-fg'}`}>
                      {track.title}
                    </span>
                    <span className="block truncate text-xs text-dim">{track.artist}</span>
                  </span>
                </button>
                <LikeButton trackId={track.id} size="sm" />
                <button
                  type="button"
                  onClick={() => playEntry(entry)}
                  aria-label={t(showPause ? 'action.pause' : 'action.play')}
                  title={showPause ? t('action.pause') : t('action.play')}
                  className={`grid h-9 w-9 shrink-0 touch-manipulation place-items-center rounded-full transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none ${
                    isCurrent ? 'bg-accent text-on-accent' : 'bg-fg/[0.09] text-fg hover:bg-white/[0.14]'
                  }`}
                >
                  {showPause ? <PauseIcon size={16} /> : <PlayIcon size={16} />}
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </section>
  )
}

/**
 * Similar tracks: merge local related tracks with online tracks matched to the current artist and
 * vibe. Online results load in the background with a bounded wait and never throw when offline.
 * Auto-continuation only appends to the player queue through `addToQueue`.
 */
export function TrackWaveSimilar({ track }: { track: Track }) {
  const t = useT()
  const active = useTrackWave((s) => s.active)
  const library = useLibrary((s) => s.tracks)
  const albumsById = useLibrary((s) => s.albumsById)
  const onlineSaved = useOnlineTracks((s) => s.tracks)
  const historyEntries = useHistory((s) => s.entries)
  const searchEntries = useSearchHistory((s) => s.entries)
  const [onlineResult, setOnlineResult] = useState<{ trackId: string; tracks: Track[] }>({
    trackId: '',
    tracks: [],
  })

  // Local pool: library first, then saved online tracks, listening history and recent searches,
  // without duplicates. This is the popular/played pool used for cross-artist fallbacks.
  const localCatalog = useMemo(() => {
    const seen = new Set<string>()
    const out: Track[] = []
    const add = (item: Track | undefined) => {
      if (!item || !item.id || seen.has(item.id)) return
      seen.add(item.id)
      out.push(item)
    }
    for (const item of library) add(item)
    for (const item of onlineSaved) add(item)
    for (const entry of historyEntries) add(entry.track)
    for (const item of searchEntries) add(item)
    return out
  }, [library, onlineSaved, historyEntries, searchEntries])

  const localSimilar = useMemo(
    () => findSimilarTracks(track, localCatalog, SIMILAR_LIMIT),
    [track, localCatalog],
  )

  // Online rhythm/vibe matches (plus a broader popular pool when those are sparse) load per
  // track; abort on track change or unmount. The stored result is keyed by track id, so a
  // previous track's results never show on the new track.
  useEffect(() => {
    const controller = new AbortController()
    void findOnlineSimilarTracks(track, localSimilar, SIMILAR_LIMIT, controller.signal).then((found) => {
      if (!controller.signal.aborted) setOnlineResult({ trackId: track.id, tracks: found })
    })
    return () => controller.abort()
  }, [track, localSimilar])

  const similar = useMemo(() => {
    const onlineSimilar = onlineResult.trackId === track.id ? onlineResult.tracks : []
    const seenIds = new Set<string>([track.id])
    const seenFamilies = new Set<string>([trackIdentityKey(track.artist, track.title)])
    // Cover pool for rows that arrived without usable artwork: every local source plus the online
    // similar rows and the seed itself. Real covers on a row are never replaced.
    const coverPool = [...onlineSimilar, ...localSimilar, ...localCatalog, track]
    const out: Track[] = []
    for (const raw of [...onlineSimilar, ...localSimilar]) {
      if (!raw?.id || !raw.title?.trim()) continue
      const family = trackIdentityKey(raw.artist, raw.title)
      if (seenIds.has(raw.id) || seenFamilies.has(family)) continue
      seenIds.add(raw.id)
      seenFamilies.add(family)
      let candidate = raw
      if (!usableArtwork(candidate.artwork)) {
        const cover = findFallbackArtwork(candidate, coverPool, albumsById)
        if (cover) candidate = { ...candidate, artwork: cover }
      }
      out.push(candidate)
      if (out.length >= SIMILAR_LIMIT) break
    }
    return out
  }, [onlineResult, localSimilar, localCatalog, track, albumsById])

  // Auto-continuation: when active, top up the queue with similar tracks before it runs dry.
  useEffect(() => {
    if (!active || similar.length === 0) return
    const player = usePlayer.getState()
    if (player.current?.id !== track.id) return
    const upcoming = player.order.length - player.pos - 1
    if (upcoming >= MIN_AHEAD) return
    const queuedIds = new Set(player.queue.map((item) => item.id))
    const queuedFamilies = new Set(player.queue.map((item) => trackIdentityKey(item.artist, item.title)))
    for (const candidate of similar) {
      const family = trackIdentityKey(candidate.artist, candidate.title)
      if (queuedIds.has(candidate.id) || queuedFamilies.has(family)) continue
      player.addToQueue(candidate)
      queuedIds.add(candidate.id)
      queuedFamilies.add(family)
    }
  }, [active, track.id, similar])

  const playSimilar = (index: number) => {
    // Play through the main player queue so the active source and generation tokens handle it.
    usePlayer.getState().playQueue(similar, index, { type: 'library' })
  }

  return (
    <section aria-label={t('trackWave.similar')} className="min-w-0 shrink-0">
      <p className="shrink-0 truncate font-mono text-[10px] uppercase tracking-[0.16em] text-dim">
        {t('trackWave.similar')}
      </p>
      {similar.length === 0 ? (
        <p className="mt-2 text-xs leading-relaxed text-dim">{t('trackWave.empty')}</p>
      ) : (
        <ul className="mt-2 min-w-0 space-y-1">
          {similar.map((candidate, index) => (
            <li key={candidate.id} className="min-w-0">
              <button
                type="button"
                onClick={() => playSimilar(index)}
                aria-label={t('trackWave.play', { title: candidate.title })}
                title={candidate.title}
                className="flex w-full min-w-0 items-center gap-2.5 rounded-xl px-1.5 py-1.5 text-left transition-colors hover:bg-fg/[0.06] active:bg-fg/[0.09] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
              >
                <Artwork track={candidate} className="h-10 w-10 shrink-0 rounded-lg" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-fg">{candidate.title}</span>
                  <span className="block truncate text-xs text-dim">{candidate.artist}</span>
                </span>
                {typeof candidate.duration === 'number' && candidate.duration > 0 ? (
                  <span className="tnum shrink-0 text-[11px] text-dim">
                    {formatTime(candidate.duration)}
                  </span>
                ) : (
                  <PlayIcon size={13} className="shrink-0 text-dim" />
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
