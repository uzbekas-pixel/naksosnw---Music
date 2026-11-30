import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { BackIcon, ArrowUpRightIcon, CheckIcon, PlusIcon, StatsIcon, TelegramIcon, TrashIcon } from '@/components/icons-extra'
import { LANGUAGES, useT } from '@/lib/i18n'
import { usePlayer } from '@/store/player'
import { ACCENTS, THEMES, useSettings, type Language, type ThemeKey } from '@/store/settings'

const APP_VERSION = 'naksosnw - Music v1.0'

/** Best-effort cleanup of temporary browser storage: runtime caches + per-session state. */
async function cleanCache(): Promise<number> {
  let cleared = 0
  if (typeof caches !== 'undefined') {
    const keys = await caches.keys()
    const results = await Promise.all(keys.map((key) => caches.delete(key)))
    cleared = results.filter(Boolean).length
  }
  try {
    sessionStorage.clear()
  } catch {
    // Storage can be unavailable (private mode); nothing else to do.
  }
  return cleared
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{title}</h3>
      <div className="hairline divide-y divide-line rounded-md bg-raised">{children}</div>
    </section>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <p className="text-sm text-fg">{label}</p>
        {hint && <p className="mt-0.5 text-xs text-dim">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { label: string; value: T }[]
  onChange: (value: T) => void
}) {
  return (
    <div className="flex w-full items-center gap-1 rounded-full border border-line bg-base p-1 sm:w-auto">
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={`flex-1 whitespace-nowrap rounded-full px-2 py-1 text-center text-[11px] transition-all duration-200 ease-out sm:flex-none sm:px-3 sm:text-xs ${
              active
                ? 'bg-raised-2 text-fg shadow-[0_1px_2px_rgba(0,0,0,0.45)] ring-1 ring-fg/10'
                : 'text-dim hover:text-fg'
            }`}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

/** Rainbow swatch at the end of the palette: opens the native picker and promotes any hex to the accent. */
function AccentPicker() {
  const t = useT()
  const accent = useSettings((s) => s.accent)
  const setAccent = useSettings((s) => s.setAccent)
  const custom = !ACCENTS.some((option) => option.value === accent)
  const label = t('settings.accentCustom')

  return (
    <label
      title={label}
      className={`relative grid h-7 w-7 cursor-pointer place-items-center rounded-full ring-offset-2 ring-offset-raised transition-shadow has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent ${
        custom ? 'ring-2 ring-fg' : 'ring-1 ring-fg/15 hover:ring-fg/40'
      }`}
      style={custom ? { background: accent } : undefined}
    >
      {!custom && (
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full"
          style={{ backgroundImage: 'conic-gradient(from 140deg, #ff5f6d, #ffc371, #7ef29d, #4facfe, #c471ed, #ff5f6d)' }}
        />
      )}
      {custom ? (
        <CheckIcon size={14} className="pointer-events-none relative text-black/70" />
      ) : (
        <PlusIcon size={13} className="pointer-events-none relative text-black/70" />
      )}
      <input
        type="color"
        value={accent.toLowerCase()}
        aria-label={label}
        onChange={(event) => setAccent(event.target.value.toUpperCase())}
        className="absolute inset-0 h-full w-full cursor-pointer rounded-full opacity-0"
      />
    </label>
  )
}

export function SettingsView() {
  const t = useT()
  const theme = useSettings((s) => s.theme)
  const accent = useSettings((s) => s.accent)
  const crossfade = useSettings((s) => s.crossfade)
  const language = useSettings((s) => s.language)
  const setTheme = useSettings((s) => s.setTheme)
  const setAccent = useSettings((s) => s.setAccent)
  const setCrossfade = useSettings((s) => s.setCrossfade)
  const setLanguage = useSettings((s) => s.setLanguage)

  const hasTrack = usePlayer((s) => s.current !== null)
  const [cleaning, setCleaning] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 3500)
    return () => window.clearTimeout(timer)
  }, [toast])

  const onCleanCache = async () => {
    if (cleaning) return
    setCleaning(true)
    try {
      const cleared = await cleanCache()
      setToast(cleared > 0 ? t('settings.cacheCleared', { n: cleared }) : t('settings.cacheClearedPlain'))
    } catch {
      setToast(t('settings.cacheFailed'))
    } finally {
      setCleaning(false)
    }
  }

  const bottom = hasTrack
    ? 'bottom-[calc(var(--spacing-player)+env(safe-area-inset-bottom)+0.75rem)]'
    : 'bottom-[calc(env(safe-area-inset-bottom)+0.75rem)]'

  return (
    <section className="space-y-8 pb-4 pt-5">
      <div className="flex items-center gap-3">
        <Link to="/" aria-label={t('settings.back')} className="text-dim transition-colors hover:text-fg">
          <BackIcon size={18} />
        </Link>
        <h2 className="text-2xl font-semibold text-fg">{t('settings.title')}</h2>
      </div>

      <Section title={t('settings.language')}>
        <Row label={t('settings.language')} hint={t('settings.languageHint')}>
          <Segmented<Language> value={language} onChange={setLanguage} options={LANGUAGES} />
        </Row>
      </Section>

      <Section title={t('settings.appearance')}>
        <Row label={t('settings.theme')} hint={t('settings.themeHint')}>
          <Segmented<ThemeKey>
            value={theme}
            onChange={setTheme}
            options={(Object.keys(THEMES) as ThemeKey[]).map((key) => ({ label: THEMES[key].label, value: key }))}
          />
        </Row>
        <Row label={t('settings.accent')} hint={t('settings.accentHint')}>
          <div className="flex items-center gap-2">
            {ACCENTS.map((option) => {
              const active = option.value === accent
              const label = t(option.labelKey)
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-label={label}
                  title={label}
                  aria-pressed={active}
                  onClick={() => setAccent(option.value)}
                  style={{ background: option.value }}
                  className={`grid h-7 w-7 place-items-center rounded-full ring-offset-2 ring-offset-raised transition-shadow ${
                    active ? 'ring-2 ring-fg' : 'ring-1 ring-fg/15 hover:ring-fg/40'
                  }`}
                >
                  {active && <CheckIcon size={14} className="text-black/70" />}
                </button>
              )
            })}
            <AccentPicker />
          </div>
        </Row>
      </Section>

      <Section title={t('settings.playback')}>
        <Row label={t('settings.crossfade')} hint={t('settings.crossfadeHint')}>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={0}
              max={12}
              step={1}
              value={crossfade}
              aria-label={t('settings.crossfadeAria')}
              onChange={(e) => setCrossfade(Number(e.target.value))}
              className="w-36 accent-[var(--color-accent)]"
            />
            <span className="tnum w-8 text-right text-xs text-dim">
              {crossfade === 0 ? t('common.off') : `${crossfade}s`}
            </span>
          </div>
        </Row>
      </Section>

      <Section title={t('stats.title')}>
        <Row label={t('stats.open')} hint={t('stats.hint')}>
          <Link
            to="/stats"
            className="hairline inline-flex h-9 items-center gap-2 rounded-sm px-3 text-xs text-fg transition-colors hover:bg-raised-2"
          >
            <StatsIcon size={14} />
            {t('stats.open')}
          </Link>
        </Row>
      </Section>

      <Section title={t('settings.data')}>
        <Row label={t('settings.cleanCache')} hint={t('settings.cleanCacheHint')}>
          <button
            type="button"
            onClick={onCleanCache}
            disabled={cleaning}
            className="hairline inline-flex h-9 items-center gap-2 rounded-sm px-3 text-xs text-fg transition-colors hover:bg-raised-2 disabled:opacity-40"
          >
            <TrashIcon size={14} />
            {cleaning ? t('action.cleaning') : t('settings.cleanCache')}
          </button>
        </Row>
      </Section>

      <Section title={t('settings.about')}>
        <div className="p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-sm text-fg">{APP_VERSION}</p>
              <p className="mt-0.5 text-xs text-dim">{t('settings.aboutHint')}</p>
            </div>
            <span className="shrink-0 font-mono text-[11px] uppercase tracking-[0.18em] text-dim">Obsidian</span>
          </div>

          {/* Contact action: same box as the "clear cache" button, with a Telegram-branded hover. */}
          <a
            href="https://t.me/naksosnw"
            target="_blank"
            rel="noopener noreferrer"
            className="hairline group mt-4 inline-flex h-9 items-center gap-2 rounded-sm px-3 text-xs text-fg transition-colors hover:border-[#2AABEE] hover:bg-raised-2 active:bg-raised-2"
          >
            <TelegramIcon size={15} className="shrink-0 text-dim transition-colors group-hover:text-[#2AABEE]" />
            {t('settings.telegram')}
            <ArrowUpRightIcon size={13} className="shrink-0 text-dim transition-colors group-hover:text-[#2AABEE]" />
          </a>
        </div>
      </Section>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`animate-fade fixed inset-x-3 z-40 md:inset-x-auto md:right-6 md:w-80 ${bottom}`}
        >
          <div className="hairline rounded-md bg-raised p-3 md:shadow-float">
            <p className="text-sm text-accent">{toast}</p>
          </div>
        </div>
      )}
    </section>
  )
}
