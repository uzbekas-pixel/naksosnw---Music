import { useRef } from 'react'
import { PlusIcon } from '@/components/icons-extra'
import { useT } from '@/lib/i18n'
import { FILE_ACCEPT, pickAudioFiles } from '@/services/audioMeta'
import { useLocalTracks } from '@/store/localTracks'

interface Props {
  /** full: amber call to action. fab: circular frosted floating button (icon only). */
  variant?: 'full' | 'fab'
}

export function AddTracksButton({ variant = 'full' }: Props) {
  const t = useT()
  const inputRef = useRef<HTMLInputElement>(null)
  const supported = useLocalTracks((s) => s.supported)
  const busy = useLocalTracks((s) => s.importing !== null)
  if (!supported) return null

  /**
   * Prefer the File System Access API (no Android "Voice Recorder" intent chooser). Anything else —
   * unsupported browser, cancellation — drops back to the hidden `<input type="file">`.
   */
  const pick = async () => {
    const files = await pickAudioFiles()
    if (files && files.length > 0) {
      void useLocalTracks.getState().importFiles(files)
      return
    }
    inputRef.current?.click()
  }

  const style =
    variant === 'fab'
      ? 'h-14 w-14 rounded-full border border-accent/40 bg-raised/60 text-accent shadow-[0_8px_28px_rgba(0,0,0,0.5),0_0_22px_-4px_var(--color-accent)] backdrop-blur-md hover:scale-105 hover:border-accent hover:bg-raised/80 active:scale-95'
      : 'h-10 gap-2 rounded-sm bg-accent px-4 text-sm font-medium text-on-accent hover:opacity-90'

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
        onClick={() => {
          void pick()
        }}
        className={`inline-flex items-center justify-center transition duration-200 ease-out disabled:opacity-40 ${style}`}
      >
        <PlusIcon size={variant === 'fab' ? 22 : 14} />
        {variant !== 'fab' && t('action.addTracks')}
      </button>
    </>
  )
}