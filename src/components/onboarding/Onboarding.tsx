import { useState } from 'react'
import { Flag } from '@/components/ui/Flag'
import { BrandMark } from '@/components/ui/BrandMark'
import { LANGUAGES, useT } from '@/lib/i18n'
import { useSettings, type Language } from '@/store/settings'
import { useArtistOnboarding } from '@/store/artistOnboarding'
import { useLibrary } from '@/store/library'

/** Set once the language has been picked, so the welcome screen never returns. */
const LANG_KEY = 'monolith_lang_chosen'

/** Offered on first launch, in the order they are shown. */
const OFFERED: Language[] = ['uz', 'ru', 'en']

function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === 'true'
  } catch {
    return true // storage unavailable (private mode): never nag
  }
}

function writeFlag(key: string): void {
  try {
    window.localStorage.setItem(key, 'true')
  } catch {
    // Storage unavailable — the choice still holds for this session.
  }
}

const nativeName = (lang: Language) => LANGUAGES.find((item) => item.value === lang)?.label ?? lang

/**
 * First-run language picker. It is shown once until a language is chosen; the legacy "+" import
 * coachmark tour is retired, so first-time users are never pointed at the old bottom-right button.
 * The artist picker still follows the language choice for a new empty-library listener.
 */
export function Onboarding() {
  const t = useT()
  const [needed, setNeeded] = useState(() => !readFlag(LANG_KEY))

  if (!needed) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('onboarding.welcomeTitle')}
      className="animate-fade fixed inset-0 z-[80] grid place-items-center bg-base p-6"
    >
      <div className="w-full max-w-xs text-center">
        <BrandMark size={30} className="mx-auto mb-5 text-fg" />
        <p className="font-mono text-xs font-medium uppercase tracking-[0.22em] text-fg">naksosnw - Music</p>
        <h1 className="mt-4 text-lg font-medium text-fg">{t('onboarding.welcomeTitle')}</h1>
        <p className="mt-2 text-sm text-dim">{t('onboarding.welcomeBody')}</p>
        <div className="mt-6 flex flex-col gap-2">
          {OFFERED.map((lang) => (
            <button
              key={lang}
              type="button"
              onClick={() => {
                useSettings.getState().setLanguage(lang)
                writeFlag(LANG_KEY)
                // Artist onboarding comes before any import prompt: an empty library picks favorite
                // artists first. The old "+" coachmark is never shown.
                if (!useArtistOnboarding.getState().completed && useLibrary.getState().tracks.length === 0) {
                  useArtistOnboarding.getState().openOnboarding({ launch: false })
                }
                setNeeded(false)
              }}
              className="hairline flex h-11 w-full items-center justify-center gap-2 rounded-sm bg-raised text-sm text-fg transition-colors hover:bg-raised-2 hover:text-accent"
            >
              <Flag lang={lang} size={20} />
              {nativeName(lang)}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
