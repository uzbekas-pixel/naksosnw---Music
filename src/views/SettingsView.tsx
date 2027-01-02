import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { ChevronRightIcon, CloseIcon } from '@/components/icons'
import {
  BackIcon,
  CheckIcon,
  FontIcon,
  GlobeIcon,
  ImageIcon,
  MoonIcon,
  PaletteIcon,
  PlusIcon,
  ResetIcon,
  StatsIcon,
  TrashIcon,
  UserIcon,
  VideoIcon,
} from '@/components/icons-extra'
import { Flag } from '@/components/ui/Flag'
import { IconButton } from '@/components/ui/IconButton'
import { Switch } from '@/components/ui/Switch'
import { Toast, ToastViewport } from '@/components/ui/Toast'
import {
  AcousticProfileControls,
  AudioBalanceControls,
  DataSaverControls,
  OfflineCacheControls,
  TrimSilenceToggle,
} from '@/components/settings/SoundExtras'
import { LANGUAGES, useT } from '@/lib/i18n'
import { audioGraphAllowed } from '@/audio/graph'
import { imageFileToDataUrl, isUsableBackdropUrl, videoFileToDataUrl, type BackdropFileError } from '@/services/backdropFiles'
import { ACCENTS, FONTS, THEMES, useSettings, type BackdropKind, type ThemeKey } from '@/store/settings'
import { useArtistOnboarding } from '@/store/artistOnboarding'
import { useDialogFocus } from '@/hooks/useDialogFocus'

/** Which setting the pop-up picker sheet is currently editing. */
type PickerKind = 'language' | 'theme' | 'accent' | 'font' | 'backdrop'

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

/** Section label that sits outside its card — quiet, uppercase, Apple "grouped list" style. */
function GroupHeader({ title }: { title: string }) {
  return (
    <h3 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wider text-dim opacity-60">{title}</h3>
  )
}

/**
 * One standalone rounded card per settings category. Rows are separated by a hairline `divide`
 * (a single-child card renders none), so each group reads as its own surface instead of one
 * continuous table. `border-line` follows the active theme so the edge stays visible in light mode.
 */
function Card({ children }: { children: ReactNode }) {
  return (
    <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-fg/[0.03] text-fg backdrop-blur-md">
      {children}
    </div>
  )
}

/** Leading accent-tinted icon shared by the navigational rows. */
function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-accent/15 text-accent transition-colors group-hover:bg-accent/25">
      {children}
    </span>
  )
}

/**
 * Compact navigation row: icon chip, label, the current selection and a chevron. Renders a router
 * link when `to` is given, otherwise a button that opens the matching picker via `onClick`.
 */
function NavRow({ icon, label, value, to, onClick, className = '' }: { icon: ReactNode; label: string; value?: ReactNode; to?: string; onClick?: () => void; className?: string }) {
  const cls = `group flex w-full items-center gap-3 px-4 py-3.5 text-left text-fg transition-colors duration-150 hover:bg-fg/[0.045] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/80 motion-reduce:transition-none ${className}`
  const content = (
    <>
      <Chip>{icon}</Chip>
      <span className="min-w-0 flex-1 truncate text-sm font-medium">{label}</span>
      {value && <span className="flex min-w-0 items-center gap-1.5 text-sm text-dim">{value}</span>}
      <ChevronRightIcon
        size={16}
        className="shrink-0 text-dim/70 transition-transform duration-150 group-hover:translate-x-0.5"
      />
    </>
  )
  if (to) {
    return (
      <Link to={to} className={cls}>
        {content}
      </Link>
    )
  }
  return (
    <button type="button" onClick={onClick} aria-haspopup="dialog" className={cls}>
      {content}
    </button>
  )
}

/**
 * Single-line row whose control sits inline on the right (a slider, a value or an action icon).
 * Renders a button when `onClick` is set, so the whole row stays a comfortable tap target.
 */
function ControlRow({ label, onClick, disabled, children }: { label: string; onClick?: () => void; disabled?: boolean; children: ReactNode }) {
  const content = (
    <>
      <span className="min-w-0 flex-1 truncate text-sm text-fg">{label}</span>
      <span className="flex shrink-0 items-center gap-2 text-dim">{children}</span>
    </>
  )
  const base = 'group flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors duration-150 motion-reduce:transition-none'
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={`${base} hover:bg-fg/[0.045] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/80 disabled:opacity-50`}
      >
        {content}
      </button>
    )
  }
  return <div className={base}>{content}</div>
}

/** A round colour chip, used to preview an accent inside the picker and the row. */
function Swatch({ color, size = 16 }: { color: string; size?: number }) {
  return (
    <span
      className="shrink-0 rounded-full ring-1 ring-inset ring-black/25"
      style={{ width: size, height: size, background: color }}
    />
  )
}

/** One selectable option inside a picker sheet: optional leading swatch, label and a trailing check. */
function OptionRow({ label, active, leading, onClick }: { label: ReactNode; active: boolean; leading?: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      onClick={onClick}
      className={`flex w-full items-center gap-3 px-4 py-3 text-left text-sm transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/80 motion-reduce:transition-none ${
        active ? 'bg-accent/10 font-medium text-accent' : 'text-fg hover:bg-raised-2'
      }`}
    >
      {leading}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {active && <CheckIcon size={16} className="shrink-0 text-accent" />}
    </button>
  )
}

/**
 * Bottom picker sheet: rises from the bottom edge with a dimmed backdrop, mirroring the queue sheet.
 * A single-line title header keeps it ultra-compact; it closes on select or Escape.
 */
function PickerSheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const t = useT()
  const sheetRef = useRef<HTMLDivElement>(null)
  useDialogFocus(open, sheetRef)
  // Portal to <body> like the other overlays (ShareSheet / ArtistLink). Rendering it inside the
  // route's scroll container is what let an ancestor re-anchor the `fixed` panel; mounting it at the
  // document root guarantees it is positioned against the viewport, so its bottom edge can never be
  // pushed away from the screen bottom leaving dead space underneath.
  return createPortal(
    <div ref={sheetRef} className={`fixed inset-0 z-[90] overflow-hidden ${open ? '' : 'pointer-events-none'}`} inert={!open}>
      <div
        className={`absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity duration-300 ease-out motion-reduce:transition-none ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={onClose}
        aria-hidden="true"
      />
      {/* Content-height sheet: `h-auto` + a capped flex column, so the panel hugs its options with
          no dead space underneath; only the list scrolls once it would exceed the cap. */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`backdrop-glass absolute inset-x-0 bottom-0 mx-auto flex h-auto max-h-[80dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-xl border-t border-line bg-raised shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="min-w-0 truncate text-sm font-semibold text-fg">{title}</h2>
          <IconButton label={t('action.close')} size="sm" onClick={onClose}>
            <CloseIcon size={18} />
          </IconButton>
        </div>
        <div role="listbox" aria-label={title} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {children}
        </div>
      </div>
    </div>,
    document.body,
  )
}

/**
 * Backdrop picker: a bottom sheet for choosing the app background — the plain theme, a still image,
 * or a short muted looping video. A source can be a pasted URL or a local file (squeezed into a
 * storage-safe data URL). "Reset to default" restores the plain theme background.
 */
function BackdropSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT()
  const kind = useSettings((s) => s.backdropKind)
  const setBackdropImage = useSettings((s) => s.setBackdropImage)
  const setBackdropVideo = useSettings((s) => s.setBackdropVideo)
  const resetBackdrop = useSettings((s) => s.resetBackdrop)

  // The source the user is editing locally; only committed to the store once a value is applied.
  const [mode, setMode] = useState<BackdropKind>(kind)
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const sheetRef = useRef<HTMLDivElement>(null)
  useDialogFocus(open, sheetRef)

  // Every open starts fresh from the saved backdrop, with an empty field and no stale error.
  // Adjusted during render (not in an effect) so no extra commit is triggered.
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setMode(kind)
      setUrl('')
      setError(null)
    }
  }

  const commit = (value: string) => {
    if (mode === 'video') setBackdropVideo(value)
    else setBackdropImage(value)
    onClose()
  }

  const applyUrl = () => {
    const value = url.trim()
    if (!isUsableBackdropUrl(value)) {
      setError(t('settings.backdropUrlInvalid'))
      return
    }
    commit(value)
  }

  const fileErrorMessage = (reason: BackdropFileError) =>
    reason === 'type' ? t('settings.backdropError.type') : reason === 'size' ? t('settings.backdropError.size') : t('settings.backdropError.read')

  const onPickFile = async (file: File | undefined) => {
    if (!file) return
    setBusy(true)
    setError(null)
    const result = mode === 'video' ? await videoFileToDataUrl(file) : await imageFileToDataUrl(file)
    setBusy(false)
    if (result.ok) {
      if (result.dataUrl) commit(result.dataUrl)
    } else if (result.reason) {
      setError(fileErrorMessage(result.reason))
    }
  }

  const isVideo = mode === 'video'

  return createPortal(
    <div ref={sheetRef} className={`fixed inset-0 z-[90] overflow-hidden ${open ? '' : 'pointer-events-none'}`} inert={!open}>
      <div
        className={`absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity duration-300 ease-out motion-reduce:transition-none ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('settings.backdrop')}
        className={`backdrop-glass absolute inset-x-0 bottom-0 mx-auto flex h-auto max-h-[85dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-xl border-t border-line bg-raised shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="min-w-0 truncate text-sm font-semibold text-fg">{t('settings.backdrop')}</h2>
          <IconButton label={t('action.close')} size="sm" onClick={onClose}>
            <CloseIcon size={18} />
          </IconButton>
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4">
          {/* Source: plain theme, a still image or a short video. */}
          <div role="radiogroup" aria-label={t('settings.backdrop')} className="grid grid-cols-3 gap-2">
            {(['none', 'image', 'video'] as BackdropKind[]).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={mode === option}
                onClick={() => {
                  setMode(option)
                  setError(null)
                  // Picking the plain theme drops any custom source right away.
                  if (option === 'none') resetBackdrop()
                }}
                className={`rounded-xl border px-3 py-2 text-sm font-medium transition-colors ${
                  mode === option ? 'border-accent/60 bg-accent/10 text-accent' : 'border-line text-fg hover:bg-raised-2'
                }`}
              >
                {t(option === 'none' ? 'settings.backdropNone' : option === 'image' ? 'settings.backdropImage' : 'settings.backdropVideo')}
              </button>
            ))}
          </div>

          {mode === 'none' ? (
            <p className="text-xs leading-relaxed text-dim">{t('settings.backdropHint')}</p>
          ) : (
            <div className="space-y-3">
              <label className="block space-y-1.5">
                <span className="text-xs font-medium text-dim">{t('settings.backdropUrl')}</span>
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    inputMode="url"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        applyUrl()
                      }
                    }}
                    placeholder={t('settings.backdropUrlPlaceholder')}
                    className="min-w-0 flex-1 rounded-xl border border-line bg-base/50 px-3.5 py-2.5 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={applyUrl}
                    disabled={!url.trim()}
                    className="shrink-0 rounded-xl bg-accent px-3.5 py-2.5 text-sm font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-40"
                  >
                    {t('settings.backdropApply')}
                  </button>
                </div>
              </label>

              <button
                type="button"
                onClick={() => fileInput.current?.click()}
                disabled={busy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-medium text-fg transition-colors hover:bg-raised-2 disabled:opacity-50"
              >
                {busy ? (
                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-accent motion-reduce:animate-none" />
                ) : isVideo ? (
                  <VideoIcon size={15} />
                ) : (
                  <ImageIcon size={15} />
                )}
                {isVideo ? t('settings.backdropUploadVideo') : t('settings.backdropUpload')}
              </button>
              <input
                ref={fileInput}
                type="file"
                accept={isVideo ? 'video/*' : 'image/*'}
                className="hidden"
                onChange={(e) => {
                  void onPickFile(e.target.files?.[0])
                  e.target.value = ''
                }}
              />

              {isVideo && <p className="text-xs leading-relaxed text-dim">{t('settings.backdropVideoHint')}</p>}
              {error && <p className="text-xs text-accent">{error}</p>}
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              resetBackdrop()
              setMode('none')
              setError(null)
              onClose()
            }}
            disabled={kind === 'none'}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-medium text-fg transition-colors hover:bg-raised-2 disabled:opacity-40"
          >
            <ResetIcon size={15} />
            {t('settings.backdropReset')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

export function SettingsView() {
  const t = useT()
  const theme = useSettings((s) => s.theme)
  const accent = useSettings((s) => s.accent)
  const crossfade = useSettings((s) => s.crossfade)
  // Crossfade needs the desktop Web Audio graph (phones play directly for stable background audio).
  const graphAllowed = audioGraphAllowed()
  const language = useSettings((s) => s.language)
  const fontFamily = useSettings((s) => s.fontFamily)
  const backdropKind = useSettings((s) => s.backdropKind)
  const setTheme = useSettings((s) => s.setTheme)
  const setAccent = useSettings((s) => s.setAccent)
  const setCrossfade = useSettings((s) => s.setCrossfade)
  const setLanguage = useSettings((s) => s.setLanguage)
  const setFontFamily = useSettings((s) => s.setFontFamily)
  const seasonalSnow = useSettings((s) => s.seasonalSnow)
  const setSeasonalSnow = useSettings((s) => s.setSeasonalSnow)
  const holidayEffects = useSettings((s) => s.holidayEffects)
  const setHolidayEffects = useSettings((s) => s.setHolidayEffects)

  const selectedArtists = useArtistOnboarding((s) => s.selected)
  const artistsLabel =
    selectedArtists.length > 0
      ? `${selectedArtists.slice(0, 2).join(', ')}${selectedArtists.length > 2 ? ` +${selectedArtists.length - 2}` : ''}`
      : t('settings.favoriteArtistsNone')
  const [picker, setPicker] = useState<PickerKind | null>(null)
  const [cleaning, setCleaning] = useState(false)
  const [toast, setToast] = useState<{ id: number; text: string; tone: 'success' | 'error' } | null>(null)
  const toastSeq = useRef(0)
  const [reducedMotion, setReducedMotion] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReducedMotion(motion.matches)
    motion.addEventListener('change', onChange)
    return () => motion.removeEventListener('change', onChange)
  }, [])

  // The current selection shown on the right of each navigation row.
  const languageLabel = (LANGUAGES.find((item) => item.value === language) ?? LANGUAGES[0]).label
  const accentOption = ACCENTS.find((item) => item.value.toUpperCase() === accent.toUpperCase())
  const isCustomAccent = !accentOption
  const accentLabel = accentOption ? t(accentOption.labelKey) : t('settings.accentCustom')
  const fontLabel = t((FONTS.find((item) => item.id === fontFamily) ?? FONTS[0]).labelKey)
  const backdropLabel = t(
    backdropKind === 'image' ? 'settings.backdropImage' : backdropKind === 'video' ? 'settings.backdropVideo' : 'settings.backdropNone',
  )

  const closePicker = () => setPicker(null)

  // Escape closes the open picker sheet, matching the backdrop tap.
  useEffect(() => {
    if (!picker) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPicker(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picker])

  const onCleanCache = async () => {
    if (cleaning) return
    setCleaning(true)
    try {
      const cleared = await cleanCache()
      toastSeq.current += 1
      setToast({
        id: toastSeq.current,
        tone: 'success',
        text: cleared > 0 ? t('settings.cacheCleared', { n: cleared }) : t('settings.cacheClearedPlain'),
      })
    } catch {
      toastSeq.current += 1
      setToast({ id: toastSeq.current, tone: 'error', text: t('settings.cacheFailed') })
    } finally {
      setCleaning(false)
    }
  }

  return (
    <section className="mx-auto max-w-2xl space-y-6 pb-6 pt-4">
      <div className="flex items-center gap-2">
        <Link
          to="/profile"
          aria-label={t('settings.back')}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-dim transition-colors duration-150 hover:bg-fg/[0.06] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
        >
          <BackIcon size={18} />
        </Link>
        <h2 className="text-xl font-semibold tracking-tight text-fg">{t('settings.title')}</h2>
      </div>

      {/* Each category is its own card, titled by an external group header — no merged table. */}

      {/* Language */}
      <div>
        <GroupHeader title={t('settings.language')} />
        <Card>
          <NavRow
            icon={<GlobeIcon size={15} />}
            label={t('settings.language')}
            value={<span className="min-w-0 truncate">{languageLabel}</span>}
            onClick={() => setPicker('language')}
          />
        </Card>
      </div>

      {/* Music taste: reopen Artist Onboarding later to change starter picks. */}
      <div>
        <GroupHeader title={t('settings.taste')} />
        <Card>
          <NavRow
            icon={<UserIcon size={15} />}
            label={t('settings.favoriteArtists')}
            value={<span className="min-w-0 truncate">{artistsLabel}</span>}
            onClick={() => useArtistOnboarding.getState().openOnboarding({ launch: false })}
          />
        </Card>
      </div>

      {/* Appearance */}
      <div>
        <GroupHeader title={t('settings.appearance')} />
        <Card>
          <NavRow
            icon={<MoonIcon size={15} />}
            label={t('settings.theme')}
            value={<span className="min-w-0 truncate">{THEMES[theme].label}</span>}
            onClick={() => setPicker('theme')}
          />
          <NavRow
            icon={<PaletteIcon size={15} />}
            label={t('settings.accent')}
            value={
              <>
                <Swatch color={accent} />
                <span className="min-w-0 truncate">{accentLabel}</span>
              </>
            }
            onClick={() => setPicker('accent')}
          />
          <NavRow
            icon={<FontIcon size={15} />}
            label={t('settings.font')}
            value={<span className="min-w-0 truncate">{fontLabel}</span>}
            onClick={() => setPicker('font')}
          />
          <NavRow
            icon={<ImageIcon size={15} />}
            label={t('settings.backdrop')}
            value={<span className="min-w-0 truncate">{backdropLabel}</span>}
            onClick={() => setPicker('backdrop')}
          />
          <div className="flex w-full items-center gap-3 px-4 py-3.5 text-left">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-fg">{t('settings.seasonalSnow')}</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-dim">
                {reducedMotion ? t('settings.seasonalSnowReduced') : t('settings.seasonalSnowHint')}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="translate-y-[0.5px] text-xs leading-none text-dim">
                {seasonalSnow ? t('settings.on') : t('common.off')}
              </span>
              <Switch
                checked={seasonalSnow}
                onChange={setSeasonalSnow}
                label={t('settings.seasonalSnow')}
                className="focus-visible:ring-offset-transparent"
              />
            </span>
          </div>
          <div className="flex w-full items-center gap-3 px-4 py-3.5 text-left">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium text-fg">{t('settings.holidayEffects')}</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-dim">
                {reducedMotion ? t('settings.seasonalSnowReduced') : t('settings.holidayEffectsHint')}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="translate-y-[0.5px] text-xs leading-none text-dim">
                {holidayEffects ? t('settings.on') : t('common.off')}
              </span>
              <Switch
                checked={holidayEffects}
                onChange={setHolidayEffects}
                label={t('settings.holidayEffects')}
                className="focus-visible:ring-offset-transparent"
              />
            </span>
          </div>
        </Card>
      </div>

      {/* Playback & Sound */}
      <div>
        <GroupHeader title={t('settings.playback')} />
        <Card>
          <ControlRow label={t('settings.crossfade')}>
            <input
              type="range"
              min={0}
              max={12}
              step={1}
              value={crossfade}
              disabled={!graphAllowed}
              aria-label={t('settings.crossfadeAria')}
              onChange={(e) => setCrossfade(Number(e.target.value))}
              className="w-28 accent-[var(--color-accent)] disabled:cursor-not-allowed disabled:opacity-40 sm:w-32"
            />
            <span className="tnum w-8 text-right text-xs">{crossfade === 0 ? t('common.off') : `${crossfade}s`}</span>
          </ControlRow>
          {!graphAllowed && (
            <p className="px-4 py-3 text-xs leading-relaxed text-dim">{t('audio.desktopOnly')}</p>
          )}
          <TrimSilenceToggle />
        </Card>
      </div>

      {/* Acoustic profiles: remember EQ curve per track and artist. */}
      <div>
        <GroupHeader title={t('acoustic.remember')} />
        <Card>
          <AcousticProfileControls />
        </Card>
      </div>

      {/* Audio balance: soft mono and L/C/R panning. */}
      <div>
        <GroupHeader title={t('balance.title')} />
        <Card>
          <AudioBalanceControls />
        </Card>
      </div>

      {/* Data & Storage */}
      <div>
        <GroupHeader title={t('settings.data')} />
        <Card>
          <NavRow icon={<StatsIcon size={15} />} label={t('stats.title')} to="/stats" />
          <ControlRow label={t('settings.cleanCache')} onClick={onCleanCache} disabled={cleaning}>
            {cleaning ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-line border-t-accent motion-reduce:animate-none" />
            ) : (
              <TrashIcon size={15} />
            )}
          </ControlRow>
        </Card>
      </div>

      {/* Offline cache: smart auto-cache, live usage and clear. */}
      <div>
        <GroupHeader title={t('offline.title')} />
        <Card>
          <OfflineCacheControls />
        </Card>
      </div>

      {/* Data saver: toggle, auto-cache policy and deferred clips. */}
      <div>
        <GroupHeader title={t('saver.title')} />
        <Card>
          <DataSaverControls />
        </Card>
      </div>

      {/* Language picker */}
      <PickerSheet
        open={picker === 'language'}
        title={t('settings.language')}
        onClose={closePicker}
      >
        {LANGUAGES.map((option) => (
          <OptionRow
            key={option.value}
            label={option.label}
            leading={<Flag lang={option.value} />}
            active={option.value === language}
            onClick={() => {
              setLanguage(option.value)
              closePicker()
            }}
          />
        ))}
      </PickerSheet>

      {/* Theme picker */}
      <PickerSheet
        open={picker === 'theme'}
        title={t('settings.theme')}
        onClose={closePicker}
      >
        {(Object.keys(THEMES) as ThemeKey[]).map((key) => (
          <OptionRow
            key={key}
            label={THEMES[key].label}
            active={key === theme}
            onClick={() => {
              setTheme(key)
              closePicker()
            }}
          />
        ))}
      </PickerSheet>

      {/* Accent picker: five presets plus a custom swatch backed by the native colour input. */}
      <PickerSheet
        open={picker === 'accent'}
        title={t('settings.accent')}
        onClose={closePicker}
      >
        {ACCENTS.map((option) => (
          <OptionRow
            key={option.value}
            label={t(option.labelKey)}
            active={option.value.toUpperCase() === accent.toUpperCase()}
            leading={<Swatch color={option.value} size={20} />}
            onClick={() => {
              setAccent(option.value)
              closePicker()
            }}
          />
        ))}
        <label
          role="option"
          aria-selected={isCustomAccent}
          className={`flex cursor-pointer items-center gap-3 px-4 py-3 text-sm transition-colors ${
            isCustomAccent ? 'bg-accent/10 font-medium text-accent' : 'text-fg hover:bg-raised-2'
          }`}
        >
          <span
            className="relative grid h-5 w-5 shrink-0 place-items-center rounded-full ring-1 ring-inset ring-black/25"
            style={isCustomAccent ? { background: accent } : undefined}
          >
            {!isCustomAccent && (
              <span
                aria-hidden="true"
                className="absolute inset-0 rounded-full"
                style={{ backgroundImage: 'conic-gradient(from 140deg, #ff5f6d, #ffc371, #7ef29d, #4facfe, #c471ed, #ff5f6d)' }}
              />
            )}
            <PlusIcon size={11} className="relative text-black/70" />
            <input
              type="color"
              value={accent.toLowerCase()}
              aria-label={t('settings.accentCustom')}
              onChange={(e) => {
                setAccent(e.target.value.toUpperCase())
                closePicker()
              }}
              className="absolute inset-0 h-full w-full cursor-pointer rounded-full opacity-0"
            />
          </span>
          <span className="min-w-0 flex-1 truncate">{t('settings.accentCustom')}</span>
          {isCustomAccent && <CheckIcon size={16} className="shrink-0 text-accent" />}
        </label>
      </PickerSheet>

      {/* Font picker: each option is previewed in its own typeface. */}
      <PickerSheet
        open={picker === 'font'}
        title={t('settings.font')}
        onClose={closePicker}
      >
        {FONTS.map((option) => (
          <OptionRow
            key={option.id}
            label={<span style={{ fontFamily: option.stack }}>{t(option.labelKey)}</span>}
            active={option.id === fontFamily}
            onClick={() => {
              setFontFamily(option.id)
              closePicker()
            }}
          />
        ))}
      </PickerSheet>

      <BackdropSheet open={picker === 'backdrop'} onClose={closePicker} />

      {toast && (
        <ToastViewport>
          <Toast key={toast.id} tone={toast.tone} duration={3500} onDismiss={() => setToast(null)}>
            {toast.text}
          </Toast>
        </ToastViewport>
      )}
    </section>
  )
}
