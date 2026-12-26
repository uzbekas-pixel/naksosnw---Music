import { useMemo } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { BackIcon } from '@/components/icons-extra'
import { ListIcon, PauseIcon, PlayIcon } from '@/components/icons'
import { Artwork } from '@/components/player/Artwork'
import { EmptyState } from '@/components/tracklist/EmptyState'
import type { QueueContext } from '@/data/types'
import { useT } from '@/lib/i18n'
import { formatTime } from '@/lib/format'
import { navigateBack } from '@/lib/nav'
import { useHistory, type HistoryEntry } from '@/store/history'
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

  const groups = useMemo<HistoryGroup[]>(() => {
    if (entries.length === 0) return []
    const dayFormatter = new Intl.DateTimeFormat(language, {
      day: 'numeric',
      month: 'long',
    })
    const out: HistoryGroup[] = []
    const byKey = new Map<string, HistoryGroup>()
    // Entries are oldest first; walk backwards so the newest play appears first in each day.
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]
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
  }, [entries, language])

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
            <h2 className="break-words text-2xl font-semibold tracking-tight text-fg sm:text-3xl">{t('history.title')}</h2>
            <p className="mt-1 text-xs leading-relaxed text-dim sm:text-sm">{t('home.historyHint')}</p>
          </div>
        </div>
        {entries.length > 0 && (
          <button
            type="button"
            onClick={clearHistory}
            className="shrink-0 rounded-full border border-line/80 bg-raised/60 px-3 py-1.5 text-xs text-dim transition-colors duration-150 hover:border-accent/40 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 focus-visible:ring-offset-2 focus-visible:ring-offset-bg motion-reduce:transition-none"
          >
            {t('search.history.clear')}
          </button>
        )}
      </div>

      {groups.length === 0 ? (
        <EmptyState title={t('history.empty.title')} body={t('history.empty.body')} />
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
      )}
    </section>
  )
}
