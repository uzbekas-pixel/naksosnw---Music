import { useState } from 'react'
import type { FormEvent } from 'react'
import { useT } from '@/lib/i18n'
import { useLocalTracks } from '@/store/localTracks'

/**
 * Paste-a-link / search entry for the library. Whatever the user pastes — a playlist, album or
 * track link, or a plain search phrase — is resolved to playable tracks and queued into the
 * library. The actual work, its progress and its cancel button live in the shared import toast.
 */
export function ImportLinkForm({ onClose }: { onClose: () => void }) {
  const t = useT()
  const [value, setValue] = useState('')
  const busy = useLocalTracks((s) => s.importing !== null)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const input = value.trim()
    if (!input || busy) return
    void useLocalTracks.getState().importFromUrl(input)
    setValue('')
    onClose() // progress + cancel are surfaced by the shared toast
  }

  return (
    <form onSubmit={submit} className="rounded-sm border border-line bg-raised p-3">
      <div className="flex items-center gap-2">
        <input
          type="text"
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              onClose()
            }
          }}
          placeholder={t('import.linkPlaceholder')}
          aria-label={t('import.link')}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          className="h-10 min-w-0 flex-1 rounded-sm border border-line bg-base px-3 text-[16px] text-fg placeholder:text-dim focus:border-line-strong md:text-sm"
        />
        <button
          type="submit"
          disabled={busy || !value.trim()}
          className="h-10 shrink-0 rounded-sm bg-accent px-4 text-sm font-medium text-on-accent transition-opacity disabled:opacity-40"
        >
          {t('import.linkSubmit')}
        </button>
      </div>
      <p className="mt-2 text-xs text-dim">{t('import.linkHint')}</p>
    </form>
  )
}
