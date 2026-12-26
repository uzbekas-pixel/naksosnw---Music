import { useEffect, useState, type ComponentType } from 'react'
import { CloseIcon, NextIcon, PauseIcon, PlayIcon, SearchIcon } from '@/components/icons'
import { BookIcon, CartoonIcon, PodcastIcon, PlusIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import { EmptyState } from '@/components/tracklist/EmptyState'
import { formatTime } from '@/lib/format'
import { useT, type TKey } from '@/lib/i18n'
import { searchHub, type HubItem, type HubKind, type HubTab } from '@/services/hub'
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
const NO_ITEMS: HubItem[] = []

/** How long typing must pause before a live Hub lookup fires. */
const SEARCH_DEBOUNCE_MS = 250

interface LoadedState {
  /** Identifies the language + tab + debounced query + retry round this result belongs to. */
  key: string
  items: HubItem[]
  failed: boolean
  localFallback: boolean
  offline: boolean
}

/**
 * The unified "Podcasts, Audiobooks & Cartoon Songs" hub. Content comes from live online providers
 * through `services/hub` (category-scoped queries per tab and language, cached for instant repeats,
 * with local library / saved-track fallback when offline or when providers fail). Typing filters
 * the current results at once and then runs a debounced live search; each keystroke cancels the
 * previous in-flight request, so stale results can never overwrite newer ones. Every card plays
 * through the shared player queue with its own `hub` context, so persistence, stats tracking and
 * the source banner work exactly like the rest of the app.
 */
export function HubView() {
  const t = useT()
  const language = useSettings((s) => s.language)
  const [tab, setTabState] = useState<HubTab>(lastHubTab)
  const [query, setQuery] = useState('')
  const [debouncedSource, setDebouncedSource] = useState('')
  const [loaded, setLoaded] = useState<LoadedState | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const currentId = usePlayer((s) => s.current?.id ?? null)
  const playing = usePlayer((s) => s.status === 'playing')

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
          items: outcome.items,
          failed: outcome.failed,
          localFallback: outcome.localFallback,
          offline: outcome.offline,
        })
      })
      .catch(() => {
        if (!alive || controller.signal.aborted) return
        setLoaded({ key, items: [], failed: true, localFallback: false, offline: false })
      })
    return () => {
      alive = false
      controller.abort()
    }
  }, [language, tab, debouncedQuery, reloadKey])

  const current = loaded && loaded.key === requestKey ? loaded : null
  const status: 'loading' | 'ready' | 'error' = current ? (current.failed ? 'error' : 'ready') : 'loading'
  // True while the user has typed ahead of the debounce: results are filtered locally at once.
  const pendingTyping = normalizedQuery !== debouncedQuery

  // Use the fresh result when it matches this request; otherwise filter the last results locally
  // so typing and tab switches react immediately while the live lookup is still in flight.
  const sourceItems = current ? current.items : (loaded?.items ?? NO_ITEMS)
  const filterByText = !current || pendingTyping
  const visible = sourceItems.filter((item) => {
    if (tab !== 'all' && item.kind !== tab) return false
    if (!filterByText || !normalizedQuery) return true
    return `${item.track.title} ${item.track.artist}`.toLowerCase().includes(normalizedQuery)
  })

  const setTab = (next: HubTab) => {
    lastHubTab = next
    setTabState(next)
  }

  const playItem = (item: HubItem) => {
    const player = usePlayer.getState()
    if (player.current?.id === item.track.id) {
      player.togglePlay()
      return
    }
    const queue = visible.map((entry) => entry.track)
    const index = queue.findIndex((track) => track.id === item.track.id)
    player.playQueue(queue, index >= 0 ? index : 0, { type: 'hub', category: tab })
  }

  const searching = status === 'loading' || pendingTyping

  return (
    <section className="pb-10 pt-5" aria-label={t('hub.title')}>
      <header>
        <h1 className="text-balance text-2xl font-semibold tracking-tight text-fg sm:text-3xl">{t('hub.title')}</h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-dim">{t('hub.subtitle')}</p>
      </header>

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
        ) : status === 'loading' && visible.length === 0 ? (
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
        ) : visible.length === 0 ? (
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
              {visible.map((item) => {
                const { track, kind } = item
                const meta = KIND_META[kind]
                const isCurrent = currentId === track.id
                const isPlaying = isCurrent && playing
                const playLabel = isPlaying ? t('action.pause') : t('action.play')
                return (
                  <li
                    key={track.id}
                    className={`hairline group flex gap-3 rounded-xl bg-raised/70 p-3 transition-colors duration-150 motion-reduce:transition-none ${
                      isCurrent ? 'border-accent/60 bg-accent/[0.06]' : 'hover:border-accent/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => playItem(item)}
                      aria-label={`${playLabel} — ${track.title}`}
                      className="relative h-20 w-20 shrink-0 overflow-hidden rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 sm:h-24 sm:w-24"
                    >
                      <Artwork track={track} className="h-full w-full" />
                      <span
                        aria-hidden="true"
                        className={`absolute inset-0 grid place-items-center bg-black/45 transition-opacity duration-150 motion-reduce:transition-none ${
                          isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        {isPlaying ? (
                          <PauseIcon size={22} className="text-accent" />
                        ) : (
                          <PlayIcon size={22} className="text-white" />
                        )}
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
                        onClick={() => playItem(item)}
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
              })}
            </ul>
          </>
        )}
      </div>
    </section>
  )
}
