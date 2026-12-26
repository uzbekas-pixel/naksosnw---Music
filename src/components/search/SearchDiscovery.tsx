import { useMemo, useState, type ComponentType } from 'react'
import { HeartIcon, NoteIcon, PauseIcon, PlayIcon } from '@/components/icons'
import {
  CoffeeIcon,
  FlameIcon,
  GamepadIcon,
  GlobeIcon,
  GuitarIcon,
  HeadphonesIcon,
  MoonIcon,
  ZapIcon,
} from '@/components/icons-extra'
import { AddMenu } from '@/components/import/AddMenu'
import { Artwork } from '@/components/player/Artwork'
import type { QueueContext, Track } from '@/data/types'
import { tCount, useT, type TKey } from '@/lib/i18n'
import type { SeasonalSelection } from '@/lib/seasonal'
import { getSearchDiscoveryTab, setSearchDiscoveryTab, type SearchDiscoveryTab } from '@/lib/searchDrawer'
import { searchOnline } from '@/services/discovery'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useOnlineSearch } from '@/store/search'
import { useSearchHistory } from '@/store/searchHistory'
import { useStats } from '@/store/stats'
import { SearchHistoryCard } from './SearchHistoryCard'
import { TopArtistCard } from './TopArtistCard'

const LIBRARY_CONTEXT: QueueContext = { type: 'library' }

interface SearchCollection {
  labelKey: TKey
  query: string
  Icon: ComponentType<{ size?: number; className?: string }>
  tone: string
}

/** Curated quick collections: one tap fills the query and starts the live search immediately. */
const COLLECTIONS: SearchCollection[] = [
  { labelKey: 'search.chip.uzbekPop', query: 'uzbek pop hits', Icon: HeadphonesIcon, tone: 'from-emerald-400/25 via-teal-500/10 to-transparent' },
  { labelKey: 'search.chip.russianHits', query: 'russian hits', Icon: FlameIcon, tone: 'from-rose-400/20 via-orange-500/10 to-transparent' },
  { labelKey: 'search.chip.englishTop', query: 'english top hits', Icon: GlobeIcon, tone: 'from-indigo-400/25 via-violet-500/10 to-transparent' },
  { labelKey: 'search.chip.chill', query: 'chill music', Icon: CoffeeIcon, tone: 'from-teal-400/25 via-cyan-500/10 to-transparent' },
  { labelKey: 'search.chip.workout', query: 'workout music', Icon: ZapIcon, tone: 'from-amber-400/20 via-orange-500/10 to-transparent' },
  { labelKey: 'mood.night', query: 'late night calm music', Icon: MoonIcon, tone: 'from-indigo-500/25 via-blue-500/10 to-transparent' },
  { labelKey: 'mood.romance', query: 'romantic love songs', Icon: HeartIcon, tone: 'from-pink-400/20 via-rose-500/10 to-transparent' },
  { labelKey: 'mood.study', query: 'study focus music', Icon: NoteIcon, tone: 'from-emerald-500/20 via-teal-500/10 to-transparent' },
  { labelKey: 'genre.jazz', query: 'jazz music', Icon: GuitarIcon, tone: 'from-amber-500/20 via-yellow-500/10 to-transparent' },
  { labelKey: 'mood.gaming', query: 'gaming beats music', Icon: GamepadIcon, tone: 'from-violet-500/25 via-indigo-500/10 to-transparent' },
  { labelKey: 'genre.electronic', query: 'electronic dance music', Icon: ZapIcon, tone: 'from-cyan-400/25 via-sky-500/10 to-transparent' },
  { labelKey: 'mood.party', query: 'party dance hits', Icon: HeadphonesIcon, tone: 'from-fuchsia-400/20 via-purple-500/10 to-transparent' },
]

const TABS: { id: SearchDiscoveryTab; labelKey: TKey }[] = [
  { id: 'popular', labelKey: 'search.tab.popular' },
  { id: 'history', labelKey: 'search.tab.history' },
]

/**
 * Discovery surface shown while the search box is empty: a two-tab switcher (Popular / History)
 * directly under the pinned search bar. Everything is own-styled with the app's dark surfaces and
 * accent colours, and every playable row goes through the shared player store so history and stats
 * keep working exactly as elsewhere.
 */
export function SearchDiscovery({
  seasonal,
  onMessage,
}: {
  seasonal: SeasonalSelection
  onMessage: (text: string) => void
}) {
  const t = useT()
  const [tab, setTabState] = useState<SearchDiscoveryTab>(getSearchDiscoveryTab)
  const setTab = (next: SearchDiscoveryTab) => {
    setSearchDiscoveryTab(next)
    setTabState(next)
  }

  const setQuery = useLibrary((s) => s.setQuery)
  const tracksById = useLibrary((s) => s.tracksById)
  const trackStats = useStats((s) => s.tracks)
  const artistStats = useStats((s) => s.artists)
  const currentId = usePlayer((s) => s.current?.id ?? null)
  const playing = usePlayer((s) => s.status === 'playing')

  const historyEntries = useSearchHistory((s) => s.entries)

  const [seasonBusy, setSeasonBusy] = useState(false)

  /** Fill the search field and kick off the online lookup — the drawer switches to live results. */
  const applyQuery = (value: string) => {
    const trimmed = value.trim()
    if (!trimmed) return
    setQuery(trimmed)
    useOnlineSearch.getState().run(trimmed)
  }

  /** Most listened tracks from the local listening stats that still exist in the library. */
  const topTracks = useMemo(() => {
    return Object.entries(trackStats)
      .filter(([id, stat]) => tracksById[id] && stat.plays > 0)
      .sort((a, b) => b[1].plays - a[1].plays)
      .slice(0, 5)
      .map(([id, stat]) => ({ track: tracksById[id], plays: stat.plays }))
  }, [trackStats, tracksById])

  /** Top artists from the local listening stats (name + play count). */
  const topArtists = useMemo(() => {
    return Object.entries(artistStats)
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
  }, [artistStats])

  const playTrack = (list: Track[], index: number) => {
    const player = usePlayer.getState()
    const track = list[index]
    if (!track) return
    if (player.current?.id === track.id) player.togglePlay()
    else player.playQueue(list, index, LIBRARY_CONTEXT)
  }

  const playSeasonal = async () => {
    if (seasonBusy) return
    setSeasonBusy(true)
    try {
      const tracks = await searchOnline(seasonal.query, 15, undefined, 0, { skipOracles: true, category: true })
      if (tracks.length === 0) {
        onMessage(t('search.season.empty'))
        return
      }
      usePlayer.getState().playQueue(tracks, 0, {
        type: 'search',
        query: seasonal.query,
        mixId: `season.${seasonal.id}`,
        category: true,
      })
    } catch {
      onMessage(t('search.season.empty'))
    } finally {
      setSeasonBusy(false)
    }
  }

  const clearHistory = () => useSearchHistory.getState().clear()

  const hasHistory = historyEntries.length > 0

  return (
    <div className="animate-fade pt-4" data-search-discovery>
      {/* Two-tab switcher directly under the search bar, with the add-music action beside it. */}
      <div className="flex items-center gap-2">
        <div
          role="tablist"
          aria-label={t('search.title')}
          className="inline-flex min-w-0 flex-1 max-w-xs items-center gap-1 rounded-full border border-line bg-raised/70 p-1 backdrop-blur-sm"
        >
          {TABS.map((item) => {
            const active = tab === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                id={`search-tab-${item.id}`}
                aria-selected={active}
                aria-controls={`search-panel-${item.id}`}
                onClick={() => setTab(item.id)}
                className={`min-w-0 flex-1 rounded-full px-3 py-1.5 text-xs font-medium transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${
                  active
                    ? 'bg-accent/15 text-accent shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-accent)_35%,transparent)]'
                    : 'text-dim hover:text-fg'
                }`}
              >
                <span className="block truncate">{t(item.labelKey)}</span>
              </button>
            )
          })}
        </div>
        <AddMenu />
      </div>

      {tab === 'popular' ? (
        <div
          role="tabpanel"
          id="search-panel-popular"
          aria-labelledby="search-tab-popular"
          className="mt-5 space-y-7"
        >
          {/* Seasonal feature card: automatically changes with the calendar date. */}
          <section aria-label={t('search.popular.seasonal')}>
            <div className="relative overflow-hidden rounded-xl border border-line bg-gradient-to-br from-emerald-400/15 via-teal-500/10 to-indigo-500/15 p-4 sm:p-5">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-10 -top-14 h-40 w-40 rounded-full bg-teal-300/10 blur-3xl"
              />
              <div className="relative flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex w-full min-w-0 items-start gap-3.5 sm:flex-1 sm:items-center sm:gap-4">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/10 bg-black/20 text-accent backdrop-blur-sm">
                    <ZapIcon size={18} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-accent/85">
                      {t('search.popular.seasonal')}
                    </p>
                    <h3 className="mt-1 break-words text-base font-semibold leading-snug text-fg sm:text-lg">
                      {t(seasonal.titleKey)}
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-dim sm:text-sm">{t(seasonal.hintKey)}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void playSeasonal()}
                  disabled={seasonBusy}
                  aria-busy={seasonBusy || undefined}
                  className="inline-flex h-10 w-full shrink-0 items-center justify-center gap-2 rounded-full bg-accent px-4 text-sm font-medium text-on-accent transition-transform duration-100 hover:brightness-110 active:scale-95 disabled:opacity-60 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 sm:w-auto"
                >
                  {seasonBusy ? (
                    <span
                      aria-hidden="true"
                      className="h-4 w-4 animate-spin rounded-full border-2 border-on-accent/30 border-t-on-accent motion-reduce:animate-none"
                    />
                  ) : (
                    <PlayIcon size={15} className="shrink-0" />
                  )}
                  <span>{t('search.season.play')}</span>
                </button>
              </div>
            </div>
          </section>

          {/* Most listened tracks (local stats) and top artists. */}
          {topTracks.length > 0 && (
            <section aria-label={t('search.popular.mostListened')}>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-dim">
                {t('search.popular.mostListened')}
              </h3>
              <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-raised/60">
                {topTracks.map(({ track, plays }, index) => {
                  const isCurrent = currentId === track.id
                  return (
                    <li key={track.id}>
                      <button
                        type="button"
                        onClick={() => playTrack(topTracks.map((entry) => entry.track), index)}
                        aria-label={`${isCurrent && playing ? t('action.pause') : t('action.play')} — ${track.title}`}
                        className="group flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors duration-150 hover:bg-raised-2 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/80"
                      >
                        <span className="relative h-10 w-10 shrink-0">
                          <Artwork track={track} className="h-full w-full" />
                          <span
                            aria-hidden="true"
                            className={`absolute inset-0 grid place-items-center rounded-sm bg-black/45 transition-opacity duration-150 motion-reduce:transition-none ${
                              isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                            }`}
                          >
                            {isCurrent && playing ? (
                              <PauseIcon size={14} className="text-accent" />
                            ) : (
                              <PlayIcon size={14} className="text-white" />
                            )}
                          </span>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className={`block truncate text-sm ${isCurrent ? 'text-accent' : 'text-fg'}`}>
                            {track.title}
                          </span>
                          <span className="block truncate text-xs text-dim">{track.artist}</span>
                        </span>
                        <span className="tnum shrink-0 font-mono text-[11px] text-dim/80">
                          {tCount('count.play', plays)}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}

          {topArtists.length > 0 && (
            <section aria-label={t('search.popular.topArtists')}>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-dim">
                {t('search.popular.topArtists')}
              </h3>
              <ul className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {topArtists.map(([name, count]) => (
                  <TopArtistCard key={name} name={name} count={count} onSelect={applyQuery} />
                ))}
              </ul>
            </section>
          )}

          {/* Curated collections: moods, genres and languages, each one tap from live results. */}
          <section aria-label={t('search.popular.collections')}>
            <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-dim">
              {t('search.popular.collections')}
            </h3>
            <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
              {COLLECTIONS.map((collection) => (
                <li key={collection.labelKey} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => applyQuery(collection.query)}
                    className={`group flex h-full w-full items-center gap-2.5 rounded-lg border border-line bg-gradient-to-br p-3 text-left transition-colors duration-150 hover:border-accent/45 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${collection.tone}`}
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-white/10 bg-black/20 text-accent transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none">
                      <collection.Icon size={15} />
                    </span>
                    <span className="min-w-0 truncate text-sm font-medium text-fg">{t(collection.labelKey)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {topTracks.length === 0 && topArtists.length === 0 && (
            <section aria-label={t('search.popular.mostListened')}>
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-dim">
                {t('search.popular.mostListened')}
              </h3>
              <div className="hairline rounded-xl bg-raised/60 p-4">
                <p className="text-sm text-fg">{t('search.popular.empty.title')}</p>
                <p className="mt-1 text-xs leading-relaxed text-dim">{t('search.popular.empty.body')}</p>
              </div>
            </section>
          )}
        </div>
      ) : (
        <div
          role="tabpanel"
          id="search-panel-history"
          aria-labelledby="search-tab-history"
          className="mt-5 space-y-7"
        >
          {!hasHistory ? (
            <div className="hairline rounded-xl bg-raised/60 p-4">
              <p className="text-sm text-fg">{t('search.history.empty.title')}</p>
              <p className="mt-1 text-xs leading-relaxed text-dim">{t('search.history.empty.body')}</p>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={clearHistory}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-raised/70 px-3 text-xs text-dim transition-colors duration-150 hover:border-accent/50 hover:text-accent motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                >
                  {t('search.history.clear')}
                </button>
              </div>

              {historyEntries.length > 0 && (
                <section aria-label={t('search.history.selectedTracks')}>
                  <h3 className="mb-2.5 text-xs font-medium uppercase tracking-wider text-dim">
                    {t('search.history.selectedTracks')}
                  </h3>
                  <ul className="space-y-2">
                    {historyEntries.map((track) => (
                      <SearchHistoryCard key={track.id} track={track} />
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
