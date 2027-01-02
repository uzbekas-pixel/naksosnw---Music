import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CloseIcon, PlayIcon, SearchIcon } from '@/components/icons'
import { CheckIcon, PlusIcon } from '@/components/icons-extra'
import { Artwork } from '@/components/player/Artwork'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useExitPresence } from '@/hooks/useExitPresence'
import { useT } from '@/lib/i18n'
import { searchTracks } from '@/services/discovery'
import type { Track } from '@/data/types'
import { usePlayer } from '@/store/player'

interface GroupQueueDialogProps {
  canControl: boolean
  onClose: () => void
}

/**
 * Upcoming queue plus track search for group listening. Users can see which tracks come next,
 * search the catalogue, play a track now or add it to the queue. Controls follow the group
 * playback permission.
 */
export function GroupQueueDialog({ canControl, onClose }: GroupQueueDialogProps) {
  const t = useT()
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const { closing, requestClose } = useExitPresence(onClose)
  useDialogFocus(true, dialogRef)

  const queue = usePlayer((state) => state.queue)
  const current = usePlayer((state) => state.current)

  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Track[]>([])
  const [loading, setLoading] = useState(false)
  const [searchFailed, setSearchFailed] = useState(false)
  const [addedId, setAddedId] = useState<string | null>(null)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [requestClose])

  const changeQuery = (value: string) => {
    setQuery(value)
    setSearchFailed(false)
    if (!value.trim()) {
      setResults([])
      setLoading(false)
    } else {
      setLoading(true)
    }
  }

  useEffect(() => {
    const q = query.trim()
    if (!q) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      searchTracks(q, 12, controller.signal)
        .then((list) => {
          if (controller.signal.aborted) return
          setResults(list)
        })
        .catch(() => {
          if (controller.signal.aborted) return
          setResults([])
          setSearchFailed(true)
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false)
        })
    }, 300)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [query])

  useEffect(() => {
    if (addedId === null) return
    const timer = window.setTimeout(() => setAddedId(null), 1600)
    return () => window.clearTimeout(timer)
  }, [addedId])

  const currentIndex = useMemo(() => {
    if (!current) return -1
    return queue.findIndex((item) => item.id === current.id)
  }, [current, queue])

  const upcoming = useMemo(
    () => (currentIndex >= 0 ? queue.slice(currentIndex + 1) : queue),
    [currentIndex, queue],
  )

  const playNow = (list: Track[], index: number) => {
    if (!canControl) return
    usePlayer.getState().playQueue(list, index, { type: 'library' })
    requestClose()
  }

  const addToQueue = (track: Track) => {
    if (!canControl) return
    usePlayer.getState().addToQueue(track)
    setAddedId(track.id)
  }

  return createPortal(
    <div
      ref={dialogRef}
      className="stage-backdrop fixed inset-0 z-[130] flex items-end justify-center p-2 sm:items-center sm:p-4"
      data-closing={closing ? 'true' : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="stage-shell flex max-h-[min(86dvh,720px)] w-full min-w-0 max-w-lg flex-col overflow-hidden rounded-3xl text-fg"
      >
        <header className="flex min-w-0 shrink-0 items-center justify-between gap-2 border-b border-line/60 px-4 py-3.5">
          <h2 id={titleId} className="min-w-0 truncate text-sm font-semibold tracking-tight text-fg">
            {t('chat.groups.queueTitle')}
          </h2>
          <button
            type="button"
            onClick={() => requestClose()}
            disabled={closing}
            aria-label={t('action.close')}
            title={t('action.close')}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-fg/[0.07] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 sm:h-9 sm:w-9"
          >
            <CloseIcon size={17} />
          </button>
        </header>

        <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 py-3.5">
          <div className="relative min-w-0">
            <SearchIcon size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim" />
            <input
              autoFocus
              value={query}
              onChange={(event) => changeQuery(event.target.value)}
              placeholder={t('chat.groups.queueSearchPlaceholder')}
              aria-label={t('chat.groups.queueSearchPlaceholder')}
              maxLength={80}
              className="h-11 w-full min-w-0 rounded-full border border-line/70 bg-base/50 pl-9 pr-3 text-base text-fg placeholder:text-dim focus:border-accent/60 focus:outline-none sm:text-xs"
            />
          </div>

          {!canControl && (
            <p className="mt-2 break-words text-[11px] leading-relaxed text-dim">
              {t('chat.groups.listenViewOnly')}
            </p>
          )}

          {query.trim().length > 0 ? (
            <section className="mt-3 min-w-0" aria-label={t('chat.groups.queueSearchPlaceholder')}>
              {loading ? (
                <p className="py-6 text-center text-xs text-dim">{t('common.loading')}</p>
              ) : searchFailed ? (
                <p role="alert" className="py-6 text-center text-xs text-red-400">{t('chat.groups.actionFailed')}</p>
              ) : results.length === 0 ? (
                <p className="py-6 text-center text-xs text-dim">{t('chat.groups.queueSearchEmpty')}</p>
              ) : (
                <ul className="flex min-w-0 flex-col gap-1">
                  {results.map((track, index) => {
                    const added = addedId === track.id
                    return (
                      <li
                        key={`${track.id}-${index}`}
                        className="flex min-w-0 items-center gap-2.5 rounded-2xl border border-line/50 bg-fg/[0.02] p-2"
                      >
                        <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-raised">
                          <Artwork track={track} className="h-full w-full" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-fg">{track.title}</span>
                          <span className="block truncate text-[11px] text-dim">{track.artist}</span>
                        </span>
                        <button
                          type="button"
                          disabled={!canControl}
                          onClick={() => playNow(results, index)}
                          aria-label={`${t('chat.groups.queuePlayNow')} — ${track.title}`}
                          title={t('chat.groups.queuePlayNow')}
                          className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition-opacity hover:opacity-90 disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:h-9 md:w-9"
                        >
                          <PlayIcon size={14} />
                        </button>
                        <button
                          type="button"
                          disabled={!canControl}
                          onClick={() => addToQueue(track)}
                          aria-label={`${added ? t('chat.groups.queueAdded') : t('chat.groups.queueAdd')} — ${track.title}`}
                          title={added ? t('chat.groups.queueAdded') : t('chat.groups.queueAdd')}
                          className={`inline-flex h-11 shrink-0 items-center gap-1 rounded-full border px-3 text-[11px] font-semibold transition-colors disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:h-9 ${
                            added
                              ? 'border-accent/45 bg-accent/12 text-accent'
                              : 'border-line/70 bg-fg/[0.03] text-fg hover:bg-fg/[0.07]'
                          }`}
                        >
                          {added ? <CheckIcon size={13} /> : <PlusIcon size={13} />}
                          <span className="hidden sm:inline">
                            {added ? t('chat.groups.queueAdded') : t('chat.groups.queueAdd')}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>
          ) : (
            <section className="mt-3 min-w-0" aria-label={t('chat.groups.queueTitle')}>
              {upcoming.length === 0 ? (
                <p className="py-6 text-center text-xs text-dim">{t('chat.groups.queueEmpty')}</p>
              ) : (
                <ul className="flex min-w-0 flex-col gap-1">
                  {upcoming.map((track, index) => (
                    <li
                      key={`${track.id}-${index}`}
                      className="flex min-w-0 items-center gap-2.5 rounded-2xl border border-line/50 bg-fg/[0.02] p-2"
                    >
                      <span className="tnum w-5 shrink-0 text-center text-[11px] text-dim">{index + 1}</span>
                      <span className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-raised">
                        <Artwork track={track} className="h-full w-full" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-medium text-fg">{track.title}</span>
                        <span className="block truncate text-[11px] text-dim">{track.artist}</span>
                      </span>
                      <button
                        type="button"
                        disabled={!canControl}
                        onClick={() =>
                          playNow(
                            queue,
                            currentIndex >= 0 ? currentIndex + 1 + index : index,
                          )
                        }
                        aria-label={`${t('chat.groups.queuePlayNow')} — ${track.title}`}
                        title={t('chat.groups.queuePlayNow')}
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line/70 text-fg transition-colors hover:bg-fg/[0.07] disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 md:h-9 md:w-9"
                      >
                        <PlayIcon size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
