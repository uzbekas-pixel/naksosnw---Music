import { useEffect, useMemo, useRef, useState } from 'react'
import { CloseIcon, ShuffleIcon } from '@/components/icons'
import { CheckIcon } from '@/components/icons-extra'
import type { StarterArtistTag } from '@/data/starterArtists'
import { useArtistImage } from '@/hooks/useArtistImage'
import { imageSrc, isProxyFailure } from '@/services/imageProxy'
import { buildArtistPortraitCandidates } from '@/services/artistPortrait'
import { artistKey, parseArtists } from '@/lib/artists'
import { useT, type TKey } from '@/lib/i18n'
import {
  artistMatchesQuery,
  buildKnownArtists,
  searchArtistsOnline,
  type ArtistOption,
} from '@/services/artistSearch'
import { artistSeedKey, fetchArtistSeedTracks } from '@/services/artistSeed'
import { useArtistOnboarding } from '@/store/artistOnboarding'
import { useLibrary } from '@/store/library'
import { useOnlineTracks } from '@/store/onlineTracks'
import { usePlayer } from '@/store/player'

/** Minimum number of artists a user should pick before the wave starts. */
export const MIN_ARTISTS = 3

type FilterTag = 'all' | StarterArtistTag

const FILTERS: readonly { id: FilterTag; labelKey: TKey }[] = [
  { id: 'all', labelKey: 'lang.all' },
  { id: 'uz', labelKey: 'lang.uz' },
  { id: 'ru', labelKey: 'lang.ru' },
  { id: 'global', labelKey: 'lang.global' },
]

/** How long typing must pause before a live artist search fires. */
const SEARCH_DEBOUNCE_MS = 250

const SKELETON_CARDS = [0, 1, 2, 3, 4, 5, 6, 7]

interface LiveResult {
  key: string
  artists: ArtistOption[]
  failed: boolean
  offline: boolean
}

function hashHue(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  return 140 + (hash % 50)
}

/** Distinct clean artist names from a list of tracks (collaborations are split). */
function namesFromTracks(tracks: readonly { artist: string }[]): string[] {
  const out: string[] = []
  for (const track of tracks) out.push(...parseArtists(track.artist))
  return out
}

/** Up to two clean initials for the monogram fallback (symbols and emoji are ignored). */
function monogram(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .map((word) => word.match(/\p{L}/u)?.[0] ?? '')
    .filter(Boolean)
  if (words.length === 0) return '?'
  return (words[0] + (words[1] ?? '')).toLocaleUpperCase()
}

/** Automatic portrait with a safe, clean gradient monogram fallback when no verified photo exists. */
function ArtistPortrait({ name, image }: { name: string; image?: string }) {
  const { candidates, reportError } = useArtistImage(name)
  const [failed, setFailed] = useState<readonly string[]>([])

  // Clean fallback chain: manual override → verified automatic sizes → live-search portrait.
  // Each URL is upgraded to a crisp resolution; Data Saver puts a moderate size first.
  const ordered = buildArtistPortraitCandidates([...candidates, image])
  const candidate = ordered.find((url) => !failed.includes(url)) ?? null

  if (candidate) {
    return (
      <img
        key={candidate}
        src={imageSrc(candidate)}
        alt=""
        draggable={false}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        sizes="(min-width: 1024px) 25vw, (min-width: 640px) 33vw, 50vw"
        onLoad={(event) => {
          if (isProxyFailure(event.currentTarget, candidate)) {
            setFailed((prev) => (prev.includes(candidate) ? prev : [...prev, candidate]))
            reportError(candidate)
          }
        }}
        onError={() => {
          setFailed((prev) => (prev.includes(candidate) ? prev : [...prev, candidate]))
          reportError(candidate)
        }}
        className="h-full w-full bg-raised-2 object-cover object-top transition-transform duration-500 ease-out group-hover:scale-[1.04] motion-reduce:transition-none"
      />
    )
  }

  const hue = hashHue(name)
  return (
    <span
      aria-hidden="true"
      className="grid h-full w-full place-items-center text-2xl font-semibold tracking-tight text-white/95"
      style={{
        backgroundImage: `linear-gradient(135deg, hsl(${hue} 46% 34%), hsl(${(hue + 38) % 360} 42% 16%))`,
      }}
    >
      {monogram(name)}
    </span>
  )
}

function ArtistCard({
  artist,
  selected,
  onToggle,
}: {
  artist: ArtistOption
  selected: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onToggle}
      className={`group relative flex h-full w-full flex-col overflow-hidden rounded-2xl border text-left transition-colors duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
        selected
          ? 'border-accent/80 bg-accent/10 shadow-[0_0_0_1px_var(--color-accent),0_14px_34px_-18px_var(--color-accent)]'
          : 'border-line bg-raised/70 hover:border-accent/40 hover:bg-raised'
      }`}
    >
      <span className="relative block aspect-[4/3] w-full shrink-0 overflow-hidden rounded-xl bg-raised-2">
        <ArtistPortrait name={artist.name} image={artist.image} />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-black/5 to-transparent"
        />
        <span
          aria-hidden="true"
          className={`absolute right-2 top-2 grid h-7 w-7 place-items-center rounded-full border transition-all duration-150 ${
            selected
              ? 'scale-100 border-accent bg-accent text-on-accent opacity-100'
              : 'scale-90 border-white/25 bg-black/30 text-transparent opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'
          }`}
        >
          <CheckIcon size={14} />
        </span>
      </span>
      <span className="flex min-h-11 w-full flex-1 items-center px-3 py-2.5">
        <span className={`block w-full truncate text-sm font-medium ${selected ? 'text-accent' : 'text-fg'}`}>
          {artist.name}
        </span>
      </span>
    </button>
  )
}

function languageChosen(): boolean {
  try {
    return window.localStorage.getItem('monolith_lang_chosen') === 'true'
  } catch {
    return false
  }
}

/**
 * First-run Artist Onboarding: new users with an empty library pick a few favorite artists before
 * the "+" add-music tour appears. The same modal can be reopened later from Home or Settings.
 * Search covers curated picks, artists from the user's library / saved tracks, and live online
 * artist lookup, all merged without duplicates.
 */
export function ArtistOnboarding() {
  const t = useT()
  const open = useArtistOnboarding((s) => s.open)
  const completed = useArtistOnboarding((s) => s.completed)
  const selected = useArtistOnboarding((s) => s.selected)
  const libraryTracks = useLibrary((s) => s.tracks)
  const libraryStatus = useLibrary((s) => s.status)
  const savedOnlineTracks = useOnlineTracks((s) => s.tracks)
  const tracksCount = libraryTracks.length

  const [query, setQuery] = useState('')
  const [debouncedSource, setDebouncedSource] = useState('')
  const [filter, setFilter] = useState<FilterTag>('all')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [live, setLive] = useState<LiveResult | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  const controllerRef = useRef<AbortController | null>(null)

  // First-run detection: empty library after loading, language picked, onboarding never handled.
  useEffect(() => {
    if (completed || open || tracksCount > 0) return
    if (libraryStatus === 'idle' || libraryStatus === 'loading') return
    if (!languageChosen()) return
    const timer = window.setTimeout(() => {
      const onboarding = useArtistOnboarding.getState()
      const library = useLibrary.getState()
      if (!onboarding.completed && !onboarding.open && library.tracks.length === 0) {
        onboarding.openOnboarding({ launch: false })
      }
    }, 700)
    return () => window.clearTimeout(timer)
  }, [completed, open, tracksCount, libraryStatus])

  // Clear a previous error / live result when the modal is reopened, without a synchronous setState.
  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      setError(null)
      setBusy(false)
      setQuery('')
      setDebouncedSource('')
      setFilter('all')
      setLive(null)
      setRetryKey(0)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => () => controllerRef.current?.abort(), [])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) useArtistOnboarding.getState().skipOnboarding()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, busy])

  const trimmedQuery = query.trim()

  // Debounce live lookups. An empty box derives an empty debounced query during render, so clearing
  // the search returns to the curated list at once without a synchronous state write.
  useEffect(() => {
    if (!trimmedQuery) return
    const timer = window.setTimeout(() => setDebouncedSource(trimmedQuery), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [trimmedQuery])
  const debouncedQuery = trimmedQuery ? debouncedSource : ''

  const requestKey = `${debouncedQuery.trim().toLocaleLowerCase()}:${retryKey}`

  useEffect(() => {
    const q = debouncedQuery.trim()
    if (!q) return
    const controller = new AbortController()
    let alive = true
    const key = `${q.toLocaleLowerCase()}:${retryKey}`
    searchArtistsOnline(q, controller.signal)
      .then((result) => {
        if (!alive || controller.signal.aborted) return
        setLive({ key, artists: result.artists, failed: result.failed, offline: result.offline })
      })
      .catch(() => {
        if (!alive || controller.signal.aborted) return
        setLive({ key, artists: [], failed: true, offline: false })
      })
    return () => {
      alive = false
      controller.abort()
    }
  }, [debouncedQuery, retryKey])

  const currentLive = live && live.key === requestKey ? live : null
  const searchActive = trimmedQuery.length > 0
  const pending = searchActive && trimmedQuery !== debouncedQuery
  const liveLoading = searchActive && (pending || !currentLive)
  const liveFailed = searchActive && !pending && currentLive?.failed === true
  const liveOffline = liveFailed && currentLive?.offline === true

  // Curated + local/known artists update instantly while typing; live results merge in after the debounce.
  const knownArtists = buildKnownArtists([...namesFromTracks(libraryTracks), ...namesFromTracks(savedOnlineTracks)])
  const localMatches = knownArtists.filter((artist) => {
    if (filter !== 'all' && artist.tag !== filter) return false
    return artistMatchesQuery(artist.name, trimmedQuery)
  })
  const visible = [...localMatches]
  if (searchActive && !pending && currentLive && !currentLive.failed) {
    const seen = new Set(localMatches.map((artist) => artistKey(artist.name)))
    for (const artist of currentLive.artists) {
      const key = artistKey(artist.name)
      if (!key || seen.has(key)) continue
      seen.add(key)
      visible.push(artist)
    }
  }

  const selectedSet = useMemo(() => new Set(selected), [selected])
  const canContinue = selected.length >= MIN_ARTISTS

  if (!open) return null

  const isSelected = (name: string) => {
    if (selectedSet.has(name)) return true
    const key = artistKey(name)
    return selected.some((item) => artistKey(item) === key)
  }

  const toggle = (name: string) => {
    if (busy) return
    setError(null)
    useArtistOnboarding.getState().toggleArtist(name)
  }

  const skip = () => {
    if (busy) return
    useArtistOnboarding.getState().skipOnboarding()
  }

  const onContinue = async () => {
    if (!canContinue || busy) return
    setError(null)
    setBusy(true)
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    try {
      const names = [...useArtistOnboarding.getState().selected]
      const tracks = await fetchArtistSeedTracks(names, controller.signal)
      if (controller.signal.aborted) return
      if (tracks.length === 0) {
        setError(t('onboarding.seedError'))
        return
      }
      const key = artistSeedKey(names)
      useArtistOnboarding.getState().completeOnboarding(names, tracks, key)
      usePlayer.getState().shufflePlay(tracks, { type: 'library' })
    } catch {
      if (!controller.signal.aborted) setError(t('onboarding.seedError'))
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null
        setBusy(false)
      }
    }
  }

  const retryLive = () => setRetryKey((value) => value + 1)

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="artist-onboarding-title"
      className="animate-fade fixed inset-0 z-[85] flex justify-center bg-base/95 backdrop-blur-xl sm:p-6"
    >
      <div className="relative flex h-full max-h-full w-full max-w-4xl flex-col overflow-hidden border-line bg-base shadow-[0_24px_80px_rgba(0,0,0,0.55)] sm:h-auto sm:max-h-full sm:rounded-3xl sm:border">
        {/* Header with soft emerald light, matching the app's dark/emerald feel. */}
        <div className="relative shrink-0 overflow-hidden border-b border-line px-5 pb-5 pt-5 sm:px-8 sm:pb-6 sm:pt-7">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-16 -top-24 h-64 w-64 rounded-full bg-emerald-500/20 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -left-20 bottom-0 h-44 w-44 rounded-full bg-accent/15 blur-3xl"
          />
          <div className="relative flex items-start justify-between gap-4">
            <div className="min-w-0">
              <p className="flex items-center gap-2 font-mono text-[10px] font-medium uppercase tracking-[0.22em] text-emerald-400">
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                {t('home.wave')}
              </p>
              <h2 id="artist-onboarding-title" className="mt-2 text-xl font-semibold text-fg sm:text-2xl">
                {t('onboarding.artistsTitle')}
              </h2>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-dim">{t('onboarding.artistsBody')}</p>
            </div>
            <button
              type="button"
              onClick={skip}
              disabled={busy}
              aria-label={t('action.close')}
              title={t('action.close')}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-line bg-raised/70 text-dim transition-colors hover:border-accent/40 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 disabled:opacity-40"
            >
              <CloseIcon size={16} />
            </button>
          </div>

          <div className="relative mt-5 flex flex-col gap-3 sm:flex-row sm:items-center">
            <label className="relative flex-1">
              <span className="sr-only">{t('onboarding.artistSearch')}</span>
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && query) {
                    event.stopPropagation()
                    setQuery('')
                  }
                }}
                placeholder={t('onboarding.artistSearch')}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                className="h-10 w-full rounded-full border border-line bg-raised/70 px-4 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/20"
              />
            </label>
            <div
              role="group"
              aria-label={t('onboarding.artistsTitle')}
              className="-mx-1 flex items-center gap-2 overflow-x-auto px-1 pb-0.5"
            >
              {FILTERS.map((item) => {
                const active = filter === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(item.id)}
                    className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                      active
                        ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-300'
                        : 'border-line bg-raised/60 text-dim hover:border-accent/40 hover:text-accent'
                    }`}
                  >
                    {t(item.labelKey)}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {/* Scrollable artist grid: curated/local matches first, live online matches merged in. */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5 sm:px-8">
          {searchActive && (liveLoading || liveFailed) && visible.length > 0 && (
            <div
              role="status"
              aria-live="polite"
              className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-raised/60 px-3 py-2 text-xs text-dim"
            >
              {liveLoading ? (
                <span className="inline-flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-dim/30 border-t-accent motion-reduce:animate-none"
                  />
                  {t('onboarding.searchingArtists')}
                </span>
              ) : (
                <>
                  <span>{liveOffline ? t('onboarding.searchOffline') : t('onboarding.searchError')}</span>
                  <button
                    type="button"
                    onClick={retryLive}
                    className="shrink-0 rounded-full border border-accent/50 bg-accent/15 px-3 py-1 font-medium text-accent transition-colors hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                  >
                    {t('onboarding.searchRetry')}
                  </button>
                </>
              )}
            </div>
          )}

          {visible.length > 0 ? (
            <ul className="grid grid-cols-2 items-stretch gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {visible.map((artist) => (
                <li key={artistKey(artist.name)} className="h-full">
                  <ArtistCard
                    artist={artist}
                    selected={isSelected(artist.name)}
                    onToggle={() => toggle(artist.name)}
                  />
                </li>
              ))}
            </ul>
          ) : liveLoading ? (
            <div role="status" aria-live="polite">
              <p className="sr-only">{t('onboarding.searchingArtists')}</p>
              <ul aria-hidden="true" className="grid grid-cols-2 items-stretch gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {SKELETON_CARDS.map((key) => (
                  <li key={key} className="overflow-hidden rounded-2xl border border-line bg-raised/60">
                    <span className="block aspect-[4/3] w-full animate-pulse bg-raised-2 motion-reduce:animate-none" />
                    <span className="flex min-h-11 items-center px-3 py-2.5">
                      <span className="block h-3.5 w-3/4 animate-pulse rounded-full bg-raised-2 motion-reduce:animate-none" />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : liveFailed ? (
            <div role="alert" className="mx-auto max-w-sm rounded-2xl border border-line bg-raised/70 p-5 text-center">
              <p className="text-sm font-medium text-fg">
                {liveOffline ? t('onboarding.searchOffline') : t('onboarding.searchError')}
              </p>
              <button
                type="button"
                onClick={retryLive}
                className="mt-4 h-9 rounded-full border border-accent/50 bg-accent/15 px-4 text-sm font-medium text-accent transition-colors hover:bg-accent/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
              >
                {t('onboarding.searchRetry')}
              </button>
            </div>
          ) : (
            <p className="py-10 text-center text-sm text-dim">{t('onboarding.noFilterResults')}</p>
          )}
        </div>

        {/* Sticky action bar: count, skip and the primary continue/start-wave button. */}
        <div className="shrink-0 border-t border-line bg-base/95 px-5 py-4 sm:px-8">
          {error && (
            <p role="alert" className="mb-3 rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-xs leading-relaxed text-amber-200">
              {error}
            </p>
          )}
          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-medium text-fg sm:text-sm">
                {canContinue
                  ? t('onboarding.selectedReady', { n: selected.length })
                  : t('onboarding.selectedCount', { n: selected.length, min: MIN_ARTISTS })}
              </p>
              <button
                type="button"
                onClick={skip}
                disabled={busy}
                className="mt-1 text-xs text-dim underline-offset-4 transition-colors hover:text-accent hover:underline disabled:opacity-40"
              >
                {t('onboarding.skip')}
              </button>
            </div>
            <button
              type="button"
              onClick={() => void onContinue()}
              disabled={!canContinue || busy}
              aria-busy={busy}
              className="inline-flex h-11 w-full shrink-0 items-center justify-center gap-2 rounded-full bg-accent px-6 text-sm font-semibold text-on-accent shadow-[0_12px_30px_-14px_var(--color-accent)] transition duration-150 hover:brightness-110 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
            >
              {busy ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-accent/30 border-t-on-accent motion-reduce:animate-none" />
              ) : (
                <ShuffleIcon size={16} className="shrink-0" />
              )}
              <span className="truncate">{busy ? t('onboarding.preparing') : t('onboarding.startWave')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
