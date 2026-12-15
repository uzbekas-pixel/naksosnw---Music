import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { NoteIcon, PauseIcon, PlayIcon, SearchIcon } from '@/components/icons'
import { ArrowUpRightIcon, PencilIcon, ResetIcon } from '@/components/icons-extra'
import { ArtistEditDialog } from '@/components/admin/ArtistEditDialog'
import { TrackEditDialog } from '@/components/admin/TrackEditDialog'
import { Artwork } from '@/components/player/Artwork'
import { useArtistAvatar } from '@/hooks/useArtistAvatar'
import { useAdminAccess } from '@/lib/adminAccess'
import { artistHref, artistKey, parseArtists, withImageVersion } from '@/lib/artists'
import { formatTime } from '@/lib/format'
import { tCount, useT } from '@/lib/i18n'
import { fetchLyrics, readCachedLyrics, readSubmittedLyrics } from '@/services/lyrics'
import { deleteArtistOverride } from '@/services/artistOverrides'
import {
  formatOverrideError,
  publishTrackOverride,
  refreshGlobalOverrides,
} from '@/services/globalOverrides'
import { readCachedArtistAvatar } from '@/services/artistImage'
import {
  onOverridesChange,
  readOverrides,
  replaceOverride,
  setGlobalTrackOverride,
} from '@/services/trackOverrides'
import { useArtistOverrides, type ArtistOverride } from '@/store/artistOverrides'
import { useOverrideStatus } from '@/store/overrideStatus'
import { useDurations } from '@/store/durations'
import { normalize, useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import type { QueueContext, Track } from '@/data/types'

/** Rows rendered per list; the search box narrows anything beyond that. */
const LIST_LIMIT = 200

const INPUT =
  'w-full rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none'

const SELECT =
  'hairline rounded-full bg-raised/40 py-1.5 pl-3 pr-2 text-xs text-fg transition-colors hover:bg-raised-2 focus:border-accent/60 focus:outline-none'

const PRIMARY_BUTTON =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-accent px-3.5 py-2 text-xs font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-50'

const GHOST_BUTTON =
  'hairline inline-flex items-center justify-center gap-2 rounded-xl bg-raised/40 px-3.5 py-2 text-xs font-medium text-fg transition-colors hover:bg-raised-2 disabled:opacity-50'

const RESET_BUTTON =
  'hairline inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium text-accent transition-colors hover:bg-accent/10 disabled:opacity-50'

type Tab = 'artists' | 'tracks'
type Filter = 'all' | 'modified' | 'missing'
type ArtistSort = 'az' | 'count' | 'recent'
type TrackSort = 'az' | 'duration' | 'recent'

interface ArtistEntry {
  name: string
  key: string
  displayName: string
  tracks: Track[]
  imageUrl?: string
  updatedAt?: number
  modified: boolean
  hasPhoto: boolean
}

function buildArtists(tracks: Track[], overrides: Record<string, ArtistOverride>): ArtistEntry[] {
  const map = new Map<string, ArtistEntry>()
  for (const track of tracks) {
    for (const name of parseArtists(track.artist)) {
      const key = artistKey(name)
      if (!key) continue
      let entry = map.get(key)
      if (!entry) {
        entry = { name, key, displayName: name, tracks: [], modified: false, hasPhoto: false }
        map.set(key, entry)
      }
      entry.tracks.push(track)
    }
  }
  for (const entry of map.values()) {
    const override = overrides[entry.key]
    entry.displayName = override?.displayName?.trim() || entry.name
    entry.imageUrl = override?.imageUrl
    entry.updatedAt = override?.updatedAt
    entry.modified = Boolean(override && (override.displayName || override.imageUrl || override.bio))
    entry.hasPhoto = Boolean(entry.imageUrl) || Boolean(readCachedArtistAvatar(entry.name))
  }
  return [...map.values()]
}

function trackHasArtwork(track: Track, albumsById: Record<string, { artwork?: string }>): boolean {
  const albumArt = track.albumId ? albumsById[track.albumId]?.artwork : undefined
  return Boolean(track.artwork ?? albumArt)
}

function trackOverrideTime(id: string): number {
  const { global, local } = readOverrides(id)
  return Math.max(global?.updatedAt ?? 0, local?.updatedAt ?? 0)
}

function useLyricsAvailability(track: Track | undefined): 'checking' | 'available' | 'missing' {
  const [resolved, setResolved] = useState<{ id: string; status: 'checking' | 'available' | 'missing' }>({
    id: '',
    status: 'checking',
  })

  const cached = track
    ? Boolean(readCachedLyrics(track.id) || readSubmittedLyrics(track.title, track.artist))
    : false

  useEffect(() => {
    if (!track || cached) return
    let cancelled = false
    void fetchLyrics({
      trackName: track.title,
      artistName: track.artist,
      duration: track.duration ?? 0,
      isShortPreview: track.isShortPreview,
    })
      .then((result) => {
        if (!cancelled) setResolved({ id: track.id, status: result ? 'available' : 'missing' })
      })
      .catch(() => {
        if (!cancelled) setResolved({ id: track.id, status: 'missing' })
      })
    return () => {
      cancelled = true
    }
  }, [track, cached])

  if (!track) return 'missing'
  if (cached) return 'available'
  return resolved.id === track.id ? resolved.status : 'checking'
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative">
      <SearchIcon size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-dim" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className={`${INPUT} pl-10`}
      />
    </div>
  )
}

/** Artist avatar: the override photo, else the resolved API photo, else a note glyph. */
function ArtistAvatar({
  name,
  imageUrl,
  version,
  className = 'h-9 w-9',
  iconSize = 14,
}: {
  name: string
  imageUrl?: string
  version?: number
  className?: string
  iconSize?: number
}) {
  const apiPhoto = useArtistAvatar(name)
  const photo = withImageVersion(imageUrl, version) || apiPhoto
  return (
    <span className={`grid shrink-0 place-items-center overflow-hidden rounded-full bg-raised-2 text-dim ${className}`}>
      {photo ? (
        <img src={photo} alt="" draggable={false} className="h-full w-full object-cover object-[center_20%]" />
      ) : (
        <NoteIcon size={iconSize} />
      )}
    </span>
  )
}

function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: 'accent' | 'neutral' | 'muted'
  children: ReactNode
}) {
  const cls =
    tone === 'accent'
      ? 'bg-accent/15 text-accent'
      : tone === 'muted'
        ? 'bg-raised-2 text-dim'
        : 'hairline bg-raised/40 text-dim'
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${cls}`}>
      {children}
    </span>
  )
}

function EditedBadge() {
  const t = useT()
  return <Badge tone="accent">{t('admin.edited')}</Badge>
}

function FilterPills({ value, onChange }: { value: Filter; onChange: (filter: Filter) => void }) {
  const t = useT()
  const items: { id: Filter; label: string }[] = [
    { id: 'all', label: t('admin.filter.all') },
    { id: 'modified', label: t('admin.filter.modified') },
    { id: 'missing', label: t('admin.filter.missingArt') },
  ]
  return (
    <div role="group" aria-label={t('admin.filter.label')} className="flex flex-wrap items-center gap-1.5">
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={value === item.id}
          onClick={() => onChange(item.id)}
          className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
            value === item.id
              ? 'bg-accent text-on-accent'
              : 'hairline bg-raised/40 text-dim hover:bg-raised-2 hover:text-fg'
          }`}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}

function SortSelect({
  value,
  onChange,
  options,
  label,
}: {
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  label: string
}) {
  return (
    <label className="flex items-center gap-2 text-[11px] text-dim">
      <span className="hidden font-mono uppercase tracking-wider sm:inline">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={SELECT}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

function ListButton({
  selected,
  onClick,
  children,
}: {
  selected: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        data-selected={selected || undefined}
        aria-current={selected || undefined}
        className={`flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-raised-2 ${
          selected ? 'bg-accent/[0.08]' : ''
        }`}
      >
        {children}
      </button>
    </li>
  )
}

function EmptyInspector({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex min-h-56 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
      <div className="grid h-12 w-12 place-items-center rounded-full bg-raised-2 text-dim">
        <NoteIcon size={22} />
      </div>
      <div>
        <p className="text-sm font-medium text-fg">{title}</p>
        <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-dim">{body}</p>
      </div>
    </div>
  )
}

function StatItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="font-mono text-[10px] uppercase tracking-wider text-dim">{label}</dt>
      <dd className="tnum mt-0.5 truncate text-base font-semibold text-fg">{value}</dd>
    </div>
  )
}

function ArtistTrackRow({
  track,
  index,
  tracks,
  context,
  onEdit,
}: {
  track: Track
  index: number
  tracks: Track[]
  context: QueueContext
  onEdit: (track: Track) => void
}) {
  const t = useT()
  const duration = useDurations((s) => s.bySrc[track.src]) ?? track.duration
  const isCurrent = usePlayer((s) => s.current?.id === track.id)
  const isPlaying = usePlayer((s) => s.current?.id === track.id && s.status === 'playing')
  const { global, local } = readOverrides(track.id)
  const modified = Boolean(global || local)

  const toggle = () => {
    const player = usePlayer.getState()
    if (isCurrent) player.togglePlay()
    else player.playQueue(tracks, index, context)
  }

  return (
    <li className="flex items-center gap-2 rounded-md px-1.5 py-1.5 transition-colors hover:bg-raised-2">
      <button
        type="button"
        onClick={toggle}
        aria-label={isPlaying ? t('action.pause') : t('admin.preview')}
        className={`grid h-7 w-7 shrink-0 place-items-center rounded-full transition-colors ${
          isCurrent ? 'bg-accent text-on-accent' : 'hairline text-dim hover:text-accent'
        }`}
      >
        {isPlaying ? <PauseIcon size={12} /> : <PlayIcon size={12} />}
      </button>
      <Artwork track={track} className="h-9 w-9 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-xs ${isCurrent ? 'text-accent' : 'text-fg'}`}>{track.title}</span>
        <span className="block truncate text-[11px] text-dim">{track.artist}</span>
      </span>
      {duration ? <span className="tnum shrink-0 font-mono text-[10px] text-dim">{formatTime(duration)}</span> : null}
      {modified && <EditedBadge />}
      <button
        type="button"
        onClick={() => onEdit(track)}
        aria-label={`${t('admin.editTrack')}: ${track.title}`}
        className="hairline flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[10px] text-dim transition-colors hover:text-accent"
      >
        <PencilIcon size={11} />
        {t('admin.edit')}
      </button>
    </li>
  )
}

function ArtistInspector({
  entry,
  publish,
  onEditArtist,
  onEditTrack,
}: {
  entry: ArtistEntry
  publish: boolean
  onEditArtist: (name: string) => void
  onEditTrack: (track: Track) => void
}) {
  const t = useT()
  const durations = useDurations((s) => s.bySrc)
  const [resetting, setResetting] = useState(false)
  const [error, setError] = useState('')

  const stats = useMemo(() => {
    let total = 0
    let library = 0
    let online = 0
    for (const track of entry.tracks) {
      total += durations[track.src] ?? track.duration ?? 0
      if (track.online) online += 1
      else library += 1
    }
    return { total, library, online }
  }, [entry.tracks, durations])

  const lengthLabel = (() => {
    if (stats.total <= 0) return '–'
    const mins = Math.round(stats.total / 60)
    const h = Math.floor(mins / 60)
    const m = mins % 60
    return h > 0 ? t('duration.hrMin', { h, m }) : t('duration.min', { n: m })
  })()

  const context: QueueContext = { type: 'artist', name: entry.name }

  const resetOverride = async () => {
    setResetting(true)
    setError('')
    try {
      if (publish) {
        await deleteArtistOverride(entry.key)
        useArtistOverrides.getState().setCloudOverride(entry.key, null)
      } else {
        useArtistOverrides.getState().setLocalOverride(entry.key, null)
      }
    } catch (err) {
      console.warn('[admin] could not reset artist', err)
      setError(`${t('admin.saveFailed')} ${formatOverrideError(err)}`)
    } finally {
      setResetting(false)
    }
  }

  return (
    <div>
      <div className="flex min-w-0 items-start gap-4">
        <ArtistAvatar
          name={entry.name}
          imageUrl={entry.imageUrl}
          version={entry.updatedAt}
          className="h-20 w-20 sm:h-24 sm:w-24"
          iconSize={28}
        />
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{t('artist.label')}</p>
          <h2 className="mt-0.5 truncate text-lg font-semibold text-fg sm:text-xl">{entry.displayName}</h2>
          {entry.displayName !== entry.name && <p className="truncate text-xs text-dim">{entry.name}</p>}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone={entry.modified ? 'accent' : 'neutral'}>
              {entry.modified ? t('admin.badge.modified') : t('admin.badge.default')}
            </Badge>
            <Badge tone={entry.hasPhoto ? 'neutral' : 'muted'}>
              {entry.hasPhoto ? t('admin.badge.hasPhoto') : t('admin.badge.noPhoto')}
            </Badge>
          </div>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => onEditArtist(entry.name)} className={PRIMARY_BUTTON}>
          <PencilIcon size={14} />
          {t('admin.editArtist')}
        </button>
        <Link to={artistHref(entry.name)} className={GHOST_BUTTON}>
          <ArrowUpRightIcon size={14} />
          {t('admin.openArtist')}
        </Link>
        {entry.modified && (
          <button type="button" onClick={() => void resetOverride()} disabled={resetting} className={RESET_BUTTON}>
            <ResetIcon size={14} />
            {resetting ? t('admin.resetting') : t('admin.resetOverride')}
          </button>
        )}
      </div>
      {error && <p className="mt-2 text-xs text-accent">{error}</p>}

      <section className="mt-5" aria-label={t('artist.stats.title')}>
        <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{t('artist.stats.title')}</h3>
        <dl className="hairline grid grid-cols-2 gap-x-4 gap-y-3 rounded-md bg-base/30 p-3 sm:grid-cols-4">
          <StatItem label={t('artist.stats.tracks')} value={String(entry.tracks.length)} />
          <StatItem label={t('artist.stats.length')} value={lengthLabel} />
          <StatItem label={t('artist.stats.library')} value={String(stats.library)} />
          <StatItem label={t('artist.stats.online')} value={String(stats.online)} />
        </dl>
      </section>

      <section className="mt-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{t('admin.artistTracks')}</h3>
          <span className="tnum font-mono text-[10px] text-dim">{tCount('count.track', entry.tracks.length)}</span>
        </div>
        {entry.tracks.length === 0 ? (
          <p className="rounded-md bg-base/30 px-3 py-4 text-xs text-dim">{t('admin.noArtistTracks')}</p>
        ) : (
          <ul className="hairline max-h-[36dvh] space-y-0.5 overflow-y-auto rounded-md bg-base/30 p-1.5">
            {entry.tracks.map((track, index) => (
              <ArtistTrackRow
                key={track.id}
                track={track}
                index={index}
                tracks={entry.tracks}
                context={context}
                onEdit={onEditTrack}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function TrackInspector({
  track,
  publish,
  onEdit,
}: {
  track: Track
  publish: boolean
  onEdit: (track: Track) => void
}) {
  const t = useT()
  const duration = useDurations((s) => s.bySrc[track.src]) ?? track.duration
  const isCurrent = usePlayer((s) => s.current?.id === track.id)
  const isPlaying = usePlayer((s) => s.current?.id === track.id && s.status === 'playing')
  const lyrics = useLyricsAvailability(track)
  const { global, local } = readOverrides(track.id)
  const modified = Boolean(global || local)
  const [resetting, setResetting] = useState(false)
  const [error, setError] = useState('')

  const source = track.local ? t('admin.source.local') : track.online ? t('admin.source.online') : t('admin.source.library')
  const lyricsLabel =
    lyrics === 'available'
      ? t('admin.lyrics.available')
      : lyrics === 'missing'
        ? t('admin.lyrics.missing')
        : t('admin.lyrics.checking')

  const togglePlay = () => {
    const player = usePlayer.getState()
    if (isCurrent) player.togglePlay()
    else player.playQueue([track], 0, { type: 'library' })
  }

  const resetOverride = async () => {
    setResetting(true)
    setError('')
    try {
      if (publish) {
        await publishTrackOverride(track.id, null)
        setGlobalTrackOverride(track.id, null)
      } else {
        replaceOverride(track.id, null)
      }
    } catch (err) {
      console.warn('[admin] could not reset track', err)
      setError(`${t('admin.saveFailed')} ${formatOverrideError(err)}`)
    } finally {
      setResetting(false)
    }
  }

  return (
    <div>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <Artwork track={track} className="h-28 w-28 shrink-0 sm:h-32 sm:w-32" />
        <div className="min-w-0 flex-1">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{t('admin.tab.tracks')}</p>
          <h2 className="mt-1 break-words text-lg font-semibold text-fg">{track.title}</h2>
          <Link to={artistHref(track.artist)} className="mt-1 inline-block max-w-full truncate text-xs text-accent hover:underline">
            {track.artist}
          </Link>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Badge tone={modified ? 'accent' : 'neutral'}>
              {modified ? t('admin.badge.modified') : t('admin.badge.default')}
            </Badge>
            <Badge>{source}</Badge>
            <Badge tone={lyrics === 'available' ? 'neutral' : 'muted'}>{lyricsLabel}</Badge>
          </div>
        </div>
      </div>

      <dl className="hairline mt-4 grid grid-cols-2 gap-3 rounded-md bg-base/30 p-3 sm:grid-cols-3">
        <StatItem label={t('admin.field.duration')} value={duration ? formatTime(duration) : '–:––'} />
        <StatItem label={t('admin.field.source')} value={source} />
        <StatItem label={t('admin.field.lyrics')} value={lyricsLabel} />
      </dl>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="button" onClick={togglePlay} className={PRIMARY_BUTTON}>
          {isPlaying ? <PauseIcon size={14} /> : <PlayIcon size={14} />}
          {isPlaying ? t('action.pause') : t('admin.preview')}
        </button>
        <button type="button" onClick={() => onEdit(track)} className={GHOST_BUTTON}>
          <PencilIcon size={14} />
          {t('admin.editTrack')}
        </button>
        {modified && (
          <button type="button" onClick={() => void resetOverride()} disabled={resetting} className={RESET_BUTTON}>
            <ResetIcon size={14} />
            {resetting ? t('admin.resetting') : t('admin.resetOverride')}
          </button>
        )}
      </div>
      {error && <p className="mt-2 text-xs text-accent">{error}</p>}
    </div>
  )
}

function ArtistsPanel({ publish }: { publish: boolean }) {
  const t = useT()
  const tracks = useLibrary((s) => s.tracks)
  const overrides = useArtistOverrides((s) => s.artistOverrides)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<ArtistSort>('az')
  const [selected, setSelected] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [editingTrack, setEditingTrack] = useState<Track | null>(null)
  const listRef = useRef<HTMLUListElement>(null)

  const artists = useMemo(() => buildArtists(tracks, overrides), [tracks, overrides])

  const visible = useMemo(() => {
    const q = normalize(query)
    let list = artists.filter((entry) =>
      q ? normalize(`${entry.name} ${entry.displayName}`).includes(q) : true,
    )
    if (filter === 'modified') list = list.filter((entry) => entry.modified)
    if (filter === 'missing') list = list.filter((entry) => !entry.hasPhoto)
    list = [...list].sort((a, b) => {
      if (sort === 'count') return b.tracks.length - a.tracks.length || a.displayName.localeCompare(b.displayName)
      if (sort === 'recent') return (b.updatedAt ?? 0) - (a.updatedAt ?? 0) || a.displayName.localeCompare(b.displayName)
      return a.displayName.localeCompare(b.displayName)
    })
    return list
  }, [artists, query, filter, sort])

  const shown = visible.slice(0, LIST_LIMIT)

  // Artists that only appear in online search are not in the library: let the typed name be edited.
  const typed = query.trim()
  const typedKey = artistKey(typed)
  const typedIsNew =
    !!typedKey &&
    !artists.some(
      (entry) => entry.key === typedKey || artistKey(overrides[entry.key]?.displayName ?? '') === typedKey,
    )

  const selectedEntry = useMemo<ArtistEntry | undefined>(() => {
    if (!selected) return undefined
    const key = artistKey(selected)
    const found = artists.find((entry) => entry.key === key)
    if (found) return found
    const override = overrides[key]
    return {
      name: selected,
      key,
      displayName: override?.displayName?.trim() || selected,
      tracks: [],
      imageUrl: override?.imageUrl,
      updatedAt: override?.updatedAt,
      modified: Boolean(override && (override.displayName || override.imageUrl || override.bio)),
      hasPhoto: Boolean(override?.imageUrl) || Boolean(readCachedArtistAvatar(selected)),
    }
  }, [selected, artists, overrides])

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const target = e.target as HTMLElement
    if (target.tagName === 'SELECT' || target.tagName === 'TEXTAREA') return
    if (shown.length === 0) return
    e.preventDefault()
    const names = shown.map((entry) => entry.name)
    const idx = selected ? names.indexOf(selected) : -1
    const next = idx < 0 ? (e.key === 'ArrowDown' ? 0 : names.length - 1) : idx + (e.key === 'ArrowDown' ? 1 : -1)
    if (next < 0 || next >= names.length) return
    setSelected(names[next])
  }

  const filterEmpty = shown.length === 0 && !typedIsNew

  return (
    <div className="space-y-4" onKeyDown={handleKeyDown}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="min-w-0 space-y-3">
          <SearchBox value={query} onChange={setQuery} placeholder={t('admin.searchArtists')} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FilterPills value={filter} onChange={setFilter} />
            <SortSelect
              value={sort}
              onChange={(value) => setSort(value as ArtistSort)}
              label={t('admin.sort.label')}
              options={[
                { value: 'az', label: t('admin.sort.az') },
                { value: 'count', label: t('admin.sort.count') },
                { value: 'recent', label: t('admin.sort.recent') },
              ]}
            />
          </div>
          <p className="hidden text-[11px] text-dim sm:block">{t('admin.keyboardHint')}</p>

          {typedIsNew && (
            <ul>
              <ListButton selected={selected === typed} onClick={() => setSelected(typed)}>
                <ArtistAvatar name={typed} imageUrl={overrides[artistKey(typed)]?.imageUrl} />
                <span className="min-w-0 flex-1 truncate text-sm text-fg">
                  {t('admin.editArtist')}: {typed}
                </span>
              </ListButton>
            </ul>
          )}
          {filterEmpty ? (
            <p className="py-6 text-sm text-dim">{t('admin.noResults')}</p>
          ) : (
            <ul ref={listRef} className="max-h-[60dvh] space-y-0.5 overflow-y-auto">
              {shown.map((entry) => (
                <ListButton key={entry.key} selected={selected === entry.name} onClick={() => setSelected(entry.name)}>
                  <ArtistAvatar name={entry.name} imageUrl={entry.imageUrl} version={entry.updatedAt} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-fg">{entry.displayName}</span>
                    <span className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-dim">
                      <span className="tnum">{tCount('count.track', entry.tracks.length)}</span>
                      <span className={entry.hasPhoto ? 'text-dim/70' : 'text-accent/90'}>
                        {entry.hasPhoto ? t('admin.badge.hasPhoto') : t('admin.badge.noPhoto')}
                      </span>
                    </span>
                  </span>
                  {entry.modified && <EditedBadge />}
                </ListButton>
              ))}
            </ul>
          )}
        </div>

        <aside className="hairline min-w-0 rounded-md bg-raised/40 p-4 sm:p-5 lg:sticky lg:top-4 lg:self-start">
          {filterEmpty ? (
            <EmptyInspector title={t('admin.empty.filterTitle')} body={t('admin.empty.filterBody')} />
          ) : selectedEntry ? (
            <ArtistInspector
              key={selectedEntry.key}
              entry={selectedEntry}
              publish={publish}
              onEditArtist={setEditing}
              onEditTrack={setEditingTrack}
            />
          ) : (
            <EmptyInspector title={t('admin.selectArtist')} body={t('admin.empty.selectArtistBody')} />
          )}
        </aside>
      </div>

      {editing !== null && (
        <ArtistEditDialog key={`${editing}|${publish}`} open artistName={editing} onClose={() => setEditing(null)} />
      )}
      {editingTrack && (
        <TrackEditDialog key={`${editingTrack.id}|${publish}`} track={editingTrack} onClose={() => setEditingTrack(null)} />
      )}
    </div>
  )
}

function TracksPanel({ publish }: { publish: boolean }) {
  const t = useT()
  const tracks = useLibrary((s) => s.tracks)
  const index = useLibrary((s) => s.searchIndex)
  const albumsById = useLibrary((s) => s.albumsById)
  const durations = useDurations((s) => s.bySrc)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<TrackSort>('az')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  // Overrides live outside React; bump a counter so the list follows every save.
  const [revision, setRevision] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)
  useEffect(() => onOverridesChange(() => setRevision((n) => n + 1)), [])

  // Only catalogue (library.json) tracks are managed: imported and saved-from-search tracks are
  // each listener's own copies, edited from their track menu.
  const manageable = useMemo(() => tracks.filter((track) => !track.local && !track.online), [tracks])

  // Recomputed on every render (`revision` bumps after each override save) so the
  // non-reactive override reads stay fresh.
  const visible = (() => {
    const words = query.split(/\s+/).map(normalize).filter(Boolean)
    let list = words.length
      ? manageable.filter((track) => words.every((w) => (index[track.id] ?? '').includes(w)))
      : manageable
    if (filter === 'modified') {
      list = list.filter((track) => {
        const { global, local } = readOverrides(track.id)
        return Boolean(global || local)
      })
    }
    if (filter === 'missing') list = list.filter((track) => !trackHasArtwork(track, albumsById))
    list = [...list].sort((a, b) => {
      if (sort === 'duration') {
        const da = durations[a.src] ?? a.duration ?? 0
        const db = durations[b.src] ?? b.duration ?? 0
        return db - da || a.title.localeCompare(b.title)
      }
      if (sort === 'recent') {
        return trackOverrideTime(b.id) - trackOverrideTime(a.id) || a.title.localeCompare(b.title)
      }
      return a.title.localeCompare(b.title)
    })
    return list.slice(0, LIST_LIMIT)
  })()

  const selected = selectedId ? manageable.find((track) => track.id === selectedId) : undefined
  const editing = editingId ? manageable.find((track) => track.id === editingId) : undefined
  const filterEmpty = visible.length === 0

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[data-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selectedId])

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const target = e.target as HTMLElement
    if (target.tagName === 'SELECT' || target.tagName === 'TEXTAREA') return
    if (visible.length === 0) return
    e.preventDefault()
    const ids = visible.map((track) => track.id)
    const idx = selectedId ? ids.indexOf(selectedId) : -1
    const next = idx < 0 ? (e.key === 'ArrowDown' ? 0 : ids.length - 1) : idx + (e.key === 'ArrowDown' ? 1 : -1)
    if (next < 0 || next >= ids.length) return
    setSelectedId(ids[next])
  }

  return (
    <div className="space-y-4" onKeyDown={handleKeyDown}>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="min-w-0 space-y-3">
          <SearchBox value={query} onChange={setQuery} placeholder={t('admin.searchTracks')} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FilterPills value={filter} onChange={setFilter} />
            <SortSelect
              value={sort}
              onChange={(value) => setSort(value as TrackSort)}
              label={t('admin.sort.label')}
              options={[
                { value: 'az', label: t('admin.sort.az') },
                { value: 'duration', label: t('admin.sort.duration') },
                { value: 'recent', label: t('admin.sort.recent') },
              ]}
            />
          </div>
          <p className="hidden text-[11px] text-dim sm:block">{t('admin.keyboardHint')}</p>

          {filterEmpty ? (
            <p className="py-6 text-sm text-dim">{t('admin.noResults')}</p>
          ) : (
            <ul ref={listRef} className="max-h-[60dvh] space-y-0.5 overflow-y-auto" data-revision={revision}>
              {visible.map((track) => {
                const { global, local } = readOverrides(track.id)
                const modified = Boolean(global || local)
                const duration = durations[track.src] ?? track.duration
                const hasArt = trackHasArtwork(track, albumsById)
                return (
                  <ListButton
                    key={track.id}
                    selected={selectedId === track.id}
                    onClick={() => setSelectedId(track.id)}
                  >
                    <Artwork track={track} className="h-9 w-9 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-fg">{track.title}</span>
                      <span className="mt-0.5 flex min-w-0 items-center gap-2 font-mono text-[11px] text-dim">
                        <span className="truncate">{track.artist}</span>
                        {duration ? <span className="tnum shrink-0">{formatTime(duration)}</span> : null}
                        {!hasArt && <span className="shrink-0 text-accent/90">{t('admin.badge.noArtwork')}</span>}
                      </span>
                    </span>
                    {modified && <EditedBadge />}
                  </ListButton>
                )
              })}
            </ul>
          )}
        </div>

        <aside className="hairline min-w-0 rounded-md bg-raised/40 p-4 sm:p-5 lg:sticky lg:top-4 lg:self-start">
          {filterEmpty ? (
            <EmptyInspector title={t('admin.empty.filterTitle')} body={t('admin.empty.filterBody')} />
          ) : selected ? (
            <TrackInspector key={selected.id} track={selected} publish={publish} onEdit={(track) => setEditingId(track.id)} />
          ) : (
            <EmptyInspector title={t('admin.selectTrack')} body={t('admin.empty.selectTrackBody')} />
          )}
        </aside>
      </div>

      {editing && (
        <TrackEditDialog key={`${editing.id}|${publish}`} track={editing} onClose={() => setEditingId(null)} />
      )}
    </div>
  )
}

/** The Admin Panel at `/admin`. Reached only through `AdminRoute`, which enforces access. */
export function AdminView() {
  const t = useT()
  const { canPublish } = useAdminAccess()
  const [tab, setTab] = useState<Tab>('artists')
  const tracks = useLibrary((s) => s.tracks)
  const albumsById = useLibrary((s) => s.albumsById)
  const artistOverrides = useArtistOverrides((s) => s.artistOverrides)
  const overrideError = useOverrideStatus((s) => s.error)
  const overrideLoading = useOverrideStatus((s) => s.loading)

  const artists = useMemo(() => buildArtists(tracks, artistOverrides), [tracks, artistOverrides])

  const summary = useMemo(() => {
    let modifiedTracks = 0
    let missingTracks = 0
    for (const track of tracks) {
      const { global, local } = readOverrides(track.id)
      if (global || local) modifiedTracks += 1
      if (!trackHasArtwork(track, albumsById)) missingTracks += 1
    }
    const modifiedArtists = artists.filter((entry) => entry.modified).length
    const missingArtists = artists.filter((entry) => !entry.hasPhoto).length
    return {
      artists: artists.length,
      tracks: tracks.length,
      overrides: modifiedArtists + modifiedTracks,
      missing: missingArtists + missingTracks,
    }
  }, [tracks, albumsById, artists])

  const tabs: { id: Tab; label: string }[] = [
    { id: 'artists', label: t('admin.tab.artists') },
    { id: 'tracks', label: t('admin.tab.tracks') },
  ]

  const metrics: { label: string; value: number; alert?: boolean }[] = [
    { label: t('admin.stat.artists'), value: summary.artists },
    { label: t('admin.stat.tracks'), value: summary.tracks },
    { label: t('admin.stat.overrides'), value: summary.overrides, alert: summary.overrides > 0 },
    { label: t('admin.stat.missingArt'), value: summary.missing, alert: summary.missing > 0 },
  ]

  return (
    <section className="space-y-5 pb-10 pt-5">
      <header>
        <h1 className="text-2xl font-semibold text-fg">{t('admin.title')}</h1>
        <p className="mt-1 text-sm text-dim">{t('admin.subtitle')}</p>
      </header>

      <div className="hairline overflow-hidden rounded-md bg-raised/40">
        <div className="flex items-start gap-3 border-b border-line p-4">
          <span
            className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${
              canPublish ? 'bg-accent shadow-[0_0_10px_var(--color-accent)]' : 'bg-dim/70'
            }`}
          />
          <div className="min-w-0">
            <span
              className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                canPublish ? 'bg-accent text-on-accent' : 'hairline bg-raised text-dim'
              }`}
            >
              {canPublish ? t('admin.sync.cloud') : t('admin.sync.local')}
            </span>
            <p className="mt-1.5 text-xs leading-relaxed text-dim">
              {canPublish ? t('admin.publishMode') : t('admin.localMode')}
            </p>
          </div>
        </div>
        {overrideError && (
          <div
            role="alert"
            className="flex flex-col gap-3 border-b border-line bg-accent/10 px-4 py-3 sm:flex-row sm:items-start sm:justify-between"
          >
            <div className="min-w-0">
              <p className="text-xs font-semibold text-accent">{t('admin.cloudError')}</p>
              <p className="mt-1 text-[11px] leading-relaxed text-dim">{t('admin.cloudErrorHint')}</p>
              <p className="mt-1 whitespace-pre-wrap break-words font-mono text-[10px] leading-relaxed text-fg/80">
                {overrideError}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void refreshGlobalOverrides()}
              disabled={overrideLoading}
              className={`${GHOST_BUTTON} shrink-0`}
            >
              {overrideLoading ? t('admin.syncing') : t('admin.retryLoad')}
            </button>
          </div>
        )}
        <dl className="grid grid-cols-2 gap-px bg-line sm:grid-cols-4">
          {metrics.map((metric) => (
            <div key={metric.label} className="bg-raised/60 px-4 py-3">
              <dt className="font-mono text-[10px] uppercase tracking-wider text-dim">{metric.label}</dt>
              <dd className={`tnum mt-1 text-xl font-semibold ${metric.alert ? 'text-accent' : 'text-fg'}`}>
                {metric.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      <div role="tablist" aria-label={t('admin.title')} className="hairline inline-flex rounded-full bg-raised/40 p-1">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => setTab(item.id)}
            className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
              tab === item.id ? 'bg-accent text-on-accent' : 'text-dim hover:text-fg'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'artists' ? <ArtistsPanel publish={canPublish} /> : <TracksPanel publish={canPublish} />}
    </section>
  )
}
