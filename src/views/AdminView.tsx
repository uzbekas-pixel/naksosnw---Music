import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { SearchIcon } from '@/components/icons'
import { BackIcon, PencilIcon } from '@/components/icons-extra'
import { ArtistEditDialog } from '@/components/admin/ArtistEditDialog'
import { TrackEditDialog } from '@/components/admin/TrackEditDialog'
import { Artwork } from '@/components/player/Artwork'
import type { Track } from '@/data/types'
import { artistKey, parseArtists, withImageVersion } from '@/lib/artists'
import { tCount, useT } from '@/lib/i18n'
import { searchOnline } from '@/services/discovery'
import { isCloudEnabled } from '@/lib/supabase'
import { useAdmin } from '@/store/admin'
import { useAuth } from '@/store/auth'
import { useLibrary } from '@/store/library'

/** How many rows a section renders at once — the directory can hold hundreds of artists/tracks. */
const PAGE = 60

/** Wait for the admin to stop typing before hitting the online search APIs. */
const SEARCH_DEBOUNCE_MS = 400

type Mode = 'local' | 'online'
type OnlineStatus = 'idle' | 'loading' | 'ready'

/** Stable empty result list, so the hook never returns a fresh array on every render. */
const NO_TRACKS: Track[] = []

/** A quiet card, matching the settings surface, that groups one management section. */
function Panel({ children }: { children: React.ReactNode }) {
  return <div className="hairline overflow-hidden rounded-md bg-raised/40">{children}</div>
}

/** A monogram stand-in for an artist without a shared portrait — no external lookups on this page. */
function Monogram({ name }: { name: string }) {
  const letter = name.trim().charAt(0).toUpperCase() || '?'
  return (
    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line bg-raised-2 text-sm font-medium text-dim">
      {letter}
    </span>
  )
}

function SearchField({
  value,
  onChange,
  placeholder,
}: {
  value: string
  onChange: (next: string) => void
  placeholder: string
}) {
  return (
    <label className="flex items-center gap-2 rounded-xl border border-line bg-base/50 px-3.5 py-2.5">
      <SearchIcon size={15} className="shrink-0 text-dim" />
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full bg-transparent text-sm text-fg placeholder:text-dim focus:outline-none"
      />
    </label>
  )
}

/** Local / Online switch, so each section manages saved rows and internet-wide rows separately. */
function ModeTabs({ mode, onChange }: { mode: Mode; onChange: (next: Mode) => void }) {
  const t = useT()
  const tabs: { id: Mode; label: string }[] = [
    { id: 'local', label: t('admin.localTab') },
    { id: 'online', label: t('admin.onlineTab') },
  ]
  return (
    <div className="inline-flex rounded-lg border border-line bg-base/40 p-0.5">
      {tabs.map((tab) => {
        const active = tab.id === mode
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            aria-pressed={active}
            className={`rounded-md px-3.5 py-2 text-xs font-medium transition-colors sm:px-3 sm:py-1.5 ${
              active ? 'bg-accent/15 text-accent' : 'text-dim hover:text-fg'
            }`}
          >
            {tab.label}
          </button>
        )
      })}
    </div>
  )
}

function EditButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-line px-3 py-2 text-xs font-medium text-dim transition-colors hover:border-accent/50 hover:text-accent sm:px-2.5 sm:py-1.5"
    >
      <PencilIcon size={13} />
      {label}
    </button>
  )
}

/** Debounce a free-text query into an online track search, discarding superseded responses. */
function useOnlineTracks(mode: Mode, query: string): { results: Track[]; status: OnlineStatus } {
  const term = query.trim()
  const active = mode === 'online' && term.length >= 2
  const [settled, setSettled] = useState<{ term: string; results: Track[] }>({ term: '', results: [] })

  useEffect(() => {
    if (!active) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      searchOnline(term, 20)
        .then((tracks) => {
          if (!cancelled) setSettled({ term, results: tracks })
        })
        .catch(() => {
          if (!cancelled) setSettled({ term, results: [] })
        })
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [active, term])

  if (!active) return { results: NO_TRACKS, status: 'idle' }
  if (settled.term === term) return { results: settled.results, status: 'ready' }
  return { results: NO_TRACKS, status: 'loading' }
}

/**
 * Local-only Admin Panel.
 *
 * Reachable at `/admin` and only rendered when `@/lib/adminAccess` authorises the visitor — a local
 * development host, or an opted-in deployment whose signed-in account matches the admin allowlist.
 * Everyone else is redirected home by the route guard, and no user-facing navigation links here.
 *
 * Centralises the global edits: artist portraits / display names / biographies and per-track
 * metadata / visibility, each shared with every user through Supabase (with cache-busting). Both
 * sections can also search the internet — so an artist or track that is not in the admin's own
 * library yet can still be edited globally.
 */
export function AdminView() {
  const t = useT()
  const tracks = useLibrary((s) => s.tracks)
  const overrides = useAdmin((s) => s.artistOverrides)
  const trackEdits = useAdmin((s) => s.trackOverrides)
  const userId = useAuth((s) => s.userId)
  const email = useAuth((s) => s.email)

  const [artistMode, setArtistMode] = useState<Mode>('local')
  const [trackMode, setTrackMode] = useState<Mode>('local')
  const [artistQuery, setArtistQuery] = useState('')
  const [trackQuery, setTrackQuery] = useState('')
  const [onlineArtistQuery, setOnlineArtistQuery] = useState('')
  const [onlineTrackQuery, setOnlineTrackQuery] = useState('')
  const [editingArtist, setEditingArtist] = useState<string | null>(null)
  const [editingTrack, setEditingTrack] = useState<Track | null>(null)

  // Artist directory: every name credited on a saved track, plus any artist that already carries an
  // override (so a stale edit can still be reviewed and reset). Keyed by the canonical `artistKey`.
  const artists = useMemo(() => {
    const map = new Map<string, { key: string; name: string; count: number }>()
    for (const track of tracks) {
      for (const name of parseArtists(track.artist)) {
        const key = artistKey(name)
        if (!key) continue
        const entry = map.get(key)
        if (entry) entry.count += 1
        else map.set(key, { key, name, count: 1 })
      }
    }
    for (const [key, override] of Object.entries(overrides)) {
      if (!map.has(key)) map.set(key, { key, name: override.displayName ?? key, count: 0 })
    }
    return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  }, [tracks, overrides])

  const artistTerm = artistQuery.trim().toLowerCase()
  const visibleArtists = useMemo(() => {
    const list = artistTerm
      ? artists.filter((a) => a.name.toLowerCase().includes(artistTerm) || a.key.includes(artistTerm))
      : artists
    return list.slice(0, PAGE)
  }, [artists, artistTerm])

  const trackTerm = trackQuery.trim().toLowerCase()
  const visibleTracks = useMemo(() => {
    const list = trackTerm
      ? tracks.filter(
          (track) =>
            track.title.toLowerCase().includes(trackTerm) || track.artist.toLowerCase().includes(trackTerm),
        )
      : tracks
    return list.slice(0, PAGE)
  }, [tracks, trackTerm])

  // Online search results, shared by both sections' "Online" mode.
  const onlineArtistSearch = useOnlineTracks(artistMode, onlineArtistQuery)
  const onlineTrackSearch = useOnlineTracks(trackMode, onlineTrackQuery)

  // Distinct artist names credited across the online results.
  const onlineArtists = useMemo(() => {
    const names: string[] = []
    const seen = new Set<string>()
    for (const track of onlineArtistSearch.results) {
      for (const name of parseArtists(track.artist)) {
        const key = artistKey(name)
        if (!key || seen.has(key)) continue
        seen.add(key)
        names.push(name)
      }
    }
    return names.slice(0, PAGE)
  }, [onlineArtistSearch.results])

  const onlineArtistName = onlineArtistQuery.trim()

  // Where edits can actually be published. Without cloud auth the writes still apply locally, so the
  // panel warns instead of silently pretending the change is shared.
  const cloudNotice = !isCloudEnabled
    ? t('admin.localOnlyNotice')
    : !userId
      ? t('admin.signInNotice')
      : null

  return (
    <section className="mx-auto max-w-2xl space-y-8 pb-6 pt-4">
      <div className="flex items-center gap-3">
        <Link to="/" aria-label={t('settings.back')} className="text-dim transition-colors hover:text-fg">
          <BackIcon size={18} />
        </Link>
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-fg">{t('admin.title')}</h1>
          <p className="mt-0.5 truncate text-xs text-dim">
            {email ? t('admin.signedInAs', { email }) : t('admin.subtitle')}
          </p>
        </div>
      </div>

      {cloudNotice && (
        <p className="hairline rounded-md bg-raised/40 px-4 py-3 text-xs leading-relaxed text-dim">{cloudNotice}</p>
      )}

      {/* Artists */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 items-baseline gap-3">
            <h2 className="text-sm font-medium uppercase tracking-wider text-dim">{t('admin.artists')}</h2>
            <span className="tnum font-mono text-[11px] text-dim">{String(artists.length)}</span>
          </div>
          <ModeTabs mode={artistMode} onChange={setArtistMode} />
        </div>

        {artistMode === 'local' ? (
          <>
            <SearchField value={artistQuery} onChange={setArtistQuery} placeholder={t('admin.searchArtists')} />
            {visibleArtists.length === 0 ? (
              <Panel>
                <p className="px-4 py-6 text-sm text-dim">{t('admin.noResults')}</p>
              </Panel>
            ) : (
              <Panel>
                <ul className="divide-y divide-line">
                  {visibleArtists.map((artist) => {
                    const override = overrides[artist.key]
                    const photo = withImageVersion(override?.imageUrl, override?.updatedAt)
                    return (
                      <li key={artist.key} className="flex items-center gap-3 px-4 py-3">
                        {photo ? (
                          <img
                            src={photo}
                            alt=""
                            draggable={false}
                            className="h-11 w-11 shrink-0 rounded-full object-cover object-[center_20%]"
                          />
                        ) : (
                          <Monogram name={artist.name} />
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm text-fg">
                            {override?.displayName ?? artist.name}
                          </span>
                          <span className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-dim">
                            <span className="tnum">{tCount('count.track', artist.count)}</span>
                            {override && (
                              <span className="uppercase tracking-wider text-accent/80">
                                {t('admin.customised')}
                              </span>
                            )}
                          </span>
                        </span>
                        <EditButton label={t('admin.edit')} onClick={() => setEditingArtist(artist.name)} />
                      </li>
                    )
                  })}
                </ul>
              </Panel>
            )}
          </>
        ) : (
          <>
            <SearchField
              value={onlineArtistQuery}
              onChange={setOnlineArtistQuery}
              placeholder={t('admin.searchArtistsOnline')}
            />
            <p className="text-xs leading-relaxed text-dim">{t('admin.onlineHint')}</p>
            {onlineArtistSearch.status === 'loading' && (
              <p className="px-1 text-xs text-dim">{t('admin.searching')}</p>
            )}

            {/* Any name the admin typed can be turned into an override — even one the search did
                not return — so a brand-new artist can be given a global portrait / bio. */}
            {onlineArtistName.length >= 2 && (
              <Panel>
                <div className="flex items-center gap-3 px-4 py-3">
                  <Monogram name={onlineArtistName} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-fg">{onlineArtistName}</span>
                    <span className="block font-mono text-[11px] text-dim">{t('admin.typeToCreate')}</span>
                  </span>
                  <EditButton
                    label={t('admin.createOverride')}
                    onClick={() => setEditingArtist(onlineArtistName)}
                  />
                </div>
              </Panel>
            )}

            {onlineArtists.length > 0 &&
              (onlineArtistSearch.status === 'ready' || onlineArtistSearch.status === 'loading') && (
                <Panel>
                  <ul className="divide-y divide-line">
                    {onlineArtists.map((name) => {
                      const key = artistKey(name)
                      const override = overrides[key]
                      const photo = withImageVersion(override?.imageUrl, override?.updatedAt)
                      return (
                        <li key={key} className="flex items-center gap-3 px-4 py-3">
                          {photo ? (
                            <img
                              src={photo}
                              alt=""
                              draggable={false}
                              className="h-11 w-11 shrink-0 rounded-full object-cover object-[center_20%]"
                            />
                          ) : (
                            <Monogram name={name} />
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm text-fg">{override?.displayName ?? name}</span>
                            {override && (
                              <span className="mt-0.5 block font-mono text-[11px] uppercase tracking-wider text-accent/80">
                                {t('admin.customised')}
                              </span>
                            )}
                          </span>
                          <EditButton label={t('admin.edit')} onClick={() => setEditingArtist(name)} />
                        </li>
                      )
                    })}
                  </ul>
                </Panel>
              )}

            {onlineArtistSearch.status === 'ready' && onlineArtists.length === 0 && onlineArtistName.length < 2 && (
              <Panel>
                <p className="px-4 py-6 text-sm text-dim">{t('admin.noResults')}</p>
              </Panel>
            )}
          </>
        )}
      </div>

      {/* Tracks */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex min-w-0 items-baseline gap-3">
            <h2 className="text-sm font-medium uppercase tracking-wider text-dim">{t('admin.tracks')}</h2>
            <span className="tnum font-mono text-[11px] text-dim">{String(tracks.length)}</span>
          </div>
          <ModeTabs mode={trackMode} onChange={setTrackMode} />
        </div>

        {trackMode === 'local' ? (
          <>
            <SearchField value={trackQuery} onChange={setTrackQuery} placeholder={t('admin.searchTracks')} />
            {visibleTracks.length === 0 ? (
              <Panel>
                <p className="px-4 py-6 text-sm text-dim">{t('admin.noResults')}</p>
              </Panel>
            ) : (
              <Panel>
                <ul className="divide-y divide-line">
                  {visibleTracks.map((track) => {
                    const edit = trackEdits[track.id]
                    return (
                      <li key={track.id} className="flex items-center gap-3 px-4 py-3">
                        <Artwork track={track} className="h-11 w-11 shrink-0" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm text-fg">{track.title}</span>
                          <span className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-dim">
                            <span className="truncate">{track.artist}</span>
                            {edit?.hidden && (
                              <span className="uppercase tracking-wider text-accent/80">{t('admin.hidden')}</span>
                            )}
                            {edit?.featured && (
                              <span className="uppercase tracking-wider text-accent/80">{t('admin.featured')}</span>
                            )}
                            {edit && !edit.hidden && !edit.featured && (
                              <span className="uppercase tracking-wider text-accent/80">{t('admin.customised')}</span>
                            )}
                          </span>
                        </span>
                        <EditButton label={t('admin.edit')} onClick={() => setEditingTrack(track)} />
                      </li>
                    )
                  })}
                </ul>
              </Panel>
            )}
          </>
        ) : (
          <>
            <SearchField
              value={onlineTrackQuery}
              onChange={setOnlineTrackQuery}
              placeholder={t('admin.searchTracksOnline')}
            />
            <p className="text-xs leading-relaxed text-dim">{t('admin.onlineHint')}</p>
            {onlineTrackSearch.status === 'loading' && (
              <p className="px-1 text-xs text-dim">{t('admin.searching')}</p>
            )}
            {onlineTrackSearch.results.length > 0 ? (
              <Panel>
                <ul className="divide-y divide-line">
                  {onlineTrackSearch.results.map((track) => {
                    const edit = trackEdits[track.id]
                    return (
                      <li key={track.id} className="flex items-center gap-3 px-4 py-3">
                        <Artwork track={track} className="h-11 w-11 shrink-0" />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm text-fg">{edit?.title ?? track.title}</span>
                          <span className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-dim">
                            <span className="truncate">{edit?.artist ?? track.artist}</span>
                            {edit && (
                              <span className="uppercase tracking-wider text-accent/80">
                                {t('admin.customised')}
                              </span>
                            )}
                          </span>
                        </span>
                        <EditButton label={t('admin.edit')} onClick={() => setEditingTrack(track)} />
                      </li>
                    )
                  })}
                </ul>
              </Panel>
            ) : (
              onlineTrackSearch.status === 'ready' &&
              onlineTrackQuery.trim().length >= 2 && (
                <Panel>
                  <p className="px-4 py-6 text-sm text-dim">{t('admin.noResults')}</p>
                </Panel>
              )
            )}
          </>
        )}
      </div>

      {editingArtist !== null && (
        <ArtistEditDialog
          key={editingArtist}
          open
          artistName={editingArtist}
          onClose={() => setEditingArtist(null)}
        />
      )}
      {editingTrack !== null && (
        <TrackEditDialog key={editingTrack.id} track={editingTrack} onClose={() => setEditingTrack(null)} />
      )}
    </section>
  )
}
