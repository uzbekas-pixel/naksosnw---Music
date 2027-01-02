import { useEffect, useMemo, useState, type ComponentType, type CSSProperties } from 'react'
import { ChevronDownIcon, ChevronUpIcon, CloseIcon, NextIcon, PauseIcon, PlayIcon, SearchIcon } from '@/components/icons'
import { BookIcon, CartoonIcon, PodcastIcon, PlusIcon, SparkleIcon } from '@/components/icons-extra'
import { HubArtwork } from '@/components/hub/HubArtwork'
import { Artwork } from '@/components/player/Artwork'
import { getSeasonalSelection } from '@/lib/seasonal'
import { searchTracks } from '@/services/discovery'
import { useLibrary } from '@/store/library'
import { EmptyState } from '@/components/tracklist/EmptyState'
import type { Track } from '@/data/types'
import { formatTime } from '@/lib/format'
import { useT, type TKey } from '@/lib/i18n'
import {
  searchHub,
  type HubCard,
  type HubItem,
  type HubKind,
  type HubSeries,
  type HubTab,
} from '@/services/hub'
import { usePlayer } from '@/store/player'
import { useSettings } from '@/store/settings'

interface KindMeta {
  labelKey: TKey
  badgeKey: TKey
  detailKey: TKey
  Icon: ComponentType<{ size?: number; className?: string }>
}

const KIND_META: Record<HubKind, KindMeta> = {
  podcasts: { labelKey: 'hub.tab.podcasts', badgeKey: 'hub.badge.podcasts', detailKey: 'hub.label.episode', Icon: PodcastIcon },
  audiobooks: { labelKey: 'hub.tab.audiobooks', badgeKey: 'hub.badge.audiobooks', detailKey: 'hub.label.chapter', Icon: BookIcon },
  cartoons: { labelKey: 'hub.tab.cartoons', badgeKey: 'hub.badge.cartoons', detailKey: 'hub.label.cartoon', Icon: CartoonIcon },
}

const TABS: HubTab[] = ['all', 'podcasts', 'audiobooks', 'cartoons']

/** Kept across remounts so returning from a track does not reset the chosen tab. */
let lastHubTab: HubTab = 'all'

const SKELETON_CARDS = [0, 1, 2, 3, 4, 5]
const NO_CARDS: HubCard[] = []
const NO_EXPANDED = new Set<string>()

/** How long typing must pause before a live Hub lookup fires. */
const SEARCH_DEBOUNCE_MS = 250

interface LoadedState {
  /** Identifies the language + tab + debounced query + retry round this result belongs to. */
  key: string
  cards: HubCard[]
  failed: boolean
  localFallback: boolean
  offline: boolean
}

function cardMatchesQuery(card: HubCard, query: string): boolean {
  if (card.type === 'single') {
    return `${card.item.track.title} ${card.item.track.artist}`.toLowerCase().includes(query)
  }
  if (card.series.title.toLowerCase().includes(query)) return true
  return card.series.parts.some((part) =>
    `${part.track.title} ${part.track.artist}`.toLowerCase().includes(query),
  )
}

/** A single episode / chapter / song card with its own real artwork. */
function HubSingleCard({ item, queue, tab }: { item: HubItem; queue: Track[]; tab: HubTab }) {
  const t = useT()
  const currentId = usePlayer((s) => s.current?.id ?? null)
  const playing = usePlayer((s) => s.status === 'playing')
  const { track, kind } = item
  const meta = KIND_META[kind]
  const isCurrent = currentId === track.id
  const isPlaying = isCurrent && playing
  const playLabel = isPlaying ? t('action.pause') : t('action.play')

  const play = () => {
    const player = usePlayer.getState()
    if (player.current?.id === track.id) {
      player.togglePlay()
      return
    }
    const index = queue.findIndex((entry) => entry.id === track.id)
    player.playQueue(queue, index >= 0 ? index : 0, { type: 'hub', category: tab })
  }

  return (
    <li
      className={`hairline group flex min-w-0 gap-3 rounded-xl bg-raised/70 p-3 transition-colors duration-150 motion-reduce:transition-none ${
        isCurrent ? 'border-accent/60 bg-accent/[0.06]' : 'hover:border-accent/40'
      }`}
    >
      <button
        type="button"
        onClick={play}
        aria-label={`${playLabel} — ${track.title}`}
        className="relative h-20 w-20 shrink-0 overflow-hidden rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 sm:h-24 sm:w-24"
      >
        <HubArtwork track={track} kind={kind} className="h-full w-full" />
        <span
          aria-hidden="true"
          className={`absolute inset-0 grid place-items-center bg-black/45 transition-opacity duration-150 motion-reduce:transition-none ${
            isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {isPlaying ? <PauseIcon size={22} className="text-accent" /> : <PlayIcon size={22} className="text-white" />}
        </span>
      </button>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="inline-flex items-center gap-1 rounded-full border border-accent/35 bg-accent/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.1em] text-accent">
            <meta.Icon size={11} className="shrink-0" />
            {t(meta.badgeKey)}
          </span>
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-dim">
            {t(meta.detailKey)}
          </span>
          {typeof track.duration === 'number' && track.duration > 0 && (
            <span className="tnum ml-auto shrink-0 font-mono text-[11px] text-dim">
              {formatTime(track.duration)}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={play}
          className="mt-2 min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
        >
          <span className={`block text-sm font-medium leading-snug ${isCurrent ? 'text-accent' : 'text-fg'}`}>
            <span className="line-clamp-2 break-words">{track.title}</span>
          </span>
        </button>
        <p className="mt-1 truncate text-xs text-dim">{track.artist}</p>

        <div className="mt-auto flex items-center gap-1 pt-2">
          <button
            type="button"
            onClick={() => usePlayer.getState().playNext(track)}
            aria-label={`${t('hub.playNext')} — ${track.title}`}
            title={t('hub.playNext')}
            className="grid h-8 w-8 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            <NextIcon size={15} className="shrink-0" />
          </button>
          <button
            type="button"
            onClick={() => usePlayer.getState().addToQueue(track)}
            aria-label={`${t('hub.addToQueue')} — ${track.title}`}
            title={t('hub.addToQueue')}
            className="grid h-8 w-8 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            <PlusIcon size={15} className="shrink-0" />
          </button>
        </div>
      </div>
    </li>
  )
}

/** A unified series card: real cover, episode count, total time, Play all and an episode list. */
function HubSeriesCard({
  series,
  tab,
  expanded,
  onToggle,
}: {
  series: HubSeries
  tab: HubTab
  expanded: boolean
  onToggle: () => void
}) {
  const t = useT()
  const currentId = usePlayer((s) => s.current?.id ?? null)
  const playing = usePlayer((s) => s.status === 'playing')
  const meta = KIND_META[series.kind]
  const tracks = useMemo(() => series.parts.map((part) => part.track), [series])
  const activePart = series.parts.find((part) => part.track.id === currentId)
  const isSeriesActive = Boolean(activePart)
  const isSeriesPlaying = isSeriesActive && playing
  const panelId = `hub-series-${series.id.replace(/[^a-zA-Z0-9_-]/g, '')}`
  const lead = series.parts[0]
  const artworkTrack: Track | undefined = lead
    ? series.artwork
      ? { ...lead.track, artwork: series.artwork }
      : lead.track
    : undefined

  const playAll = () => {
    const player = usePlayer.getState()
    if (isSeriesActive) {
      player.togglePlay()
      return
    }
    if (tracks.length > 0) player.playQueue(tracks, 0, { type: 'hub', category: tab })
  }

  const playPart = (part: HubSeries['parts'][number]) => {
    const player = usePlayer.getState()
    if (player.current?.id === part.track.id) {
      player.togglePlay()
      return
    }
    const index = tracks.findIndex((track) => track.id === part.track.id)
    player.playQueue(tracks, index >= 0 ? index : 0, { type: 'hub', category: tab })
  }

  if (!lead || !artworkTrack) return null

  return (
    <li className="min-w-0 md:col-span-2">
      <article
        className={`hairline overflow-hidden rounded-2xl bg-raised/70 transition-colors duration-150 motion-reduce:transition-none ${
          isSeriesActive ? 'border-accent/50 bg-accent/[0.04]' : ''
        }`}
      >
        <div className="flex min-w-0 gap-3 p-3 sm:gap-4 sm:p-4">
          <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl sm:h-28 sm:w-28">
            <HubArtwork track={artworkTrack} kind={series.kind} className="h-full w-full" />
            <span className="pointer-events-none absolute bottom-1.5 right-1.5 rounded-full bg-black/65 px-2 py-0.5 font-mono text-[10px] font-medium text-white ring-1 ring-white/15">
              {series.parts.length}
            </span>
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1 rounded-full border border-accent/35 bg-accent/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.1em] text-accent">
                <meta.Icon size={11} className="shrink-0" />
                {t(meta.badgeKey)}
              </span>
              <span className="text-[11px] text-dim">
                {t('hub.episodesCount', { count: series.parts.length })}
              </span>
              {series.hasDuration && (
                <span className="tnum font-mono text-[11px] text-dim">
                  {t('hub.totalDuration', { duration: formatTime(series.totalDuration) })}
                </span>
              )}
            </div>

            <h3 className="mt-1.5 min-w-0 break-words text-base font-semibold leading-snug text-fg sm:text-lg">
              <span className="line-clamp-2">{series.title}</span>
            </h3>
            {activePart && (
              <p className="mt-0.5 truncate text-xs text-accent/85">
                {activePart.episodeNumber !== null
                  ? `${t('hub.episodeNumber', { number: activePart.episodeNumber })} · `
                  : ''}
                {activePart.label || activePart.track.title}
              </p>
            )}

            <div className="mt-auto flex flex-wrap items-center gap-2 pt-2.5">
              <button
                type="button"
                onClick={playAll}
                aria-label={`${isSeriesPlaying ? t('action.pause') : t('hub.playAll')} — ${series.title}`}
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-accent px-3.5 text-xs font-medium text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
              >
                {isSeriesPlaying ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
                <span>{isSeriesPlaying ? t('action.pause') : t('hub.playAll')}</span>
              </button>
              <button
                type="button"
                onClick={onToggle}
                aria-expanded={expanded}
                aria-controls={panelId}
                aria-label={`${expanded ? t('hub.collapse') : t('hub.expand')} — ${series.title}`}
                className="inline-flex h-9 min-w-0 items-center gap-1.5 rounded-full border border-line bg-fg/[0.04] px-3.5 text-xs font-medium text-fg transition-colors hover:border-accent/45 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
              >
                {expanded ? (
                  <ChevronUpIcon size={14} className="shrink-0" />
                ) : (
                  <ChevronDownIcon size={14} className="shrink-0" />
                )}
                <span className="truncate">{expanded ? t('hub.collapse') : t('hub.expand')}</span>
              </button>
            </div>
          </div>
        </div>

        {expanded && (
          <div id={panelId} className="border-t border-line/70">
            <ol className="divide-y divide-line/60">
              {series.parts.map((part, index) => {
                const isCurrent = currentId === part.track.id
                const isPartPlaying = isCurrent && playing
                const label =
                  part.label ||
                  part.track.title ||
                  (part.episodeNumber !== null
                    ? t('hub.episodeNumber', { number: part.episodeNumber })
                    : t(meta.detailKey))
                const duration = part.track.duration
                const partAria = isPartPlaying ? t('action.pause') : t('action.play')
                return (
                  <li key={part.track.id} className={isCurrent ? 'bg-accent/[0.07]' : ''}>
                    <button
                      type="button"
                      onClick={() => playPart(part)}
                      aria-label={`${partAria} — ${label}`}
                      className="group flex w-full min-w-0 items-center gap-2.5 px-3 py-2.5 text-left transition-colors duration-150 hover:bg-raised-2/60 motion-reduce:transition-none focus-visible:bg-raised-2/70 focus-visible:outline-none sm:gap-3 sm:px-4"
                    >
                      <span
                        className={`tnum w-7 shrink-0 text-center font-mono text-[11px] ${
                          isCurrent ? 'text-accent' : 'text-dim'
                        }`}
                      >
                        {part.episodeNumber ?? index + 1}
                      </span>
                      <span className="relative h-11 w-11 shrink-0 overflow-hidden rounded-md">
                        <HubArtwork track={part.track} kind={part.kind} className="h-full w-full" />
                        <span
                          aria-hidden="true"
                          className={`absolute inset-0 grid place-items-center bg-black/45 transition-opacity duration-150 motion-reduce:transition-none ${
                            isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          {isPartPlaying ? (
                            <PauseIcon size={14} className="text-accent" />
                          ) : (
                            <PlayIcon size={14} className="text-white" />
                          )}
                        </span>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={`block truncate text-sm ${isCurrent ? 'text-accent' : 'text-fg'}`}>
                          {label}
                        </span>
                        <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-dim">
                          {part.episodeNumber !== null && (
                            <span className="shrink-0 font-mono text-[10px] uppercase tracking-[0.1em] text-dim/80">
                              {t('hub.episodeNumber', { number: part.episodeNumber })}
                            </span>
                          )}
                          <span className="min-w-0 truncate">{part.track.artist}</span>
                        </span>
                      </span>
                      {typeof duration === 'number' && duration > 0 && (
                        <span className="tnum shrink-0 font-mono text-[11px] text-dim">
                          {formatTime(duration)}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ol>
          </div>
        )}
      </article>
    </li>
  )
}

/**
 * Calendar-driven mood card: a compact seasonal pick rail with a subtle badge that follows the
 * chosen accent colour. Falls back to the local library when online results are unavailable.
 */
function SeasonalMoodCard() {
  const t = useT()
  const language = useSettings((s) => s.language)
  const [referenceDate] = useState(() => new Date())
  const seasonal = useMemo(() => getSeasonalSelection(referenceDate, language), [referenceDate, language])
  const libraryTracks = useLibrary((s) => s.tracks)
  const [result, setResult] = useState<{ query: string; tracks: Track[] } | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const query = seasonal.query
    searchTracks(query, 6, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) setResult({ query, tracks: list.slice(0, 6) })
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ query, tracks: [] })
      })
    return () => controller.abort()
  }, [seasonal.query])

  const loading = result?.query !== seasonal.query
  const online = result?.query === seasonal.query ? result.tracks : []
  const tracks = online.length > 0 ? online : libraryTracks.slice(0, 6)
  const usingFallback = online.length === 0 && tracks.length > 0
  const playAt = (index: number) => {
    if (tracks.length === 0) return
    usePlayer.getState().playQueue(tracks, index, {
      type: 'search',
      query: seasonal.query,
      mixId: `season:${seasonal.id}`,
    })
  }

  return (
    <section
      aria-label={t('hub.moodTitle')}
      className="relative mt-4 min-w-0 overflow-hidden rounded-2xl border border-line/70 bg-raised/55 p-3.5 backdrop-blur-md sm:p-4"
      style={{ '--mood-accent': seasonal.accent } as CSSProperties}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-2">
        <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-accent/35 bg-accent/10 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-accent">
          <SparkleIcon size={11} className="shrink-0" />
          <span className="truncate">{t(seasonal.badgeKey)}</span>
        </span>
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-dim">
          {t('hub.moodTitle')}
        </span>
        {usingFallback && (
          <span className="truncate text-[10px] text-dim/80">{t('hub.moodFallback')}</span>
        )}
        {tracks.length > 0 && (
          <button
            type="button"
            onClick={() => playAt(0)}
            className="ml-auto inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-accent px-3 text-[11px] font-medium text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            <PlayIcon size={12} className="shrink-0" />
            <span>{t('hub.moodPlay')}</span>
          </button>
        )}
      </div>
      <p className="mt-1.5 min-w-0 break-words text-sm font-medium text-fg">{t(seasonal.titleKey)}</p>
      <p className="mt-0.5 min-w-0 break-words text-xs leading-relaxed text-dim">{t(seasonal.hintKey)}</p>

      {loading && tracks.length === 0 ? (
        <div aria-hidden="true" className="mt-3 flex gap-2.5 overflow-hidden">
          {[0, 1, 2, 3].map((key) => (
            <span key={key} className="h-28 w-24 shrink-0 animate-pulse rounded-xl bg-raised-2 motion-reduce:animate-none" />
          ))}
        </div>
      ) : tracks.length === 0 ? (
        <p className="mt-3 text-xs text-dim">{t('hub.moodEmpty')}</p>
      ) : (
        <div
          data-no-swipe
          className="-mx-1 mt-3 flex min-w-0 snap-x gap-2.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {tracks.map((track, index) => (
            <button
              key={track.id}
              type="button"
              onClick={() => playAt(index)}
              aria-label={`${t('action.play')} — ${track.title}`}
              className="group w-24 min-w-0 shrink-0 snap-start text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 sm:w-28"
            >
              <span className="relative block aspect-square w-full overflow-hidden rounded-xl bg-raised">
                <Artwork track={track} className="h-full w-full" />
                <span className="absolute inset-0 grid place-items-center bg-black/35 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100 motion-reduce:transition-none">
                  <span className="grid h-8 w-8 place-items-center rounded-full bg-accent text-on-accent">
                    <PlayIcon size={14} />
                  </span>
                </span>
              </span>
              <span className="mt-1.5 block truncate text-xs font-medium text-fg">{track.title}</span>
              <span className="mt-0.5 block truncate text-[11px] text-dim">{track.artist}</span>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

/**
 * The unified "Podcasts, Audiobooks & Cartoon Songs" hub. Content comes from live online providers
 * through `services/hub` (category-scoped queries per tab and language, cached for instant repeats,
 * with local library / saved-track fallback when offline or when providers fail). Multi-part shows
 * group into one series card with its real cover, episode count, total time, Play all, and an
 * ordered episode list; single items stay as their own cards. Every play action uses the shared
 * player queue with the `hub` context, so persistence, stats, single-source playback and the source
 * banner work exactly like the rest of the app.
 */
export function HubView() {
  const t = useT()
  const language = useSettings((s) => s.language)
  const [tab, setTabState] = useState<HubTab>(lastHubTab)
  const [query, setQuery] = useState('')
  const [debouncedSource, setDebouncedSource] = useState('')
  const [loaded, setLoaded] = useState<LoadedState | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  // Expanded series ids are tied to the request key, so a new search / tab starts collapsed
  // without an effect.
  const [expandedState, setExpandedState] = useState<{ key: string; ids: ReadonlySet<string> }>({
    key: '',
    ids: NO_EXPANDED,
  })

  const trimmedQuery = query.trim()
  const normalizedQuery = trimmedQuery.toLowerCase()

  // Debounce live API calls. An empty box derives an empty debounced query during render, so
  // clearing the search returns to the curated catalog at once without a synchronous state write.
  useEffect(() => {
    if (!normalizedQuery) return
    const timer = window.setTimeout(() => setDebouncedSource(normalizedQuery), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [normalizedQuery])
  const debouncedQuery = normalizedQuery ? debouncedSource : ''

  const requestKey = `${language}:${tab}:${debouncedQuery}:${reloadKey}`

  useEffect(() => {
    const controller = new AbortController()
    let alive = true
    const key = `${language}:${tab}:${debouncedQuery}:${reloadKey}`
    searchHub({ query: debouncedQuery, tab, language, signal: controller.signal })
      .then((outcome) => {
        if (!alive || controller.signal.aborted) return
        setLoaded({
          key,
          cards: outcome.cards,
          failed: outcome.failed,
          localFallback: outcome.localFallback,
          offline: outcome.offline,
        })
      })
      .catch(() => {
        if (!alive || controller.signal.aborted) return
        setLoaded({ key, cards: [], failed: true, localFallback: false, offline: false })
      })
    return () => {
      alive = false
      controller.abort()
    }
  }, [language, tab, debouncedQuery, reloadKey])

  const expanded = expandedState.key === requestKey ? expandedState.ids : NO_EXPANDED

  const current = loaded && loaded.key === requestKey ? loaded : null
  const status: 'loading' | 'ready' | 'error' = current ? (current.failed ? 'error' : 'ready') : 'loading'
  // True while the user has typed ahead of the debounce: results are filtered locally at once.
  const pendingTyping = normalizedQuery !== debouncedQuery

  // Use the fresh result when it matches this request; otherwise filter the last results locally
  // so typing and tab switches react immediately while the live lookup is still in flight.
  const sourceCards = current ? current.cards : (loaded?.cards ?? NO_CARDS)
  const filterByText = !current || pendingTyping
  const visibleCards = sourceCards.filter((card) => {
    if (tab !== 'all') {
      const matchesKind =
        card.type === 'single'
          ? card.item.kind === tab
          : card.series.kind === tab || card.series.parts.some((part) => part.kind === tab)
      if (!matchesKind) return false
    }
    if (!filterByText || !normalizedQuery) return true
    return cardMatchesQuery(card, normalizedQuery)
  })

  const flatTracks = visibleCards.flatMap((card) =>
    card.type === 'single' ? [card.item.track] : card.series.parts.map((part) => part.track),
  )

  const setTab = (next: HubTab) => {
    lastHubTab = next
    setTabState(next)
  }

  const toggleSeries = (id: string) => {
    setExpandedState((prev) => {
      const base = prev.key === requestKey ? prev.ids : NO_EXPANDED
      const next = new Set(base)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return { key: requestKey, ids: next }
    })
  }

  const searching = status === 'loading' || pendingTyping

  return (
    <section className="pb-10 pt-5" aria-label={t('hub.title')}>
      <header>
        <h1 className="text-balance text-2xl font-semibold tracking-tight text-fg sm:text-3xl">{t('hub.title')}</h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-dim">{t('hub.subtitle')}</p>
      </header>

      {!trimmedQuery && <SeasonalMoodCard />}

      {/* Category tabs: horizontally scrollable on narrow screens, no page overflow. */}
      <div
        data-no-swipe
        role="group"
        aria-label={t('hub.category')}
        className="-mx-4 mt-5 flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0"
      >
        {TABS.map((value) => {
          const active = tab === value
          return (
            <button
              key={value}
              type="button"
              aria-pressed={active}
              onClick={() => setTab(value)}
              className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
                active
                  ? 'border-accent/60 bg-accent/15 text-accent'
                  : 'border-line bg-raised/60 text-dim hover:border-accent/40 hover:text-accent'
              }`}
            >
              {t(`hub.tab.${value}`)}
            </button>
          )
        })}
      </div>

      {/* Live Hub search: local filtering is instant, the API lookup is debounced and cancellable. */}
      <div className="relative mt-4 max-w-md">
        <SearchIcon size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim" />
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQuery('')
          }}
          placeholder={t('hub.searchPlaceholder')}
          aria-label={t('hub.searchAria')}
          className={`h-10 w-full rounded-md border border-line bg-raised pl-9 text-[16px] text-fg placeholder:text-dim transition-colors focus:border-accent/50 focus:ring-2 focus:ring-accent/25 focus:outline-none md:text-sm ${
            query ? 'pr-10' : 'pr-3'
          }`}
        />
        {query && (
          <button
            type="button"
            aria-label={t('hub.clear')}
            onClick={() => setQuery('')}
            className="absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-dim transition-colors hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            <CloseIcon size={16} />
          </button>
        )}
      </div>

      <div className="mt-5">
        {status === 'error' ? (
          <div role="alert" className="hairline rounded-xl bg-raised/70 p-5 text-center">
            <p className="text-sm font-medium text-fg">{t('hub.error.title')}</p>
            <p className="mt-1 text-sm text-dim">{t('hub.error.body')}</p>
            <button
              type="button"
              onClick={() => setReloadKey((value) => value + 1)}
              className="mt-4 h-9 rounded-full bg-accent px-4 text-sm font-medium text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
            >
              {t('hub.retry')}
            </button>
          </div>
        ) : status === 'loading' && visibleCards.length === 0 ? (
          <div role="status" aria-live="polite">
            <p className="sr-only">{t('hub.loading')}</p>
            <ul aria-hidden="true" className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {SKELETON_CARDS.map((key) => (
                <li key={key} className="hairline flex gap-3 rounded-xl bg-raised/60 p-3">
                  <span className="h-20 w-20 shrink-0 animate-pulse rounded-md bg-raised-2 motion-reduce:animate-none sm:h-24 sm:w-24" />
                  <span className="min-w-0 flex-1 space-y-2 py-1">
                    <span className="block h-3 w-20 animate-pulse rounded-full bg-raised-2 motion-reduce:animate-none" />
                    <span className="block h-3.5 w-4/5 animate-pulse rounded-full bg-raised-2 motion-reduce:animate-none" />
                    <span className="block h-3 w-1/3 animate-pulse rounded-full bg-raised-2 motion-reduce:animate-none" />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : visibleCards.length === 0 ? (
          <EmptyState
            title={t('hub.empty.title')}
            body={trimmedQuery ? t('library.noMatches.body', { query: trimmedQuery }) : t('hub.empty.body')}
          />
        ) : (
          <>
            {searching && (
              <p role="status" aria-live="polite" className="mb-3 inline-flex items-center gap-2 text-xs text-dim">
                <span
                  aria-hidden="true"
                  className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-dim/30 border-t-accent motion-reduce:animate-none"
                />
                {t('hub.searching')}
              </p>
            )}
            {current?.localFallback && (
              <p
                role="status"
                className="mb-3 rounded-lg border border-line bg-raised/70 px-3 py-2 text-xs leading-relaxed text-dim"
              >
                {t('hub.localFallback')}
              </p>
            )}
            <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {visibleCards.map((card) =>
                card.type === 'series' ? (
                  <HubSeriesCard
                    key={card.id}
                    series={card.series}
                    tab={tab}
                    expanded={expanded.has(card.id)}
                    onToggle={() => toggleSeries(card.id)}
                  />
                ) : (
                  <HubSingleCard key={card.id} item={card.item} queue={flatTracks} tab={tab} />
                ),
              )}
            </ul>
          </>
        )}
      </div>
    </section>
  )
}

// Referenced for card kind typing in tests/consumers.
export type { HubCard, HubKind }
