import { useRef } from 'react'
import { PlusIcon } from '@/components/icons-extra'
import { useT } from '@/lib/i18n'
import { FILE_ACCEPT } from '@/services/audioMeta'
import { useLocalTracks } from '@/store/localTracks'

interface Props {
  /** compact: hairline button for the header (icon-only on phones). full: amber call to action. */
  variant?: 'compact' | 'full'
}

export function AddTracksButton({ variant = 'compact' }: Props) {
  const t = useT()
  const inputRef = useRef<HTMLInputElement>(null)
  const supported = useLocalTracks((s) => s.supported)
  const busy = useLocalTracks((s) => s.importing !== null)
  if (!supported) return null

  const style =
    variant === 'full'
      ? 'h-10 gap-2 bg-accent px-4 text-sm font-medium text-[var(--color-base)] hover:opacity-90'
      : 'hairline h-8 gap-1.5 px-2.5 text-xs text-fg hover:bg-raised-2'

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={FILE_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []) // copy before resetting the input
          e.target.value = ''
          if (files.length > 0) void useLocalTracks.getState().importFiles(files)
        }}
      />
      <button
        type="button"
        aria-label={t('action.addTracks')}
        disabled={busy}
        onClick={() => inputRef.current?.click()}
        className={`inline-flex items-center rounded-sm transition-colors disabled:opacity-40 ${style}`}
      >
        <PlusIcon size={14} />
        <span className={variant === 'compact' ? 'hidden sm:inline' : ''}>{t('action.addTracks')}</span>
      </button>
    </>
  )
}