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
    <form onSubmit={submit} className={stacked ? 'flex flex-col gap-3' : 'flex items-center gap-2'}>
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
        className={`rounded-sm border border-line bg-base px-3 text-[16px] text-fg placeholder:text-dim focus:border-line-strong md:text-sm ${
          stacked ? 'h-10 w-full' : 'h-9 min-w-0 flex-1'
        }`}
      />
      <div className={stacked ? 'flex items-center justify-end gap-2' : 'flex items-center gap-2'}>
        <button
          type="submit"
          disabled={!value.trim()}
          className="h-9 rounded-sm bg-accent px-4 text-sm font-medium text-on-accent disabled:opacity-40"
        >
          {submitLabel}
        </button>
        <button type="button" onClick={onCancel} className="h-9 px-3 text-sm text-dim transition-colors hover:text-fg">
          {t('action.cancel')}
        </button>
      </div>
    </form>
  )
}