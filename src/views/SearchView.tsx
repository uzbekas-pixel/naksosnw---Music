import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { SearchIcon } from '@/components/icons'
import { PlaylistCover } from '@/components/playlists/PlaylistCover'
import { SearchDiscovery } from '@/components/search/SearchDiscovery'
import { EmptyState, LoadingState } from '@/components/tracklist/EmptyState'
import { OnlineResults } from '@/components/tracklist/OnlineResults'
import { SearchField } from '@/components/tracklist/SearchField'
import { TrackList } from '@/components/tracklist/TrackList'
import { TrackListHeader } from '@/components/tracklist/TrackListHeader'
import type { QueueContext } from '@/data/types'
import { useArtistImage } from '@/hooks/useArtistImage'
import { artistHref, parseArtists } from '@/lib/artists'
import { tCount, useT, type TKey } from '@/lib/i18n'
import { presentTrackIds } from '@/lib/playlists'
import { SEARCH_COLLECTIONS } from '@/lib/searchCollections'
import { getSeasonalSelection } from '@/lib/seasonal'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'
import { normalize, useFilteredTracks, useLibrary } from '@/store/library'
import { useOnlineSearch } from '@/store/search'
import { useSettings } from '@/store/settings'
import { useUserPlaylists } from '@/store/userPlaylists'

type SearchFilter = 'all' | 'tracks' | 'artists' | 'collections'

const FILTERS: { id: SearchFilter; labelKey: TKey }[] = [
  { id: 'all', labelKey: 'search.filter.all' },
  { id: 'tracks', labelKey: 'search.filter.tracks' },
  { id: 'artists', labelKey: 'search.filter.artists' },
  { id: 'collections', labelKey: 'search.filter.collections' },
]

interface CollectionResult {
  key: string
  to: string
  title: string
  subtitle: string
  trackIds: string[]
  artwork?: string
}

/** Stable hue from the artist name, so a fallback monogram disc keeps its tone. */
function hueFrom(value: string): number {
  let hash = 0
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) | 0
  return Math.abs(hash) % 360
}

/** One matching artist result: framed portrait, name and count, linking to the artist page. */
function ArtistResultCard({ name, count, from }: { name: string; count: number; from: string }) {
  const { src, onError } = useArtistImage(name)
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const showPhoto = Boolean(src && src !== failedSrc)
  const hue = hueFrom(name)
  const initial = name.trim().charAt(0).toLocaleUpperCase()

  return (
    <Link
      to={artistHref(name)}
      state={{ from }}
      className="group flex min-w-0 items-center gap-3 rounded-2xl border border-line/70 bg-raised/45 p-2.5 backdrop-blur-sm transition-[border-color,background-color] duration-150 hover:border-accent/45 hover:bg-raised/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
    >
      <span className="relative grid h-11 w-11 shrink-0 place-items-center overflow-hidden rounded-full border border-line/70 bg-raised-2">
        {showPhoto && src ? (
          <img
            src={imageSrc(src)}
            alt=""
            draggable={false}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={(event) => {
              if (isProxyFailure(event.currentTarget, src)) {
                setFailedSrc(src)
                onError()
              }
            }}
            onError={() => {
              setFailedSrc(src)
              onError()
            }}
            className="h-full w-full object-cover object-[center_20%]"
          />
        ) : (
          <span
            aria-hidden="true"
            className="grid h-full w-full place-items-center text-sm font-semibold text-white/90"
            style={{ backgroundImage: `linear-gradient(135deg, hsl(${hue} 48% 34%), hsl(${(hue + 48) % 360} 42% 16%))` }}
          >
            {initial || '♪'}
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-fg transition-colors group-hover:text-accent">{name}</span>
        <span className="tnum block truncate font-mono text-[11px] text-dim">{tCount('count.track', count)}</span>
      </span>
    </Link>
  )
}

/** One matching album/playlist result, framed like the Library shelf cards. */
function CollectionResultCard({ item, from }: { item: CollectionResult; from: string }) {
  return (
    <Link
      to={item.to}
      state={{ from }}
      className="group block min-w-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
    >
      <div className="hairline min-w-0 rounded-2xl bg-raised/50 p-2 backdrop-blur-sm transition-[border-color,background-color,box-shadow] duration-200 ease-out group-hover:border-accent/45 group-hover:bg-raised-2/70 group-hover:shadow-float motion-reduce:transition-none">
        <div className="relative aspect-square w-full overflow-hidden rounded-xl">
          <PlaylistCover trackIds={item.trackIds} name={item.title} artwork={item.artwork} className="h-full w-full" />
          <span className="pointer-events-none absolute inset-0 rounded-xl ring-1 ring-inset ring-line transition-colors duration-200 group-hover:ring-accent/30" />
        </div>
        <div className="min-w-0 px-1 pb-1 pt-2.5">
          <p className="truncate text-sm font-medium leading-snug text-fg transition-colors group-hover:text-accent">{item.title}</p>
          <p className="tnum mt-0.5 truncate font-mono text-xs text-dim">{item.subtitle}</p>
        </div>
      </div>
    </Link>
  )
}

/**
 * Dedicated Search section. It replaces the old bottom drawer with a normal route: the search box
 * stays at the top, discovery (seasonal mix, top artists, collections, recent queries and search
 * history) shows while the box is empty, and live results add type filters, artist/collection
 * matches and no-results suggestions. All playback still goes through the shared player store.
 */
export function SearchView() {
  const t = useT()
  const location = useLocation()
  const language = useSettings((s) => s.language)
  const status = useLibrary((s) => s.status)
  const total = useLibrary((s) => s.tracks.length)
  const tracks = useLibrary((s) => s.tracks)
  const albums = useLibrary((s) => s.albums)
  const playlists = useLibrary((s) => s.playlists)
  const tracksById = useLibrary((s) => s.tracksById)
  const query = useLibrary((s) => s.query)
  const setQuery = useLibrary((s) => s.setQuery)
  const filtered = useFilteredTracks()
  const visible = useDeferredValue(filtered)
  const userPlaylists = useUserPlaylists((s) => s.playlists)

  const onlineStatus = useOnlineSearch((s) => s.status)
  const onlineResults = useOnlineSearch((s) => s.results)
  const onlineCount = onlineResults.length
  const onlineFailed = useOnlineSearch((s) => s.failed)
  const searching = onlineStatus === 'loading'

  // The selected type filter is tied to the query: a new query starts back on All without an effect.
  const [filterState, setFilterState] = useState<{ query: string; id: SearchFilter }>({ query: '', id: 'all' })
  const [notice, setNotice] = useState<string | null>(null)
  const [referenceDate] = useState(() => new Date())
  const seasonal = useMemo(() => getSeasonalSelection(referenceDate, language), [referenceDate, language])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 3500)
    return () => window.clearTimeout(timer)
  }, [notice])

  const trimmed = query.trim()
  const filter: SearchFilter = filterState.query === query ? filterState.id : 'all'
  const setFilter = (id: SearchFilter) => setFilterState({ query, id })

  const words = useMemo(() => trimmed.split(/\s+/).map(normalize).filter(Boolean), [trimmed])

  /** Fill the search field and start the live lookup, switching back to the All filter. */
  const runQuery = (value: string) => {
    const next = value.trim()
    if (!next) return
    setFilterState({ query: next, id: 'all' })
    setQuery(next)
    useOnlineSearch.getState().run(next)
  }

  const clearSearch = () => {
    setFilterState({ query: '', id: 'all' })
    setQuery('')
    useOnlineSearch.getState().clear()
  }

  const artistResults = useMemo(() => {
    if (words.length === 0) return []
    const map = new Map<string, { name: string; count: number }>()
    const add = (raw: string) => {
      for (const artist of parseArtists(raw)) {
        const name = artist.trim()
        if (!name) continue
        const hay = normalize(name)
        if (!words.every((word) => hay.includes(word))) continue
        const key = normalize(name)
        const existing = map.get(key)
        if (existing) existing.count += 1
        else map.set(key, { name, count: 1 })
      }
    }
    for (const track of tracks) add(track.artist)
    for (const track of onlineResults) add(track.artist)
    return [...map.values()].sort((a, b) => b.count - a.count).slice(0, 12)
  }, [tracks, onlineResults, words])

  const collectionResults = useMemo<CollectionResult[]>(() => {
    if (words.length === 0) return []
    const matches = (text: string) => {
      const hay = normalize(text)
      return words.every((word) => hay.includes(word))
    }
    const out: CollectionResult[] = []
    for (const album of albums) {
      if (!matches(`${album.title} ${album.artist}`)) continue
      out.push({
        key: `album:${album.id}`,
        to: `/albums/${album.id}`,
        title: album.title,
        subtitle: album.artist,
        trackIds: [],
        artwork: album.artwork,
      })
    }
    for (const playlist of playlists) {
      if (!matches(`${playlist.name} ${playlist.description ?? ''}`)) continue
      out.push({
        key: `playlist:${playlist.id}`,
        to: `/playlists/${playlist.id}`,
        title: playlist.name,
        subtitle: tCount('count.track', presentTrackIds(playlist.trackIds, tracksById).length),
        trackIds: playlist.trackIds,
        artwork: playlist.artwork,
      })
    }
    for (const playlist of userPlaylists) {
      if (!matches(playlist.name)) continue
      out.push({
        key: `user:${playlist.id}`,
        to: `/my-playlists/${playlist.id}`,
        title: playlist.name,
        subtitle: tCount('count.track', presentTrackIds(playlist.trackIds, tracksById).length),
        trackIds: playlist.trackIds,
        artwork: playlist.artwork,
      })
    }
    return out.slice(0, 12)
  }, [albums, playlists, userPlaylists, tracksById, words])

  const curatedMatches = useMemo(() => {
    if (words.length === 0) return []
    return SEARCH_COLLECTIONS.filter((collection) => {
      const hay = normalize(`${t(collection.labelKey)} ${collection.query}`)
      return words.every((word) => hay.includes(word))
    })
  }, [t, words])

  const context = useMemo<QueueContext>(
    () => (trimmed ? { type: 'search', query: trimmed } : { type: 'library' }),
    [trimmed],
  )

  const ready = status === 'ready'
  const hasTrackResults = filtered.length > 0 || onlineCount > 0

  const noResultsCard = (queryText: string) => (
    <EmptyState
      icon={<SearchIcon size={20} />}
      title={t('search.noResults', { query: queryText })}
      body={t('search.noResults.hint')}
      action={
        <div className="flex flex-col items-center gap-2.5">
          <button
            type="button"
            onClick={clearSearch}
            className="inline-flex h-9 items-center rounded-full bg-accent px-4 text-xs font-semibold text-on-accent transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            {t('search.clear')}
          </button>
          <span className="font-mono text-[10px] font-medium uppercase tracking-[0.16em] text-dim/80">
            {t('search.suggestions')}
          </span>
          <div className="flex flex-wrap justify-center gap-2">
            {SEARCH_COLLECTIONS.slice(0, 4).map((collection) => (
              <button
                key={collection.labelKey}
                type="button"
                onClick={() => runQuery(collection.query)}
                className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line/70 bg-raised/60 px-3.5 text-xs font-medium text-fg transition-colors hover:border-accent/45 hover:bg-accent/10 hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
              >
                <collection.Icon size={13} className="shrink-0 text-accent" />
                {t(collection.labelKey)}
              </button>
            ))}
          </div>
        </div>
      }
    />
  )

  const showTracks = filter === 'all' || filter === 'tracks'
  const showArtists = filter === 'all' || filter === 'artists'
  const showCollections = filter === 'all' || filter === 'collections'

  return (
    <section className="min-w-0 pt-4 md:pt-5" aria-label={t('search.title')}>
      {/* Section header. Primary navigation lives in BottomNav and the Desktop sidebar. */}
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden="true"
          className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-accent/25 bg-accent/10 text-accent"
        >
          <SearchIcon size={18} />
        </span>
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold text-fg sm:text-lg">{t('search.title')}</h1>
          <p className="hidden truncate text-xs text-dim sm:block">{t('search.hint')}</p>
        </div>
      </div>

      {/* Search box in its own dark-glass card. */}
      <div className="mt-4 rounded-2xl border border-line/70 bg-raised/50 p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.04),0_18px_50px_-34px_rgba(0,0,0,0.9)] backdrop-blur-xl sm:p-3.5">
        <SearchField />
      </div>

      {!trimmed ? (
        <SearchDiscovery seasonal={seasonal} onMessage={setNotice} />
      ) : (
        <div className="min-w-0">
          {/* Quick type filters. */}
          <div
            role="tablist"
            aria-label={t('search.title')}
            className="mt-4 flex flex-wrap items-center gap-2"
          >
            {FILTERS.map((item) => {
              const active = filter === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(item.id)}
                  className={`inline-flex h-9 items-center rounded-full border px-3.5 text-xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none ${
                    active
                      ? 'border-accent/45 bg-accent/15 text-accent shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-accent)_20%,transparent)]'
                      : 'border-line/70 bg-raised/45 text-dim hover:border-line-strong hover:bg-raised/70 hover:text-fg'
                  }`}
                >
                  {t(item.labelKey)}
                </button>
              )
            })}
          </div>

          {/* Online track results show for All and Tracks. */}
          {showTracks && <OnlineResults />}

          {/* Local library tracks. */}
          {showTracks && (
            ready ? (
              visible.length > 0 ? (
                <section className="mt-3 min-w-0" aria-label={t('search.results')}>
                  <TrackListHeader
                    label={t('library.filtered', { shown: filtered.length, total })}
                    tracks={filtered}
                    context={context}
                  />
                  <TrackList tracks={visible} context={context} />
                </section>
              ) : null
            ) : status === 'error' ? (
              <EmptyState title={t('library.error.title')} body={t('library.error.body')} />
            ) : (
              <EmptyState title={t('library.loading')} />
            )
          )}

          {/* Artist results. */}
          {showArtists && artistResults.length > 0 && (
            <section className="mt-6 min-w-0" aria-label={t('search.filter.artists')}>
              <h2 className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-dim">
                <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent/80" />
                <span className="truncate">{t('search.filter.artists')}</span>
              </h2>
              <ul className="grid min-w-0 grid-cols-1 gap-2.5 sm:grid-cols-2">
                {artistResults.map((artist) => (
                  <li key={artist.name} className="min-w-0">
                    <ArtistResultCard name={artist.name} count={artist.count} from={location.pathname} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Collection results (albums + playlists). */}
          {showCollections && collectionResults.length > 0 && (
            <section className="mt-6 min-w-0" aria-label={t('search.filter.collections')}>
              <h2 className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-dim">
                <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent/80" />
                <span className="truncate">{t('search.filter.collections')}</span>
              </h2>
              <ul className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {collectionResults.map((item) => (
                  <li key={item.key} className="min-w-0">
                    <CollectionResultCard item={item} from={location.pathname} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Curated collection shortcuts when browsing the Playlists filter. */}
          {filter === 'collections' && curatedMatches.length > 0 && (
            <section className="mt-6 min-w-0" aria-label={t('search.popular.collections')}>
              <h2 className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-dim">
                <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent/80" />
                <span className="truncate">{t('search.popular.collections')}</span>
              </h2>
              <ul className="grid min-w-0 grid-cols-2 gap-2.5 sm:grid-cols-3">
                {curatedMatches.map((collection) => (
                  <li key={collection.labelKey} className="min-w-0">
                    <button
                      type="button"
                      onClick={() => runQuery(collection.query)}
                      className={`group flex h-full w-full min-w-0 items-center gap-2.5 rounded-xl border border-line/70 bg-gradient-to-br p-3 text-left backdrop-blur-sm transition-[border-color,background-color] duration-150 hover:border-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none ${collection.tone}`}
                    >
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-line bg-fg/[0.05] text-accent">
                        <collection.Icon size={15} />
                      </span>
                      <span className="min-w-0 truncate text-sm font-medium text-fg">{t(collection.labelKey)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Helpful no-results guidance with quick suggestions. */}
          {filter === 'all' &&
            ready &&
            !hasTrackResults &&
            artistResults.length === 0 &&
            collectionResults.length === 0 &&
            !searching &&
            onlineStatus !== 'idle' &&
            !onlineFailed &&
            noResultsCard(trimmed)}

          {filter === 'tracks' &&
            ready &&
            !hasTrackResults &&
            !searching &&
            onlineStatus !== 'idle' &&
            !onlineFailed &&
            noResultsCard(trimmed)}

          {filter === 'artists' && artistResults.length === 0 && (
            searching || status === 'loading' ? <LoadingState label={t('search.searching')} /> : noResultsCard(trimmed)
          )}

          {filter === 'collections' && collectionResults.length === 0 && curatedMatches.length === 0 && noResultsCard(trimmed)}

          {notice && (
            <div
              role="status"
              aria-live="polite"
              className="mt-4 rounded-xl border border-line/70 bg-raised/80 px-4 py-2.5 text-center text-xs text-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] backdrop-blur-md"
            >
              {notice}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
