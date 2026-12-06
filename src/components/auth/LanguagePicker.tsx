import { useEffect, useRef, useState } from 'react'
import { ChevronDownIcon } from '@/components/icons'
import { CheckIcon } from '@/components/icons-extra'
import { LANGUAGES, useT } from '@/lib/i18n'
import { useSettings } from '@/store/settings'

/** Small globe glyph for the trigger; inherits `currentColor`, so the accent applies cleanly. */
function GlobeIcon({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18" />
      <ellipse cx="12" cy="12" rx="4" ry="9" />
    </svg>
  )
}

/**
 * Compact, glassmorphic language switcher. A pill trigger (globe + current native name) opens a
 * small accent-highlighted menu that flips the UI language instantly. Native names never change, so
 * only the accessible label is translated — no hardcoded UI strings.
 */
export function LanguagePicker() {
  const t = useT()
  const language = useSettings((s) => s.language)
  const setLanguage = useSettings((s) => s.setLanguage)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  // Dismiss on outside click or Escape, like any native menu.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const current = LANGUAGES.find((item) => item.value === language) ?? LANGUAGES[0]

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('settings.language')}
        onClick={() => setOpen((v) => !v)}
        className="glass group flex items-center gap-2 rounded-full py-1.5 pl-3 pr-2.5 text-sm text-fg shadow-lg transition-colors hover:border-accent/40 hover:text-accent"
      >
        <GlobeIcon size={15} className="text-accent" />
        <span className="font-medium">{current.label}</span>
        <ChevronDownIcon
          size={16}
          className={`text-dim transition-transform duration-200 motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={t('settings.language')}
          className="glass animate-fade absolute right-0 z-50 mt-2 w-44 overflow-hidden rounded-md p-1 shadow-2xl"
        >
          {LANGUAGES.map((option) => {
            const active = option.value === language
            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  setLanguage(option.value)
                  setOpen(false)
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-sm px-3 py-2 text-left text-sm transition-colors ${
                  active ? 'bg-accent/15 font-medium text-accent' : 'text-fg hover:bg-raised-2 hover:text-accent'
                }`}
              >
                <span>{option.label}</span>
                {active && <CheckIcon size={15} />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
