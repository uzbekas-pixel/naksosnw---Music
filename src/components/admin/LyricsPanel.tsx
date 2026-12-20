import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { CheckIcon, CopyIcon } from '@/components/icons-extra'
import { SearchIcon } from '@/components/icons'
import { Artwork } from '@/components/player/Artwork'
import { artistHref } from '@/lib/artists'
import { useT } from '@/lib/i18n'
import {
  isMissingSchemaError,
  loadUserContent,
  searchProfiles,
  type AdminTrackRow,
} from '@/services/adminUsers'
import { formatOverrideError } from '@/services/globalOverrides'
import { buildLyricsAttempts, type LyricsLookupAttempt } from '@/services/lyrics'
import type { UserProfile } from '@/services/profiles'
import { normalize, useLibrary } from '@/store/library'
import type { Track } from '@/data/types'

const LIST_LIMIT = 200

const COPY_BUTTON =
  'hairline inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-raised/40 px-2.5 py-1.5 text-[11px] font-medium text-dim transition-colors hover:bg-raised-2 hover:text-accent disabled:opacity-50'

const SMALL_INPUT =
  'w-full rounded-md border border-line bg-base/50 px-2.5 py-1.5 text-xs text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:outline-none'

type LyricsScope = 'mine' | 'user'
type TrackSource = 'device' | 'online' | 'catalogue' | 'user'

interface LyricsRow {
  track: Track
  attempts: LyricsLookupAttempt[]
  main: LyricsLookupAttempt
  shareText: string
  haystack: string
  source: TrackSource
  owner: string
}

function pairText(attempt: LyricsLookupAttempt): string {
  return attempt.artist ? `${attempt.title} — ${attempt.artist}` : attempt.title
}

function userTrackToTrack(row: AdminTrackRow): Track {
  return {
    id: row.track_id,
    title: row.title ?? '',
    artist: row.artist ?? '',
    src: row.src ?? '',
    artwork: row.artwork ?? undefined,
    albumId: row.album_id ?? undefined,
    duration: row.duration ?? undefined,
    online: row.online,
  }
}

function buildRow(track: Track, source: TrackSource, owner: string, words: string[]): LyricsRow | null {
  const rawTitle = track.title ?? ''
  const rawArtist = track.artist ?? ''
  const attempts = buildLyricsAttempts(rawTitle, rawArtist)
  const main = attempts[0] ?? { title: rawTitle.trim(), artist: rawArtist.trim() }
  const haystack = normalize(
    [rawTitle, rawArtist, ...attempts.flatMap((a) => [a.title, a.artist])].join(' '),
  )
  if (words.length > 0 && !words.every((word) => haystack.includes(word))) return null
  return {
    track,
    attempts: attempts.length > 0 ? attempts : [main],
    main,
    shareText: pairText(main),
    haystack,
    source,
    owner,
  }
}

function CopyButton({
  text,
  copied,
  onCopy,
  label,
  ariaLabel,
}: {
  text: string
  copied: boolean
  onCopy: (text: string, key: string) => void
  label?: string
  ariaLabel?: string
}) {
  const t = useT()
  const key = text
  return (
    <button
      type="button"
      onClick={() => onCopy(text, key)}
      aria-label={ariaLabel ?? `${t('admin.lyrics.copy')}: ${text}`}
      className={COPY_BUTTON}
      title={text}
    >
      {copied ? <CheckIcon size={13} className="text-accent" /> : <CopyIcon size={13} />}
      {label ? <span>{copied ? t('admin.lyrics.copied') : label}</span> : null}
      {!label && copied ? <span className="sr-only">{t('admin.lyrics.copied')}</span> : null}
    </button>
  )
}

/**
 * Read-only reference of the exact title / artist spellings the lyrics lookup uses. An admin can
 * copy the spelling and send it to a user when lyrics do not appear for a track.
 * Tracks can come from the admin's own merged library (device, online or catalogue) or from any
 * user's saved cloud library, so a lyrics problem can be diagnosed on the user's own track data.
 */
export function LyricsPanel({ publish }: { publish: boolean }) {
  const t = useT()
  const tracks = useLibrary((s) => s.tracks)
  const localTracks = useLibrary((s) => s.localTracks)
  const onlineTracks = useLibrary((s) => s.onlineTracks)
  const remoteTracks = useLibrary((s) => s.remoteTracks)
  const [scope, setScope] = useState<LyricsScope>('mine')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [copied, setCopied] = useState('')

  // User-library scope
  const [userQuery, setUserQuery] = useState('')
  const [userResults, setUserResults] = useState<UserProfile[]>([])
  const [userSearching, setUserSearching] = useState(false)
  const [selectedUser, setSelectedUser] = useState<UserProfile | null>(null)
  const [userTracks, setUserTracks] = useState<AdminTrackRow[]>([])
  const [userLoading, setUserLoading] = useState(false)
  const [error, setError] = useState('')

  const localIds = useMemo(() => new Set(localTracks.map((track) => track.id)), [localTracks])
  const onlineIds = useMemo(() => new Set(onlineTracks.map((track) => track.id)), [onlineTracks])
  const remoteIds = useMemo(() => new Set(remoteTracks.map((track) => track.id)), [remoteTracks])

  // Search users for the user-library scope (only while that scope is open).
  useEffect(() => {
    if (!publish || scope !== 'user') return
    let cancelled = false
    const timer = window.setTimeout(() => {
      setUserSearching(true)
      searchProfiles(userQuery)
        .then((list) => {
          if (cancelled) return
          setUserResults(list)
          setUserSearching(false)
        })
        .catch((err) => {
          if (cancelled) return
          setError(
            isMissingSchemaError(err)
              ? t('admin.users.schemaMissing')
              : `${t('admin.lyrics.userLoadFailed')} ${formatOverrideError(err)}`,
          )
          setUserSearching(false)
        })
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [userQuery, scope, publish, t])

  // Load the picked user's saved tracks.
  useEffect(() => {
    if (!publish || !selectedUser) return
    let cancelled = false
    loadUserContent(selectedUser.id)
      .then((content) => {
        if (cancelled) return
        setUserTracks(content.tracks)
      })
      .catch((err) => {
        if (cancelled) return
        setError(
          isMissingSchemaError(err)
            ? t('admin.users.schemaMissing')
            : `${t('admin.lyrics.userLoadFailed')} ${formatOverrideError(err)}`,
        )
      })
      .finally(() => {
        if (!cancelled) setUserLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedUser, publish, t])

  const rows = useMemo<LyricsRow[]>(() => {
    const words = normalize(query).split(/\s+/).filter(Boolean)
    const list: LyricsRow[] = []
    if (scope === 'user') {
      if (!selectedUser) return []
      const owner = `@${selectedUser.username ?? '—'}`
      for (const row of userTracks) {
        const built = buildRow(userTrackToTrack(row), 'user', owner, words)
        if (built) list.push(built)
      }
    } else {
      // Every track the Admin Panel counts (catalogue, saved, imported and online), with its source.
      for (const track of tracks) {
        const source: TrackSource = localIds.has(track.id)
          ? 'device'
          : onlineIds.has(track.id)
            ? 'online'
            : remoteIds.has(track.id)
              ? 'catalogue'
              : 'catalogue'
        const built = buildRow(track, source, t('admin.lyrics.ownerMine'), words)
        if (built) list.push(built)
      }
    }
    list.sort(
      (a, b) =>
        a.track.title.localeCompare(b.track.title) || a.track.artist.localeCompare(b.track.artist),
    )
    return list.slice(0, LIST_LIMIT)
  }, [scope, tracks, userTracks, selectedUser, localIds, onlineIds, remoteIds, query, t])

  const selected = selectedId ? rows.find((row) => row.track.id === selectedId) : undefined

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(text)
      window.setTimeout(() => setCopied((current) => (current === text ? '' : current)), 2000)
    } catch (err) {
      console.warn('[admin] could not copy lyrics spelling', err)
    }
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const target = e.target as HTMLElement
    if (target.tagName === 'SELECT' || target.tagName === 'TEXTAREA') return
    if (rows.length === 0) return
    e.preventDefault()
    const ids = rows.map((row) => row.track.id)
    const idx = selectedId ? ids.indexOf(selectedId) : -1
    const next = idx < 0 ? (e.key === 'ArrowDown' ? 0 : ids.length - 1) : idx + (e.key === 'ArrowDown' ? 1 : -1)
    if (next < 0 || next >= ids.length) return
    setSelectedId(ids[next])
  }

  const sourceLabel = (source: TrackSource): string => {
    switch (source) {
      case 'device':
        return t('admin.lyrics.source.device')
      case 'online':
        return t('admin.lyrics.source.online')
      case 'catalogue':
        return t('admin.lyrics.source.catalogue')
      default:
        return t('admin.lyrics.source.user')
    }
  }

  const switchScope = (next: LyricsScope) => {
    if (next === scope) return
    setScope(next)
    setSelectedId(null)
    setError('')
  }

  return (
    <div className="space-y-4" onKeyDown={handleKeyDown}>
      <div className="hairline rounded-md bg-raised/40 px-4 py-3">
        <p className="text-sm font-medium text-fg">{t('admin.lyrics.title')}</p>
        <p className="mt-1 text-xs leading-relaxed text-dim">{t('admin.lyrics.hint')}</p>
      </div>

      <div className="hairline space-y-2 rounded-md bg-raised/40 px-4 py-3">
        <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">
          {t('admin.lyrics.scope')}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={scope === 'mine'}
            onClick={() => switchScope('mine')}
            className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
              scope === 'mine'
                ? 'bg-accent text-on-accent'
                : 'hairline bg-raised/40 text-dim hover:bg-raised-2 hover:text-fg'
            }`}
          >
            {t('admin.lyrics.scope.mine')}
          </button>
          <button
            type="button"
            aria-pressed={scope === 'user'}
            disabled={!publish}
            onClick={() => switchScope('user')}
            className={`rounded-full px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-40 ${
              scope === 'user'
                ? 'bg-accent text-on-accent'
                : 'hairline bg-raised/40 text-dim hover:bg-raised-2 hover:text-fg'
            }`}
          >
            {t('admin.lyrics.scope.user')}
          </button>
          {!publish && <span className="text-[11px] text-dim">{t('admin.lyrics.scope.localOnly')}</span>}
        </div>

        {scope === 'user' && publish && (
          <div className="space-y-2 pt-1">
            <div className="relative">
              <SearchIcon
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim"
              />
              <input
                type="search"
                value={userQuery}
                onChange={(e) => setUserQuery(e.target.value)}
                placeholder={t('admin.lyrics.userSearchPlaceholder')}
                aria-label={t('admin.lyrics.userSearchPlaceholder')}
                className={`${SMALL_INPUT} pl-8`}
              />
            </div>
            {userSearching && userResults.length === 0 ? (
              <p className="text-[11px] text-dim">{t('admin.users.searching')}</p>
            ) : userResults.length === 0 ? (
              <p className="text-[11px] text-dim">{t('admin.users.noResults')}</p>
            ) : (
              <ul className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                {userResults.map((profile) => {
                  const active = selectedUser?.id === profile.id
                  return (
                    <li key={profile.id}>
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setSelectedUser(profile)
                          setSelectedId(null)
                          setUserTracks([])
                          setUserLoading(true)
                          setError('')
                        }}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? 'bg-accent text-on-accent'
                            : 'hairline bg-raised/40 text-dim hover:bg-raised-2 hover:text-fg'
                        }`}
                      >
                        @{profile.username ?? '—'}
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
            {selectedUser && (
              <p className="text-[11px] text-dim">
                {t('admin.lyrics.userContext', {
                  user: `@${selectedUser.username ?? '—'}`,
                  n: userTracks.length,
                })}
              </p>
            )}
            {error && <p className="text-[11px] text-accent">{error}</p>}
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="min-w-0 space-y-3">
          <div className="relative">
            <SearchIcon
              size={16}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-dim"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('admin.searchLyrics')}
              aria-label={t('admin.searchLyrics')}
              className="w-full rounded-xl border border-line bg-base/50 px-3.5 py-3 pl-10 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none"
            />
          </div>
          <p className="hidden text-[11px] text-dim sm:block">{t('admin.keyboardHint')}</p>

          {scope === 'user' && !selectedUser ? (
            <div className="flex min-h-44 flex-col items-center justify-center gap-2 px-4 py-8 text-center">
              <p className="text-sm font-medium text-fg">{t('admin.lyrics.userPickTitle')}</p>
              <p className="max-w-xs text-xs leading-relaxed text-dim">{t('admin.lyrics.userPick')}</p>
            </div>
          ) : scope === 'user' && userLoading ? (
            <div className="flex min-h-44 items-center justify-center px-4 py-8 text-center">
              <p className="text-xs text-dim">{t('admin.lyrics.loading')}</p>
            </div>
          ) : rows.length === 0 ? (
            <div className="flex min-h-44 flex-col items-center justify-center gap-2 px-4 py-8 text-center">
              <p className="text-sm font-medium text-fg">
                {scope === 'user' && userTracks.length === 0
                  ? t('admin.lyrics.userEmpty')
                  : t('admin.lyrics.noResultsTitle')}
              </p>
              <p className="max-w-xs text-xs leading-relaxed text-dim">{t('admin.lyrics.noResultsBody')}</p>
            </div>
          ) : (
            <ul className="max-h-[60dvh] space-y-0.5 overflow-y-auto">
              {rows.map((row) => {
                const active = selectedId === row.track.id
                return (
                  <li
                    key={`${row.source}:${row.track.id}`}
                    className={`flex items-center gap-2 rounded-md px-1.5 py-1.5 transition-colors hover:bg-raised-2 ${
                      active ? 'bg-accent/[0.08]' : ''
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(row.track.id)}
                      data-selected={active || undefined}
                      aria-current={active || undefined}
                      className="flex min-w-0 flex-1 items-center gap-3 rounded-md px-1 py-1 text-left"
                    >
                      <Artwork track={row.track} className="h-10 w-10 shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-sm text-fg">{row.track.title}</span>
                          <span className="hairline shrink-0 rounded-full bg-raised/50 px-1.5 py-0.5 text-[9px] font-medium text-dim">
                            {sourceLabel(row.source)}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-dim">
                          {row.track.artist}
                          {row.source === 'user' ? ` · ${row.owner}` : ''}
                        </span>
                        <span className="mt-1 block truncate font-mono text-[11px] text-accent/90">
                          {row.main.title}
                          {row.main.artist ? ` — ${row.main.artist}` : ''}
                        </span>
                      </span>
                    </button>
                    <CopyButton
                      text={row.shareText}
                      copied={copied === row.shareText}
                      onCopy={(text) => void copy(text)}
                      label={t('admin.lyrics.copy')}
                      ariaLabel={t('admin.lyrics.copyRow', { title: row.track.title })}
                    />
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <aside className="hairline min-w-0 rounded-md bg-raised/40 p-4 sm:p-5 lg:sticky lg:top-4 lg:self-start">
          {selected ? (
            <div>
              <div className="flex items-start gap-4">
                <Artwork track={selected.track} className="h-20 w-20 shrink-0 sm:h-24 sm:w-24" />
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">
                    {t('admin.lyrics.lookup')}
                  </p>
                  <h2 className="mt-1 break-words text-lg font-semibold text-fg">{selected.main.title}</h2>
                  <Link
                    to={artistHref(selected.track.artist)}
                    className="mt-1 inline-block max-w-full truncate text-xs text-accent hover:underline"
                  >
                    {selected.main.artist || '—'}
                  </Link>
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() => void copy(selected.shareText)}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-accent px-3.5 py-2 text-xs font-medium text-on-accent transition-opacity hover:opacity-90"
                    >
                      {copied === selected.shareText ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                      {copied === selected.shareText
                        ? t('admin.lyrics.copied')
                        : t('admin.lyrics.copyLookup')}
                    </button>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-dim">
                      {t('admin.lyrics.copyHint')}
                    </p>
                  </div>
                </div>
              </div>

              <dl className="hairline mt-4 grid gap-3 rounded-md bg-base/30 p-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="font-mono text-[10px] uppercase tracking-wider text-dim">
                    {t('admin.lyrics.storedTitle')}
                  </dt>
                  <dd className="mt-1 break-words text-sm text-fg">{selected.track.title}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-mono text-[10px] uppercase tracking-wider text-dim">
                    {t('admin.lyrics.storedArtist')}
                  </dt>
                  <dd className="mt-1 break-words text-sm text-fg">{selected.track.artist || '—'}</dd>
                </div>
              </dl>

              <dl className="hairline mt-2 grid gap-3 rounded-md bg-base/30 p-3 sm:grid-cols-3">
                <div className="min-w-0">
                  <dt className="font-mono text-[10px] uppercase tracking-wider text-dim">
                    {t('admin.lyrics.context')}
                  </dt>
                  <dd className="mt-1 break-words text-xs text-fg">{sourceLabel(selected.source)}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-mono text-[10px] uppercase tracking-wider text-dim">
                    {t('admin.lyrics.owner')}
                  </dt>
                  <dd className="mt-1 break-words text-xs text-fg">{selected.owner}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="font-mono text-[10px] uppercase tracking-wider text-dim">
                    {t('admin.lyrics.trackId')}
                  </dt>
                  <dd className="mt-1 break-words font-mono text-[11px] text-fg">{selected.track.id}</dd>
                </div>
              </dl>

              <div className="mt-4 space-y-2">
                <p className="font-mono text-[10px] uppercase tracking-wider text-dim">
                  {t('admin.lyrics.queriesTitle')}
                </p>
                {selected.attempts.map((attempt, index) => {
                  const text = pairText(attempt)
                  const label =
                    index === 0
                      ? t('admin.lyrics.primary')
                      : t('admin.lyrics.fallback', { n: index })
                  return (
                    <div key={`${attempt.title}|${attempt.artist}|${index}`} className="hairline rounded-md bg-base/30 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] uppercase tracking-wider text-dim">{label}</span>
                        <CopyButton
                          text={text}
                          copied={copied === text}
                          onCopy={(value) => void copy(value)}
                          label={t('admin.lyrics.copy')}
                        />
                      </div>
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        <div className="min-w-0">
                          <p className="text-[10px] uppercase tracking-wider text-dim">
                            {t('admin.lyrics.lookupTitle')}
                          </p>
                          <p className="mt-0.5 break-words font-mono text-xs text-fg">{attempt.title}</p>
                        </div>
                        <div className="min-w-0">
                          <p className="text-[10px] uppercase tracking-wider text-dim">
                            {t('admin.lyrics.lookupArtist')}
                          </p>
                          <p className="mt-0.5 break-words font-mono text-xs text-fg">
                            {attempt.artist || '—'}
                          </p>
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          ) : (
            <div className="flex min-h-56 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
              <p className="text-sm font-medium text-fg">{t('admin.lyrics.select')}</p>
              <p className="mx-auto mt-1 max-w-xs text-xs leading-relaxed text-dim">
                {t('admin.lyrics.selectBody')}
              </p>
            </div>
          )}
        </aside>
      </div>
    </div>
  )
}
