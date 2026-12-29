import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { BackIcon } from '@/components/icons-extra'
import { ListIcon, NoteIcon, PauseIcon, PlayIcon } from '@/components/icons'
import { Artwork } from '@/components/player/Artwork'
import { EmptyState } from '@/components/tracklist/EmptyState'
import type { QueueContext, Track } from '@/data/types'
import { useT } from '@/lib/i18n'
import { formatTime } from '@/lib/format'
import { navigateBack } from '@/lib/nav'
import { getDiscoveryEntries, subscribeDiscoveryJournal, type DiscoveryEntry } from '@/services/discoveryJournal'
import { getTrackNote, subscribeTrackNotes } from '@/services/trackNotes'
import { useHistory, type HistoryEntry } from '@/store/history'
import { useLibrary } from '@/store/library'
import { usePlayer } from '@/store/player'
import { useSettings } from '@/store/settings'

const HISTORY_CONTEXT: QueueContext = { type: 'library' }

function dayKey(timestamp: number): string {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`
}

interface HistoryGroup {
  key: string
  label: string
  items: HistoryEntry[]
}

/**
 * Dedicated Listening History view: every played track grouped by the local calendar date it was
 * played, newest date first and newest play first inside each day. Cover art, title, artist and
 * play time use the app's obsidian/charcoal surfaces; the cover button toggles play/pause in one tap.
 */
export function HistoryView() {
  const t = useT()
  const navigate = useNavigate()
  const location = useLocation()
  const language = useSettings((s) => s.language)
  const entries = useHistory((s) => s.entries)
  const clearHistory = useHistory((s) => s.clear)
  const currentId = usePlayer((s) => s.current?.id ?? null)
  const playing = usePlayer((s) => s.status === 'playing')
  const libraryById = useLibrary((s) => s.tracksById)
  const [tab, setTab] = useState<'history' | 'journal'>('history')
  const [onlyNotes, setOnlyNotes] = useState(false)
  // A tick state re-renders the view after a note/journal change; the lists are computed below.
  const [, setNotesTick] = useState(0)
  const [, setJournalTick] = useState(0)
  useEffect(() => subscribeTrackNotes(() => setNotesTick((value) => value + 1)), [])
  useEffect(() => subscribeDiscoveryJournal(() => setJournalTick((value) => value + 1)), [])

  const filteredEntries = onlyNotes ? entries.filter((entry) => getTrackNote(entry.track) !== null) : entries

  const groups = useMemo<HistoryGroup[]>(() => {
    if (filteredEntries.length === 0) return []
    const dayFormatter = new Intl.DateTimeFormat(language, {
      day: 'numeric',
      month: 'long',
    })
    const out: HistoryGroup[] = []
    const byKey = new Map<string, HistoryGroup>()
    // Entries are oldest first; walk backwards so the newest play appears first in each day.
    for (let i = filteredEntries.length - 1; i >= 0; i--) {
      const entry = filteredEntries[i]
      const key = dayKey(entry.playedAt)
      let group = byKey.get(key)
      if (!group) {
        group = { key, label: dayFormatter.format(new Date(entry.playedAt)), items: [] }
        byKey.set(key, group)
        out.push(group)
      }
      group.items.push(entry)
    }
    return out
  }, [filteredEntries, language])

  const journalGroups = (() => {
    const list = getDiscoveryEntries().slice().sort((a, b) => b.firstLikedOrHeardAt - a.firstLikedOrHeardAt)
    if (list.length === 0) return []
    const monthFormatter = new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric' })
    const out: { key: string; label: string; entries: DiscoveryEntry[] }[] = []
    const byKey = new Map<string, { key: string; label: string; entries: DiscoveryEntry[] }>()
    for (const entry of list) {
      const date = new Date(entry.firstLikedOrHeardAt)
      const key = `${date.getFullYear()}-${date.getMonth()}`
      let group = byKey.get(key)
      if (!group) {
        group = { key, label: monthFormatter.format(date), entries: [] }
        byKey.set(key, group)
        out.push(group)
      }
      group.entries.push(entry)
    }
    return out
  })()

  const clockFormatter = useMemo(
    () => new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }),
    [language],
  )

  const goBack = () => navigateBack(navigate, location, '/')

  return (
    <section className="pt-5 pb-4">
      <button
        type="button"
        onClick={goBack}
        className="inline-flex items-center gap-2 rounded-md text-sm text-dim transition-colors duration-150 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transition-none"
      >
        <BackIcon size={16} />
        {t('action.back')}
      </button>

      <div className="mt-5 flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden="true"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-accent/20 bg-accent/10 text-accent"
          >
            <ListIcon size={19} />
          </span>
          <div className="min-w-0">
            <h2 className="break-words text-2xl font-semibold tracking-tight text-fg sm:text-3xl">
              {tab === 'history' ? t('history.title') : t('journal.title')}
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-dim sm:text-sm">
              {tab === 'history' ? t('home.historyHint') : t('journal.hint')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tab === 'history' && entries.length > 0 && (
            <button
              type="button"
              aria-pressed={onlyNotes}
              onClick={() => setOnlyNotes((value) => !value)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transition-none ${
                onlyNotes
                  ? 'border-accent/60 bg-accent/10 text-accent'
                  : 'border-line/80 bg-raised/60 text-dim hover:border-accent/40 hover:text-fg'
              }`}
            >
              <NoteIcon size={13} />
              {t('note.withNotes')}
            </button>
          )}
          {tab === 'history' && entries.length > 0 && (
            <button
              type="button"
              onClick={clearHistory}
              className="shrink-0 rounded-full border border-line/80 bg-raised/60 px-3 py-1.5 text-xs text-dim transition-colors duration-150 hover:border-accent/40 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transition-none"
            >
              {t('search.history.clear')}
            </button>
          )}
        </div>
      </div>

      <div role="tablist" aria-label={t('history.title')} className="mt-5 inline-flex max-w-full rounded-full border border-line/80 bg-raised/50 p-0.5">
        {(['history', 'journal'] as const).map((option) => {
          const active = tab === option
          const label =
            option === 'history'
              ? t('journal.history')
              : `${t('journal.title')}${journalGroups.length > 0 ? ` (${getDiscoveryEntries().length})` : ''}`
          return (
            <button
              key={option}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(option)}
              className={`min-w-0 truncate rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors motion-reduce:transition-none ${
                active ? 'bg-fg/[0.1] text-fg' : 'text-dim hover:text-fg'
              }`}
            >
              {label}
            </button>
          )
        })}
      </div>

      {tab === 'journal' && journalGroups.length === 0 && (
        <EmptyState title={t('journal.empty.title')} body={t('journal.empty.body')} />
      )}

      {tab === 'journal' && journalGroups.length > 0 && (
        <div className="mt-7 space-y-8">
          {journalGroups.map((group) => {
            const groupTracks: Track[] = group.entries.map((entry) => libraryById[entry.trackId] ?? entry.track)
            return (
              <section key={group.key} aria-label={group.label}>
                <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-fg">
                  <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                  <span className="min-w-0 break-words">
                    {t('journal.monthCount', { month: group.label, n: group.entries.length })}
                  </span>
                </h3>
                <ul className="mt-3 space-y-1.5">
                  {group.entries.map((entry, index) => {
                    const track = groupTracks[index]
                    const isCurrent = currentId === track.id
                    const showPause = isCurrent && playing
                    const toggle = () => {
                      const player = usePlayer.getState()
                      if (player.current?.id === track.id) player.togglePlay()
                      else player.playQueue(groupTracks, index, HISTORY_CONTEXT)
                    }
                    return (
                      <li key={`${entry.trackId}-${entry.firstLikedOrHeardAt}`}>
                        <div
                          className={`group flex min-w-0 items-center gap-3 rounded-xl border p-2.5 transition-[border-color,background-color] duration-150 motion-reduce:transition-none ${
                            isCurrent
                              ? 'border-accent/50 bg-accent/[0.06]'
                              : 'border-line/70 bg-raised/55 hover:border-accent/35 hover:bg-raised-2/70'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={toggle}
                            aria-label={`${showPause ? t('action.pause') : t('action.play')}: ${track.title} — ${track.artist}`}
                            className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                          >
                            <Artwork track={track} className="h-full w-full" />
                            <span
                              aria-hidden="true"
                              className={`absolute inset-0 grid place-items-center rounded-lg bg-black/45 transition-opacity duration-150 motion-reduce:transition-none ${
                                isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                              }`}
                            >
                              {showPause ? <PauseIcon size={17} className="text-accent" /> : <PlayIcon size={17} className="text-white" />}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={toggle}
                            className="min-w-0 flex-1 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
                          >
                            <span className={`block truncate text-sm font-medium ${isCurrent ? 'text-accent' : 'text-fg'}`}>
                              {entry.title}
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-dim">{entry.artist}</span>
                          </button>
                          <span className="tnum shrink-0 text-right font-mono text-[11px] text-dim/80">
                            {new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short' }).format(
                              new Date(entry.firstLikedOrHeardAt),
                            )}
                          </span>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </div>
      )}

      {tab === 'history' && (groups.length === 0 ? (
        <EmptyState
          title={onlyNotes ? t('note.none') : t('history.empty.title')}
          body={onlyNotes ? t('note.placeholder') : t('history.empty.body')}
        />
      ) : (
        <div className="mt-7 space-y-8">
          {groups.map((group) => {
            const groupTracks = group.items.map((entry) => entry.track)
            return (
              <section key={group.key} aria-label={group.label}>
                <h3 className="flex items-center gap-2 text-sm font-semibold text-fg">
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" />
                  {group.label}
                </h3>
                <ul className="mt-3 space-y-1.5">
                  {group.items.map((entry, index) => {
                    const track = entry.track
                    const isCurrent = currentId === track.id
                    const showPause = isCurrent && playing
                    const actionLabel = showPause ? t('action.pause') : t('action.play')
                    const toggle = () => {
                      const player = usePlayer.getState()
                      if (player.current?.id === track.id) player.togglePlay()
                      else player.playQueue(groupTracks, index, HISTORY_CONTEXT)
                    }
                    return (
                      <li key={`${track.id}-${entry.playedAt}-${index}`}>
                        <div
                          title={`${track.title} — ${track.artist}`}
                          className={`group flex min-w-0 items-center gap-3 rounded-xl border p-2.5 transition-[border-color,background-color] duration-150 motion-reduce:transition-none ${
                            isCurrent
                              ? 'border-accent/50 bg-accent/[0.06]'
                              : 'border-line/70 bg-raised/55 hover:border-accent/35 hover:bg-raised-2/70'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={toggle}
                            aria-label={`${actionLabel}: ${track.title} — ${track.artist}`}
                            title={`${actionLabel}: ${track.title} — ${track.artist}`}
                            className="relative h-12 w-12 shrink-0 overflow-hidden rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
                          >
                            <Artwork track={track} className="h-full w-full" />
                            <span
                              aria-hidden="true"
                              className={`absolute inset-0 grid place-items-center rounded-lg bg-black/45 transition-opacity duration-150 motion-reduce:transition-none ${
                                isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                              }`}
                            >
                              {showPause ? (
                                <PauseIcon size={17} className="text-accent" />
                              ) : (
                                <PlayIcon size={17} className="text-white" />
                              )}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={toggle}
                            aria-label={`${actionLabel}: ${track.title} — ${track.artist}`}
                            title={`${actionLabel}: ${track.title} — ${track.artist}`}
                            className="min-w-0 flex-1 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
                          >
                            <span className={`block truncate text-sm font-medium ${isCurrent ? 'text-accent' : 'text-fg'}`}>
                              {track.title}
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-dim">{track.artist}</span>
                          </button>

                          <span className="tnum shrink-0 text-right font-mono text-[11px] leading-tight text-dim/80">
                            <span className="block">{clockFormatter.format(new Date(entry.playedAt))}</span>
                            {track.duration ? (
                              <span className="mt-0.5 block text-[10px] text-dim/60">{formatTime(track.duration)}</span>
                            ) : null}
                          </span>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </div>
      ))}
    </section>
  )
}
