import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useT } from '@/lib/i18n'

interface Props {
  initial?: string
  submitLabel: string
  placeholder?: string
  /** Stack input and buttons vertically (for narrow menus). */
  stacked?: boolean
  onSubmit: (name: string) => void
  onCancel: () => void
}

export function PlaylistNameForm({ initial = '', submitLabel, placeholder, stacked = false, onSubmit, onCancel }: Props) {
  const t = useT()
  const [value, setValue] = useState(initial)
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const name = value.trim()
    if (name) onSubmit(name)
  }

  return (
    <form onSubmit={submit} className={stacked ? 'flex min-w-0 flex-col gap-4' : 'flex min-w-0 items-center gap-2'}>
      <input
        ref={ref}
        value={value}
        maxLength={60}
        placeholder={placeholder ?? t('playlist.namePlaceholder')}
        aria-label={t('playlist.namePlaceholder')}
        autoComplete="off"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            onCancel()
          }
        }}
        className={`min-w-0 rounded-xl border border-line/80 bg-base/70 px-3.5 text-[16px] text-fg placeholder:text-dim transition-[border-color,box-shadow] focus:border-accent/60 focus:ring-2 focus:ring-accent/20 focus:outline-none md:text-sm ${
          stacked ? 'h-11 w-full' : 'h-10 flex-1'
        }`}
      />
      <div className={stacked ? 'flex items-center justify-end gap-2' : 'flex shrink-0 items-center gap-2'}>
        <button
          type="button"
          onClick={onCancel}
          className="h-10 rounded-full border border-line bg-fg/[0.03] px-4 text-sm text-dim transition-colors hover:border-line-strong hover:bg-fg/[0.06] hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
        >
          {t('action.cancel')}
        </button>
        <button
          type="submit"
          disabled={!value.trim()}
          className="h-10 rounded-full bg-accent px-5 text-sm font-medium text-on-accent shadow-[0_8px_20px_-10px_color-mix(in_srgb,var(--color-accent)_70%,transparent)] transition-[opacity,transform] hover:opacity-90 active:scale-[0.98] disabled:opacity-40 disabled:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80 motion-reduce:transition-none"
        >
          {submitLabel}
        </button>
      </div>
    </form>
  )
}
