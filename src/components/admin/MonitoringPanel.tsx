import { useMemo, useState } from 'react'
import { useT } from '@/lib/i18n'
import { summarizeMonitorEvents, useMonitorEvents, type MonitorEvent, type MonitorEventType } from '@/services/monitoring'

const EVENT_TYPES: MonitorEventType[] = ['image_upload', 'audio_playback', 'lyrics_not_found']

/**
 * Compact, collapsible diagnostics card for the Admin Panel. Shows counts and the newest events
 * recorded on this device by the monitoring ring buffer (image upload failures, audio playback
 * errors, lyrics lookups that returned nothing). Selecting an event with a known track jumps to
 * the track edit dialog when the caller provides `onEditTrack`.
 */
export function MonitoringPanel({ onEditTrack }: { onEditTrack?: (trackId: string) => void }) {
  const t = useT()
  const events = useMonitorEvents((s) => s.events)
  const clear = useMonitorEvents((s) => s.clear)
  const [open, setOpen] = useState(false)
  const { counts, recent } = useMemo(() => summarizeMonitorEvents(events), [events])

  const typeLabel = (type: MonitorEventType): string => {
    if (type === 'image_upload') return t('admin.monitor.type.image')
    if (type === 'audio_playback') return t('admin.monitor.type.audio')
    return t('admin.monitor.type.lyrics')
  }

  const countLabel = (type: MonitorEventType): string => {
    if (type === 'image_upload') return t('admin.monitor.imageUploads')
    if (type === 'audio_playback') return t('admin.monitor.audioErrors')
    return t('admin.monitor.lyricsMissing')
  }

  const renderEvent = (event: MonitorEvent) => {
    const label = [event.title, event.artist].filter(Boolean).join(' — ')
    return (
      <li key={event.id} className="flex flex-wrap items-start justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-raised-2">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-fg">
            <span className="rounded-full bg-raised-2 px-1.5 py-0.5 text-[9px] font-medium text-dim">
              {typeLabel(event.type)}
            </span>
            <span className="min-w-0 break-words">{label || '—'}</span>
          </p>
          {event.message && <p className="mt-0.5 break-words font-mono text-[10px] text-dim/80">{event.message}</p>}
          <p className="mt-0.5 font-mono text-[10px] text-dim/70">{new Date(event.at).toLocaleString()}</p>
        </div>
        {event.trackId && onEditTrack && (
          <button
            type="button"
            onClick={() => onEditTrack(event.trackId!)}
            className="hairline inline-flex shrink-0 items-center rounded-md px-2 py-1 text-[10px] text-dim transition-colors hover:text-accent"
          >
            {t('admin.monitor.editTrack')}
          </button>
        )}
      </li>
    )
  }

  return (
    <section className="hairline rounded-md bg-raised/40" aria-label={t('admin.monitor.title')}>
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-fg">{t('admin.monitor.title')}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-dim">{t('admin.monitor.subtitle')}</p>
        </div>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="hairline inline-flex shrink-0 items-center rounded-xl bg-raised/40 px-3 py-1.5 text-[11px] font-medium text-fg transition-colors hover:bg-raised-2"
        >
          {open ? t('admin.monitor.hide') : t('admin.monitor.show')}
        </button>
      </div>

      <dl className="grid grid-cols-3 gap-px border-t border-line bg-line">
        {EVENT_TYPES.map((type) => (
          <div key={type} className="min-w-0 bg-raised/60 px-3 py-2.5">
            <dt className="truncate font-mono text-[9px] uppercase tracking-wider text-dim sm:text-[10px]">
              {countLabel(type)}
            </dt>
            <dd className={`tnum mt-1 text-lg font-semibold ${counts[type] > 0 ? 'text-accent' : 'text-fg'}`}>
              {counts[type]}
            </dd>
          </div>
        ))}
      </dl>

      {open && (
        <div className="border-t border-line px-3 py-3">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{t('admin.monitor.recent')}</p>
            {events.length > 0 && (
              <button
                type="button"
                onClick={clear}
                className="hairline inline-flex shrink-0 items-center rounded-md px-2 py-1 text-[10px] text-dim transition-colors hover:text-accent"
              >
                {t('admin.monitor.clear')}
              </button>
            )}
          </div>
          {recent.length === 0 ? (
            <p className="px-2 py-4 text-center text-xs text-dim">{t('admin.monitor.empty')}</p>
          ) : (
            <ul className="max-h-[40dvh] space-y-0.5 overflow-y-auto">{recent.map(renderEvent)}</ul>
          )}
        </div>
      )}
    </section>
  )
}
