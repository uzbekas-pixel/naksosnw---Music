import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useExitPresence } from '@/hooks/useExitPresence'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { useT } from '@/lib/i18n'

interface ConfirmDialogProps {
  title: string
  body: string
  confirmLabel: string
  busy?: boolean
  error?: string | null
  choiceLabel?: string
  choiceDescription?: string
  choiceChecked?: boolean
  onChoiceChange?: (checked: boolean) => void
  onConfirm: () => void
  onCancel: () => void
}

/** Accessible destructive-action confirmation with Cancel focused by default. */
export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  busy = false,
  error = null,
  choiceLabel,
  choiceDescription,
  choiceChecked = false,
  onChoiceChange,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const t = useT()
  const titleId = useId()
  const bodyId = useId()
  const cancelRef = useRef<HTMLButtonElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const { closing, requestClose } = useExitPresence(onCancel)
  useDialogFocus(true, dialogRef, { initialFocusRef: cancelRef })

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) requestClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, requestClose])

  return createPortal(
    <div
      ref={dialogRef}
      className="stage-backdrop fixed inset-0 z-[140] flex items-center justify-center p-3 sm:p-4"
      data-closing={closing ? 'true' : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) requestClose()
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className="stage-shell flex w-full min-w-0 max-w-sm flex-col overflow-hidden rounded-3xl p-4 text-fg sm:p-5"
      >
        <h2 id={titleId} className="break-words text-base font-semibold tracking-tight text-fg">
          {title}
        </h2>
        <p id={bodyId} className="mt-2 break-words text-xs leading-relaxed text-dim">
          {body}
        </p>
        {choiceLabel && onChoiceChange && (
          <label
            className={`mt-3 flex min-w-0 items-start gap-2.5 rounded-2xl border p-3 transition-colors motion-reduce:transition-none ${
              choiceChecked
                ? 'border-red-400/35 bg-red-500/[0.08]'
                : 'border-line/70 bg-fg/[0.03]'
            } ${busy ? 'cursor-not-allowed opacity-70' : 'cursor-pointer hover:border-line-strong'}`}
          >
            <input
              type="checkbox"
              checked={choiceChecked}
              disabled={busy}
              onChange={(event) => onChoiceChange(event.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--color-accent)] disabled:cursor-not-allowed"
            />
            <span className="min-w-0 flex-1">
              <span className="block break-words text-xs font-medium text-fg">{choiceLabel}</span>
              {choiceDescription && (
                <span className="mt-0.5 block break-words text-[11px] leading-relaxed text-dim">
                  {choiceDescription}
                </span>
              )}
            </span>
          </label>
        )}
        {error && (
          <p role="alert" className="mt-3 break-words rounded-xl border border-red-400/25 bg-red-500/10 px-3 py-2 text-[11px] leading-relaxed text-red-200">
            {error}
          </p>
        )}
        <div className="mt-5 flex min-w-0 flex-wrap items-center justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            disabled={busy || closing}
            onClick={requestClose}
            className="inline-flex h-10 min-w-0 items-center justify-center rounded-full border border-line px-4 text-xs font-medium text-fg transition-colors hover:bg-fg/[0.06] disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/80"
          >
            {t('chat.cancel')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className="inline-flex h-10 min-w-0 items-center justify-center rounded-full bg-red-500 px-4 text-xs font-semibold text-white transition-transform duration-100 active:scale-[0.98] disabled:opacity-50 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400/80"
          >
            <span className="min-w-0 truncate">{busy ? t('chat.deleting') : confirmLabel}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
