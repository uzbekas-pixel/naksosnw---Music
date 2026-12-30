import { useMemo, useState, type ReactNode } from 'react'
import { HeartIcon, NoteIcon, PauseIcon, PlayIcon } from '@/components/icons'
import { ZapIcon } from '@/components/icons-extra'
import { AddMenu } from '@/components/import/AddMenu'
import { Artwork } from '@/components/player/Artwork'
import { EmptyState } from '@/components/tracklist/EmptyState'
import type { QueueContext, Track } from '@/data/types'
import { artistHref, rankArtistPlays } from '@/lib/artists'
import { tCount, useT, type TKey } from '@/lib/i18n'
import type { SeasonalSelection } from '@/lib/seasonal'
import { SEARCH_COLLECTIONS } from '@/lib/searchCollections'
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

const TABS: { id: SearchDiscoveryTab; labelKey: TKey }[] = [
  { id: 'popular', labelKey: 'search.tab.popular' },
  { id: 'history', labelKey: 'search.tab.history' },
]

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h3 className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-dim">
      <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent/80" />
      <span className="truncate">{children}</span>
    </h3>
  )
}

/**
 * Discovery surface shown while the search box is empty: recent-query chips with quick re-run,
 * single removal and clear-all, plus a two-tab switcher (Popular / History) underneath. Everything
 * uses the app's dark-glass surfaces and accent colours, and every playable row goes through the
 * shared player store so history and stats keep working exactly as elsewhere.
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

  /** Fill the search field and kick off the online lookup — the view switches to live results. */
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

  /** Top artists from the local listening stats, grouped by canonical artist identity. */
  const topArtists = useMemo(() => rankArtistPlays(artistStats).slice(0, 6), [artistStats])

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
    <div className="min-w-0 animate-fade pt-4" data-search-discovery>
      {/* Two-tab switcher directly under the search bar, with the add-music action beside it. */}
      <div className="flex min-w-0 items-center gap-2">
        <div
          role="tablist"
          aria-label={t('search.title')}
          className="inline-flex min-w-0 max-w-xs flex-1 items-center gap-1 rounded-xl border border-line/70 bg-raised/50 p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-md"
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
                className={`min-w-0 flex-1 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none ${
                  active
                    ? 'bg-accent/15 text-accent shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-accent)_35%,transparent)]'
                    : 'text-dim hover:bg-fg/[0.04] hover:text-fg'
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
          className="mt-5 min-w-0 space-y-7"
        >
          {/* Seasonal feature card: automatically changes with the calendar date. */}
          <section aria-label={t('search.popular.seasonal')} className="min-w-0">
            <div className="relative overflow-hidden rounded-2xl border border-line/70 bg-gradient-to-br from-emerald-400/15 via-teal-500/10 to-indigo-500/15 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_18px_50px_-34px_rgba(0,0,0,0.9)] backdrop-blur-md sm:p-5">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -right-10 -top-14 h-40 w-40 rounded-full bg-teal-300/10 blur-3xl"
              />
              <div className="relative flex min-w-0 flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex w-full min-w-0 items-start gap-3.5 sm:flex-1 sm:items-center sm:gap-4">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-line bg-fg/[0.05] text-accent backdrop-blur-sm">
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
                  className="inline-flex h-10 w-full shrink-0 items-center justify-center gap-2 rounded-full bg-accent px-4 text-sm font-medium text-on-accent transition-[opacity,transform] duration-100 hover:opacity-90 active:scale-95 disabled:opacity-60 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 sm:w-auto"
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

          {/* Most listened tracks (local stats). */}
          {topTracks.length > 0 && (
            <section aria-label={t('search.popular.mostListened')} className="min-w-0">
              <SectionTitle>{t('search.popular.mostListened')}</SectionTitle>
              <ul className="overflow-hidden rounded-2xl border border-line/70 bg-raised/50 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-md">
                {topTracks.map(({ track, plays }, index) => {
                  const isCurrent = currentId === track.id
                  return (
                    <li key={track.id} className="min-w-0">
                      <button
                        type="button"
                        onClick={() => playTrack(topTracks.map((entry) => entry.track), index)}
                        aria-label={`${isCurrent && playing ? t('action.pause') : t('action.play')} — ${track.title}`}
                        className="group flex w-full min-w-0 items-center gap-3 border-b border-line/50 px-3 py-2.5 text-left transition-colors duration-150 last:border-b-0 hover:bg-fg/[0.04] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/80"
                      >
                        <span className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg">
                          <Artwork track={track} className="h-full w-full" />
                          <span
                            aria-hidden="true"
                            className={`absolute inset-0 grid place-items-center bg-black/45 transition-opacity duration-150 motion-reduce:transition-none ${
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

          {/* Top artists from local listening stats. */}
          {topArtists.length > 0 && (
            <section aria-label={t('search.popular.topArtists')} className="min-w-0">
              <SectionTitle>{t('search.popular.topArtists')}</SectionTitle>
              <ul className="flex min-w-0 snap-x gap-2.5 overflow-x-auto px-0.5 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                {topArtists.map((entry) => (
                  <TopArtistCard
                    key={artistHref(entry.name)}
                    name={entry.name}
                    count={entry.plays}
                    onSelect={applyQuery}
                  />
                ))}
              </ul>
            </section>
          )}

          {/* Curated collections: moods, genres and languages, each one tap from live results. */}
          <section aria-label={t('search.popular.collections')} className="min-w-0">
            <SectionTitle>{t('search.popular.collections')}</SectionTitle>
            <ul className="grid min-w-0 grid-cols-2 gap-2.5 sm:grid-cols-3">
              {SEARCH_COLLECTIONS.map((collection) => (
                <li key={collection.labelKey} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => applyQuery(collection.query)}
                    className={`group flex h-full w-full min-w-0 items-center gap-2.5 rounded-xl border border-line/70 bg-gradient-to-br p-3 text-left backdrop-blur-sm transition-[border-color,transform] duration-150 hover:border-accent/45 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 ${collection.tone}`}
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-fg/[0.05] text-accent transition-transform duration-150 group-hover:scale-105 motion-reduce:transition-none">
                      <collection.Icon size={15} />
                    </span>
                    <span className="min-w-0 truncate text-sm font-medium text-fg">{t(collection.labelKey)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          {topTracks.length === 0 && topArtists.length === 0 && (
            <section aria-label={t('search.popular.mostListened')} className="min-w-0">
              <SectionTitle>{t('search.popular.mostListened')}</SectionTitle>
              <EmptyState
                compact
                icon={<NoteIcon size={18} />}
                title={t('search.popular.empty.title')}
                body={t('search.popular.empty.body')}
              />
            </section>
          )}
        </div>
      ) : (
        <div
          role="tabpanel"
          id="search-panel-history"
          aria-labelledby="search-tab-history"
          className="mt-5 min-w-0 space-y-7"
        >
          {!hasHistory ? (
            <EmptyState
              compact
              icon={<HeartIcon size={18} />}
              title={t('search.history.empty.title')}
              body={t('search.history.empty.body')}
            />
          ) : (
            <>
              <div className="flex items-center justify-end">
                <button
                  type="button"
                  onClick={clearHistory}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line/70 bg-raised/50 px-3 text-xs text-dim backdrop-blur-md transition-colors duration-150 hover:border-accent/50 hover:text-accent motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                >
                  {t('search.history.clear')}
                </button>
              </div>

              {historyEntries.length > 0 && (
                <section aria-label={t('search.history.selectedTracks')} className="min-w-0">
                  <SectionTitle>{t('search.history.selectedTracks')}</SectionTitle>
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
