import { useState, type FormEvent } from 'react'
import { NoteIcon } from '@/components/icons'
import { EyeIcon, EyeOffIcon } from '@/components/icons-extra'
import { useT } from '@/lib/i18n'
import { authErrorMessage, authNoticeMessage } from '@/lib/authMessages'
import { useAuth } from '@/store/auth'
import { GoogleGlyph } from './AuthSheet'
import { LanguagePicker } from './LanguagePicker'

const FIELD =
  'mt-1.5 w-full rounded-sm border border-line bg-base/70 px-3 py-2 text-sm text-fg placeholder:text-dim transition-all duration-200 focus:border-accent/60 focus:bg-base focus:ring-2 focus:ring-accent/20 focus:outline-none'
const LABEL = 'font-mono text-[11px] uppercase tracking-[0.18em] text-dim'

type Mode = 'in' | 'up'

/** Animated equalizer mark. `onBrand` switches it to the light tone for the accent showcase panel. */
function BrandMark({ onBrand = false }: { onBrand?: boolean }) {
  const bars = [0.4, 0.72, 1, 0.55, 0.86]
  return (
    <span aria-hidden="true" className="flex h-7 shrink-0 items-end gap-1">
      {bars.map((h, i) => (
        <span
          key={i}
          className={`w-1.5 origin-bottom animate-eq rounded-full motion-reduce:animate-none ${onBrand ? 'bg-white' : 'bg-accent'}`}
          style={{ height: `${h * 100}%`, animationDelay: `${i * 0.12}s`, animationDuration: `${0.85 + (i % 3) * 0.2}s` }}
        />
      ))}
    </span>
  )
}

/** The `naksosnw - Music` wordmark, locked to a single line at every breakpoint. */
function Logo({ onBrand = false }: { onBrand?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <BrandMark onBrand={onBrand} />
      <span className="whitespace-nowrap font-mono text-xl font-semibold tracking-[0.12em] sm:text-2xl">
        <span className={onBrand ? 'text-white' : 'text-fg'}>naksosnw</span>
        <span className={onBrand ? 'text-white/60' : 'text-dim'}> - Music</span>
      </span>
    </div>
  )
}

/**
 * The shared email/password + Google form. Rendered inside the mobile card and inside the desktop
 * form panel, so both layouts stay in lockstep. The mode pill doubles as the desktop switch too.
 */
function AuthForm({ mode, onMode }: { mode: Mode; onMode: (mode: Mode) => void }) {
  const t = useT()
  const busy = useAuth((s) => s.busy)
  const error = useAuth((s) => s.error)
  const message = useAuth((s) => s.message)
  const shownError = authErrorMessage(t, error)
  const shownMessage = authNoticeMessage(t, message)

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const auth = useAuth.getState()
    if (mode === 'in') void auth.signIn(email, password)
    else void auth.signUp(email, password)
  }

  // Both labels stay on one line inside a tight, evenly split pill.
  const seg = (active: boolean) =>
    `flex-1 whitespace-nowrap rounded-full px-3 py-1.5 text-center text-sm transition-all duration-200 ${
      active ? 'bg-raised-2 text-fg ring-1 ring-fg/10' : 'text-dim hover:text-fg'
    }`

  return (
    <div className="w-full">
      <div className="flex items-center gap-1 rounded-full border border-line bg-base/60 p-1">
        <button type="button" aria-pressed={mode === 'in'} onClick={() => onMode('in')} className={seg(mode === 'in')}>
          {t('auth.signIn')}
        </button>
        <button type="button" aria-pressed={mode === 'up'} onClick={() => onMode('up')} className={seg(mode === 'up')}>
          {t('auth.signUp')}
        </button>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-dim">{t('auth.subtitle')}</p>

      <form className="mt-3 space-y-2.5" onSubmit={submit}>
        <label className="block">
          <span className={LABEL}>{t('auth.email')}</span>
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            placeholder={t('auth.emailPlaceholder')}
            onChange={(e) => setEmail(e.target.value)}
            className={FIELD}
          />
        </label>
        <label className="block">
          <span className={LABEL}>{t('auth.password')}</span>
          <span className="relative block">
            <input
              type={showPassword ? 'text' : 'password'}
              required
              minLength={6}
              autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
              value={password}
              placeholder={t('auth.passwordPlaceholder')}
              onChange={(e) => setPassword(e.target.value)}
              className={`${FIELD} pr-10`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
              aria-pressed={showPassword}
              title={showPassword ? t('auth.hidePassword') : t('auth.showPassword')}
              className="absolute bottom-0 right-0 top-1.5 grid w-10 place-items-center rounded-sm text-dim transition-colors duration-100 hover:text-fg"
            >
              {showPassword ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
            </button>
          </span>
        </label>

        {shownError && <p className="text-xs leading-relaxed text-red-500">{shownError}</p>}
        {shownMessage && <p className="text-xs leading-relaxed text-emerald-500">{shownMessage}</p>}

        <button
          type="submit"
          disabled={busy}
          className="h-10 w-full rounded-md bg-accent text-sm font-medium text-on-accent shadow-[0_0_20px_-4px_var(--color-accent)] transition-transform duration-100 hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
        >
          {busy ? t('auth.working') : mode === 'in' ? t('auth.submitSignIn') : t('auth.submitSignUp')}
        </button>
      </form>

      <div className="my-3 flex items-center gap-3 text-[10px] uppercase tracking-[0.18em] text-dim">
        <span className="h-px flex-1 bg-line" />
        {t('auth.or')}
        <span className="h-px flex-1 bg-line" />
      </div>

      <button
        type="button"
        disabled={busy}
        onClick={() => void useAuth.getState().signInWithGoogle()}
        className="hairline inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-base/40 text-sm font-medium text-fg transition-colors hover:bg-raised-2 disabled:opacity-40"
      >
        <GoogleGlyph size={18} />
        {t('auth.google')}
      </button>

      {/* Escape hatch: use the app locally with no account (remembered across reloads). */}
      <button
        type="button"
        onClick={() => useAuth.getState().continueAsGuest()}
        className="mt-3 w-full text-center text-xs text-dim underline-offset-4 transition-colors hover:text-fg hover:underline"
      >
        {t('auth.continueLocally')}
      </button>
    </div>
  )
}

/** Scattered positions/timings for the decorative notes drifting over the branding panel. */
const NOTES = [
  { left: '14%', bottom: '6%', delay: '0s', duration: '16s', size: 22 },
  { left: '76%', bottom: '3%', delay: '3s', duration: '19s', size: 16 },
  { left: '34%', bottom: '1%', delay: '7s', duration: '22s', size: 14 },
  { left: '60%', bottom: '9%', delay: '11s', duration: '18s', size: 18 },
] as const

/**
 * The showcase half of the desktop panel: the brand logo over a living, accent-driven backdrop —
 * a layered gradient, drifting mesh orbs, gliding sound-wave lines and floating notes — with a
 * welcome message that changes with the active form. Every layer reads the live theme accent token,
 * so the whole scene follows whatever accent the user picked in Settings.
 */
function BrandPanel({ mode }: { mode: Mode }) {
  const t = useT()
  const isIn = mode === 'in'
  return (
    <div
      className="relative flex h-full flex-col items-center justify-center overflow-hidden px-10 text-center"
      style={{
        backgroundImage:
          'radial-gradient(140% 120% at 12% 8%, color-mix(in srgb, var(--color-accent) 45%, #fff) 0%, transparent 46%), linear-gradient(140deg, color-mix(in srgb, var(--color-accent) 55%, #000) 0%, color-mix(in srgb, var(--color-accent) 80%, #000) 46%, var(--color-accent) 100%)',
      }}
    >
      {/* Animated accent mesh: blurred orbs that drift and breathe over the gradient. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0">
        <div className="auth-orb auth-orb-1 h-72 w-72" style={{ background: 'color-mix(in srgb, var(--color-accent) 72%, #fff)' }} />
        <div className="auth-orb auth-orb-2 h-80 w-80" style={{ background: 'color-mix(in srgb, var(--color-accent) 50%, #000)' }} />
        <div className="auth-orb auth-orb-3 h-64 w-64 bg-white/25" />
      </div>

      {/* Sound-wave lines gliding along the bottom edge. */}
      <svg
        aria-hidden="true"
        className="auth-wave pointer-events-none absolute -left-[10%] bottom-0 h-44 w-[120%] text-white/25"
        viewBox="0 0 600 160"
        preserveAspectRatio="none"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        <path d="M0 80 C 50 30 100 30 150 80 S 250 130 300 80 S 400 30 450 80 S 550 130 600 80" />
        <path d="M0 104 C 50 58 100 58 150 104 S 250 150 300 104 S 400 58 450 104 S 550 150 600 104" opacity="0.6" />
        <path d="M0 56 C 50 18 100 18 150 56 S 250 94 300 56 S 400 18 450 56 S 550 94 600 56" opacity="0.4" />
      </svg>

      {/* Music notes rising through the panel. */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden text-white/45">
        {NOTES.map((note, i) => (
          <span
            key={i}
            className="auth-note absolute"
            style={{ left: note.left, bottom: note.bottom, animationDelay: note.delay, animationDuration: note.duration }}
          >
            <NoteIcon size={note.size} />
          </span>
        ))}
      </div>

      {/* Soft vignette for a premium, tactile finish. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{ backgroundImage: 'radial-gradient(120% 85% at 50% 0%, transparent 42%, rgba(0,0,0,0.38) 100%)' }}
      />

      <div className="relative flex flex-col items-center gap-6">
        <Logo onBrand />
        <div key={mode} className="animate-fade">
          <h2 className="text-2xl font-semibold text-white">{isIn ? t('gate.welcomeBack') : t('gate.welcomeNew')}</h2>
          <p className="mx-auto mt-3 max-w-xs text-sm leading-relaxed text-white/80">
            {isIn ? t('gate.welcomeBackText') : t('gate.welcomeNewText')}
          </p>
        </div>
      </div>
    </div>
  )
}

/**
 * Full-screen sign-in gate. Shown instead of the app whenever the cloud backend is configured but
 * no Supabase session exists, so the player stays locked until the user authenticates.
 *
 * On desktop it is a single glassmorphic panel split in two: the accent-tinted brand showcase and
 * the form. Switching between Sign in and Create account slides the brand panel across and brings
 * the matching form to the opposite side (`transition-transform duration-500 ease-in-out`). On
 * mobile the slide is dropped for a compact, single-column card with a cross-fading form. Both
 * layouts read the live theme tokens, so they adapt to Light and Dark.
 */
export function AuthGate() {
  const t = useT()
  const [mode, setMode] = useState<Mode>('in')

  return (
    <div className="fixed inset-0 z-[70] overflow-y-auto bg-base text-fg">
      {/* Pre-auth language switcher: flip the whole UI language before signing in. */}
      <div className="fixed right-4 top-4 z-30 sm:right-6 sm:top-6">
        <LanguagePicker />
      </div>

      {/* Ambient accent glow, so the landing never reads as a flat sheet. */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -left-32 -top-40 h-96 w-96 rounded-full bg-accent/20 blur-[120px]" />
        <div className="absolute -bottom-40 -right-32 h-96 w-96 rounded-full bg-accent/10 blur-[130px]" />
      </div>

      <div className="relative mx-auto flex min-h-dvh w-full max-w-5xl animate-fade flex-col items-center justify-center px-4 py-10">
        {/* Mobile: compact brand header on a single line, above the card. */}
        <div className="mb-6 flex w-full max-w-sm flex-col items-center gap-2.5 text-center md:hidden">
          <Logo />
          <p className="text-sm leading-relaxed text-dim">{t('gate.tagline')}</p>
        </div>

        {/* Mobile: single-column card with a clean cross-fading form. */}
        <div className="glass relative w-full max-w-sm overflow-hidden rounded-lg shadow-2xl md:hidden">
          <div key={mode} className="animate-fade max-h-[90vh] overflow-y-auto p-6">
            <AuthForm mode={mode} onMode={setMode} />
          </div>
        </div>

        {/* Desktop: unified dual-panel container. The form and the brand panel swap halves. */}
        <div className="glass relative hidden min-h-[560px] w-full max-w-4xl overflow-hidden rounded-xl shadow-2xl md:block">
          <div
            className={`absolute inset-y-0 right-0 z-10 flex w-1/2 items-center justify-center px-10 transition-transform duration-500 ease-in-out motion-reduce:transition-none ${
              mode === 'in' ? 'translate-x-0' : '-translate-x-full'
            }`}
          >
            <div key={mode} className="max-h-[90vh] w-full max-w-sm animate-fade overflow-y-auto py-2">
              <AuthForm mode={mode} onMode={setMode} />
            </div>
          </div>

          <div
            className={`absolute inset-y-0 left-0 z-20 w-1/2 transition-transform duration-500 ease-in-out motion-reduce:transition-none ${
              mode === 'in' ? 'translate-x-0' : 'translate-x-full'
            }`}
          >
            <BrandPanel mode={mode} />
          </div>
        </div>
      </div>
    </div>
  )
}
