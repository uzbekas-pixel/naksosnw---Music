import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { BackIcon, ResetIcon } from '@/components/icons-extra'
import { useT } from '@/lib/i18n'
import { useStats } from '@/store/stats'

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="hairline rounded-md bg-raised p-4">
      <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{label}</p>
      <p className="tnum mt-2 text-3xl font-semibold text-fg">{value}</p>
    </div>
  )
}

function Highlight({ label, primary, secondary }: { label: string; primary: string; secondary?: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 p-4">
      <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-dim">{label}</p>
      <p className="truncate text-sm text-fg">{primary}</p>
      {secondary && <p className="truncate text-xs text-dim">{secondary}</p>}
    </div>
  )
}

/** "naksosnw - Music Wrapped": local listening metrics, persisted on this device. */
export function StatsView() {
  const t = useT()
  const seconds = useStats((s) => s.seconds)
  const plays = useStats((s) => s.plays)
  const tracks = useStats((s) => s.tracks)
  const artists = useStats((s) => s.artists)
  const [confirming, setConfirming] = useState(false)

  const mostPlayed = useMemo(() => {
    let best: { title: string; artist: string; plays: number } | null = null
    for (const stat of Object.values(tracks)) {
      if (!best || stat.plays > best.plays) best = stat
    }
    return best
  }, [tracks])

  const topArtist = useMemo(() => {
    let best: { name: string; plays: number } | null = null
    for (const [name, count] of Object.entries(artists)) {
      if (!best || count > best.plays) best = { name, plays: count }
    }
    return best
  }, [artists])

  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)

  return (
    <section className="space-y-8 pb-4 pt-5">
      <div className="flex items-center gap-3">
        <Link to="/settings" aria-label={t('stats.back')} className="text-dim transition-colors hover:text-fg">
          <BackIcon size={18} />
        </Link>
        <h2 className="text-2xl font-semibold text-fg">{t('stats.title')}</h2>
      </div>

      <p className="text-sm text-dim">{t('stats.subtitle')}</p>

      <div className="grid grid-cols-2 gap-3">
        <StatCard label={t('stats.listeningTime')} value={t('stats.timeValue', { h: hours, m: minutes })} />
        <StatCard label={t('stats.tracksPlayed')} value={String(plays)} />
      </div>

      <div className="hairline divide-y divide-line rounded-md bg-raised">
        <Highlight
          label={t('stats.mostPlayed')}
          primary={mostPlayed?.title ?? t('stats.none')}
          secondary={mostPlayed?.artist}
        />
        <Highlight label={t('stats.topArtist')} primary={topArtist?.name ?? t('stats.none')} />
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => {
            if (!confirming) {
              setConfirming(true)
              return
            }
            useStats.getState().reset()
            setConfirming(false)
          }}
          onBlur={() => setConfirming(false)}
          className={`hairline inline-flex h-9 items-center gap-2 rounded-sm px-3 text-xs transition-colors hover:bg-raised-2 ${
            confirming ? 'text-fg' : 'text-dim'
          }`}
        >
          <ResetIcon size={14} />
          {confirming ? t('stats.resetConfirm') : t('stats.reset')}
        </button>
      </div>
    </section>
  )
}
