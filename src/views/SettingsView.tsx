import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { ChevronRightIcon, CloseIcon } from '@/components/icons'
import {
  BackIcon,
  ArrowUpRightIcon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  FontIcon,
  GlobeIcon,
  ImageIcon,
  KeyboardIcon,
  MoonIcon,
  PaletteIcon,
  PlusIcon,
  ResetIcon,
  StatsIcon,
  TelegramIcon,
  TrashIcon,
  VideoIcon,
} from '@/components/icons-extra'
import { Flag } from '@/components/ui/Flag'
import { IconButton } from '@/components/ui/IconButton'
import { LANGUAGES, useT } from '@/lib/i18n'
import { imageFileToDataUrl, isUsableBackdropUrl, videoFileToDataUrl, type BackdropFileError } from '@/services/backdropFiles'
import { sendFeedback } from '@/services/feedback'
import { useAdmin } from '@/store/admin'
import { usePlayer } from '@/store/player'
import { ACCENTS, FONTS, THEMES, useSettings, type BackdropKind, type ThemeKey } from '@/store/settings'
import { useUi } from '@/store/ui'

const APP_VERSION = 'naksosnw - Music v1.0'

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
    <div className="backdrop-glass divide-y divide-line overflow-hidden rounded-2xl border border-line bg-raised text-fg">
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
  const cls = `group flex w-full items-center gap-3 px-4 py-3.5 text-left text-fg transition-colors hover:bg-fg/[0.03] ${className}`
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
  const base = 'group flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors'
  if (onClick) {
    return (
      <button type="button" onClick={onClick} disabled={disabled} className={`${base} hover:bg-fg/[0.03] disabled:opacity-50`}>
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
      className={`flex w-full items-center gap-3 px-4 py-3 text-left text-sm transition-colors ${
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
  // Portal to <body> like the other overlays (ShareSheet / ArtistLink). Rendering it inside the
  // route's scroll container is what let an ancestor re-anchor the `fixed` panel; mounting it at the
  // document root guarantees it is positioned against the viewport, so its bottom edge can never be
  // pushed away from the screen bottom leaving dead space underneath.
  return createPortal(
    <div className={`fixed inset-0 z-[90] overflow-hidden ${open ? '' : 'pointer-events-none'}`} inert={!open}>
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
 * One disclosure row of the help guide: the question stays a compact row, and tapping it reveals
 * the answer. Each item owns its open state so several answers can stay expanded at once.
 */
function FaqItem({ q, a }: { q: string; a: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="group flex w-full items-center gap-3 px-4 py-3.5 text-left text-fg transition-colors hover:bg-fg/[0.03]"
      >
        <span className="min-w-0 flex-1 text-sm font-medium">{q}</span>
        <ChevronRightIcon
          size={16}
          className={`shrink-0 text-dim transition-transform duration-200 group-hover:text-accent ${
            open ? 'rotate-90' : ''
          }`}
        />
      </button>
      {open && <p className="animate-fade px-4 pb-4 text-sm leading-relaxed text-dim">{a}</p>}
    </div>
  )
}

/**
 * Feedback / bug-report form: a textarea plus a "Yuborish" button that posts through
 * `sendFeedback`. It reports the outcome via `onDone` so the surrounding screen shows the shared
 * toast — the thank-you note on success, a graceful error otherwise.
 */
function FeedbackForm({ onDone }: { onDone: (message: string) => void }) {
  const t = useT()
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const trimmed = text.trim()

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!trimmed || sending) return
    setSending(true)
    const ok = await sendFeedback({ message: trimmed })
    setSending(false)
    if (ok) {
      setText('')
      onDone(t('help.feedback.thanks'))
    } else {
      onDone(t('help.feedback.error'))
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3.5 p-4">
      <p className="text-xs leading-relaxed text-dim">{t('help.feedback.hint')}</p>
      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={4}
        maxLength={2000}
        placeholder={t('help.feedback.placeholder')}
        aria-label={t('help.feedback.placeholder')}
        className="w-full resize-y rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none"
      />
      <div className="flex items-center justify-between gap-3">
        <span className="tnum text-[11px] text-dim">{text.length}/2000</span>
        <button
          type="submit"
          disabled={!trimmed || sending}
          className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          {sending && (
            <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-on-accent/40 border-t-on-accent motion-reduce:animate-none" />
          )}
          {sending ? t('help.feedback.sending') : t('help.feedback.submit')}
        </button>
      </div>
    </form>
  )
}

/**
 * Password gate for Admin Mode: a bottom sheet that unlocks the artist override panel.
 * The password is checked synchronously against `VITE_ADMIN_PASSWORD` (or the dev default),
 * so there is no round trip — the sheet closes as soon as the session is active.
 */
function AdminLoginModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT()
  const login = useAdmin((s) => s.login)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [showPassword, setShowPassword] = useState(false)

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    if (!password.trim()) {
      setError(t('admin.invalidPassword'))
      return
    }
    setSubmitting(true)
    login(password)
    setSubmitting(false)
    if (useAdmin.getState().isAdmin) {
      setError('')
      onClose()
    } else {
      setError(t('admin.invalidPassword'))
    }
  }

  // Escape closes the sheet, matching the backdrop tap.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  return createPortal(
    <div
      className={`fixed inset-0 z-[90] overflow-hidden ${open ? '' : 'pointer-events-none'}`}
      inert={!open}
    >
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
        aria-label={t('admin.mode')}
        className={`backdrop-glass pointer-events-auto absolute inset-x-0 bottom-0 mx-auto flex h-auto max-h-[80dvh] w-full max-w-md flex-col overflow-hidden rounded-t-xl border-t border-line bg-raised shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3">
          <h2 className="min-w-0 truncate text-sm font-semibold text-fg">{t('admin.mode')}</h2>
          <IconButton label={t('action.close')} size="sm" onClick={onClose}>
            <CloseIcon size={18} />
          </IconButton>
        </div>
        <form onSubmit={onSubmit} className="p-4 space-y-4">
          <p className="text-xs leading-relaxed text-dim">
            {t('settings.aboutHint')} — {t('admin.unlock').toLowerCase()} with the admin password to
            customise artist photos and biographies.
          </p>
          {error && (
            <p className="text-xs text-accent">{error}</p>
          )}
          <div className="relative">
            <input
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.form?.requestSubmit?.()
              }}
              placeholder={t('admin.passwordPlaceholder')}
              aria-label={t('admin.password')}
              className="w-full resize-none rounded-xl border border-line bg-base/50 px-3.5 py-3 text-sm text-fg placeholder:text-dim transition-colors focus:border-accent/60 focus:ring-2 focus:ring-accent/25 focus:outline-none pr-10"
            />
            <button
              type="button"
              aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
              onClick={() => setShowPassword((show) => !show)}
              className="absolute right-3 top-3.5 text-dim hover:text-fg"
            >
              {showPassword ? <EyeOffIcon size={16} /> : <EyeIcon size={16} />}
            </button>
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-sm font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {submitting && (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-on-accent/40 border-t-on-accent motion-reduce:animate-none" />
            )}
            {submitting ? t('action.saving') : t('admin.unlock')}
          </button>
        </form>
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
    <div className={`fixed inset-0 z-[90] overflow-hidden ${open ? '' : 'pointer-events-none'}`} inert={!open}>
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
  const language = useSettings((s) => s.language)
  const fontFamily = useSettings((s) => s.fontFamily)
  const backdropKind = useSettings((s) => s.backdropKind)
  const setTheme = useSettings((s) => s.setTheme)
  const setAccent = useSettings((s) => s.setAccent)
  const setCrossfade = useSettings((s) => s.setCrossfade)
  const setLanguage = useSettings((s) => s.setLanguage)
  const setFontFamily = useSettings((s) => s.setFontFamily)

  const hasTrack = usePlayer((s) => s.current !== null)
  const openShortcuts = useUi((s) => s.openShortcuts)
  const [picker, setPicker] = useState<PickerKind | null>(null)
  const [cleaning, setCleaning] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  // Admin Mode: password-gated override panel for artist photos and biographies.
  const isAdmin = useAdmin((s) => s.isAdmin)
  const logout = useAdmin((s) => s.logout)
  // The modal starts closed on every mount/navigation — it only opens after the
  // secret unlock gesture reveals the entry button and the user taps it.
  const [adminOpen, setAdminOpen] = useState(false)
  // Secret unlock: the admin entry is hidden from regular users. It only appears
  // after the version row is tapped 5 times within a short window — a known
  // "Easter egg" gesture that reviewers and casual users won't stumble onto.
  const [adminUnlocked, setAdminUnlocked] = useState(false)
  const tapCountRef = useRef(0)
  const tapTimerRef = useRef<number | null>(null)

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

  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(null), 3500)
    return () => window.clearTimeout(timer)
  }, [toast])

  // Escape closes the open picker sheet, matching the backdrop tap.
  useEffect(() => {
    if (!picker) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPicker(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [picker])

  // Clean up the secret-unlock tap timer if the component unmounts mid-sequence.
  useEffect(() => {
    return () => {
      if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current)
    }
  }, [])

  /**
   * Secret unlock: five rapid taps on the version row reveal the Admin Mode
   * entry. Taps must land within 2s of each other or the counter resets, so a
   * regular user scrolling past the About block won't accidentally open it.
   */
  const onVersionTap = () => {
    if (isAdmin || adminUnlocked) return
    tapCountRef.current += 1
    if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current)
    if (tapCountRef.current >= 5) {
      tapCountRef.current = 0
      setAdminUnlocked(true)
      setToast(t('admin.unlock'))
      return
    }
    tapTimerRef.current = window.setTimeout(() => {
      tapCountRef.current = 0
    }, 2000)
  }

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
    <section className="mx-auto max-w-2xl space-y-6 pb-6 pt-4">
      <div className="flex items-center gap-3">
        <Link to="/" aria-label={t('settings.back')} className="text-dim transition-colors hover:text-fg">
          <BackIcon size={18} />
        </Link>
        <h2 className="text-xl font-semibold text-fg">{t('settings.title')}</h2>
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
              aria-label={t('settings.crossfadeAria')}
              onChange={(e) => setCrossfade(Number(e.target.value))}
              className="w-28 accent-[var(--color-accent)] sm:w-32"
            />
            <span className="tnum w-8 text-right text-xs">{crossfade === 0 ? t('common.off') : `${crossfade}s`}</span>
          </ControlRow>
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

      {/* Help & FAQ: an expandable guide for the issues users hit most — lyrics matching, playback. */}
      <div>
        <GroupHeader title={t('settings.help')} />
        <Card>
          {/* Physical-keyboard only, so it is hidden on touch/mobile widths. */}
          <NavRow
            icon={<KeyboardIcon size={15} />}
            label={t('settings.shortcuts')}
            onClick={openShortcuts}
            className="hidden md:flex"
          />
          <FaqItem q={t('help.lyrics.q')} a={t('help.lyrics.a')} />
          <FaqItem q={t('help.playback.q')} a={t('help.playback.a')} />
          <FaqItem q={t('help.offline.q')} a={t('help.offline.a')} />
        </Card>
      </div>

      {/* About */}
      <div>
        <GroupHeader title={t('settings.about')} />
        <Card>
          {/* Version row is also the secret unlock trigger: five rapid taps
              reveal the Admin Mode entry. It stays a quiet, untappable-looking
              row for regular users. */}
          <button
            type="button"
            onClick={onVersionTap}
            aria-label={APP_VERSION}
            className="group flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-fg/[0.03]"
          >
            <span className="min-w-0 flex-1 truncate text-sm text-fg">{APP_VERSION}</span>
            <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{THEMES[theme].label}</span>
          </button>
          {/* Contact row: Telegram-branded hover like the other actions. */}
          <a
            href="https://t.me/naksosnw"
            target="_blank"
            rel="noopener noreferrer"
            className="group flex items-center gap-3 px-4 py-3.5 text-sm text-fg transition-colors hover:bg-fg/[0.03]"
          >
            <TelegramIcon size={15} className="shrink-0 text-dim transition-colors group-hover:text-accent" />
            <span className="min-w-0 flex-1 truncate">{t('settings.telegram')}</span>
            <ArrowUpRightIcon size={13} className="shrink-0 text-dim transition-colors group-hover:text-accent" />
          </a>
          {/*
            Admin Mode entry: hidden by default. Only visible after the secret
            5-tap unlock (or when already authenticated) so casual users and
            reviewers never see admin controls.
          */}
          {(adminUnlocked || isAdmin) && (
            isAdmin ? (
              <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                <span className="text-xs font-medium text-accent">{t('admin.active')}</span>
                <button
                  type="button"
                  onClick={logout}
                  className="flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-xs font-medium text-fg/90 transition-colors hover:bg-fg/[0.05] hover:text-accent"
                >
                  {t('admin.logout')}
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAdminOpen(true)}
                className="group flex w-full items-center gap-3 px-4 py-3.5 text-left text-sm font-medium text-accent/80 transition-colors hover:bg-fg/[0.03] hover:text-accent"
              >
                <span className="min-w-0 flex-1 truncate">{t('admin.mode')}</span>
                <ChevronRightIcon
                  size={14}
                  className="shrink-0 text-accent/80 transition-transform duration-150 group-hover:translate-x-0.5"
                />
              </button>
            )
          )}
        </Card>
      </div>

      {/* Feedback & Bug Reports: its own card, with the form's own padding for a clean composition. */}
      <div>
        <GroupHeader title={t('settings.feedback')} />
        <Card>
          <FeedbackForm onDone={setToast} />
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

      <AdminLoginModal open={adminOpen} onClose={() => setAdminOpen(false)} />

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
