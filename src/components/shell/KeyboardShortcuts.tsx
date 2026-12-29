import { useEffect, useRef } from 'react'
import { useDialogFocus } from '@/hooks/useDialogFocus'
import { CloseIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/IconButton'
import { useT, type TKey } from '@/lib/i18n'
import { useUi } from '@/store/ui'
import { eventKey, useShortcuts, type ShortcutAction } from '@/store/shortcuts'

interface Shortcut {
  action: ShortcutAction
  label: TKey
}

interface Group {
  title: TKey
  items: Shortcut[]
}

/** Playback actions first, then the navigation ones — mirrors the store's action list. */
const GROUPS: Group[] = [
  {
    title: 'shortcuts.group.playback',
    items: [
      { action: 'playPause', label: 'shortcuts.playPause' },
      { action: 'seekBack', label: 'shortcuts.seekBack' },
      { action: 'seekForward', label: 'shortcuts.seekForward' },
      { action: 'volumeUp', label: 'shortcuts.volumeUp' },
      { action: 'volumeDown', label: 'shortcuts.volumeDown' },
      { action: 'mute', label: 'shortcuts.mute' },
      { action: 'next', label: 'shortcuts.nextTrack' },
      { action: 'prev', label: 'shortcuts.prevTrack' },
      { action: 'lyrics', label: 'shortcuts.lyrics' },
      { action: 'repeat', label: 'shortcuts.repeat' },
      { action: 'shuffle', label: 'shortcuts.shuffle' },
      { action: 'like', label: 'shortcuts.like' },
    ],
  },
  {
    title: 'shortcuts.group.navigation',
    items: [
      { action: 'fullscreen', label: 'shortcuts.fullscreen' },
      { action: 'queue', label: 'shortcuts.queue' },
      { action: 'settings', label: 'shortcuts.settings' },
      { action: 'search', label: 'shortcuts.search' },
      { action: 'help', label: 'shortcuts.help' },
      { action: 'close', label: 'shortcuts.close' },
    ],
  },
]

/** Readable labels for the raw `KeyboardEvent.key` values a row can hold. */
const KEY_LABELS: Record<string, string> = {
  ' ': 'Space',
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
  Enter: '↵',
  Backspace: '⌫',
  Tab: 'Tab',
  Delete: 'Del',
}

function displayKey(key: string): string {
  if (!key) return '—'
  const known = KEY_LABELS[key]
  if (known) return known
  return key.length === 1 ? key.toUpperCase() : key
}

/** A lone modifier press is not a bindable target. */
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'])

/** Cheatsheet of every global shortcut; click a key to rebind it. Toggled from anywhere with "H". */
export function KeyboardShortcuts() {
  const t = useT()
  const open = useUi((s) => s.shortcutsOpen)
  const close = useUi((s) => s.closeShortcuts)

  const bindings = useShortcuts((s) => s.bindings)
  const rebinding = useShortcuts((s) => s.rebinding)
  const startRebind = useShortcuts((s) => s.startRebind)
  const cancelRebind = useShortcuts((s) => s.cancelRebind)
  const assign = useShortcuts((s) => s.assign)
  const reset = useShortcuts((s) => s.reset)
  const dialogRef = useRef<HTMLDivElement>(null)
  useDialogFocus(open, dialogRef)

  useEffect(() => {
    if (!open) return
    // Capture phase so a press is claimed here before the global shortcut handler (which listens
    // while bubbling) can act on it.
    const onKey = (e: KeyboardEvent) => {
      if (rebinding) {
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'Escape') cancelRebind()
        else if (!MODIFIER_KEYS.has(e.key)) assign(rebinding, eventKey(e))
        return
      }
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [open, rebinding, close, cancelRebind, assign])

  const handleClose = () => {
    if (rebinding) cancelRebind()
    close()
  }

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={t('shortcuts.title')}
      inert={!open}
      className={`fixed inset-0 z-[70] grid place-items-center p-4 ${open ? '' : 'pointer-events-none'}`}
    >
      <div
        aria-hidden="true"
        onClick={handleClose}
        className={`absolute inset-0 bg-black/60 backdrop-blur-sm transition-opacity duration-200 motion-reduce:transition-none ${
          open ? 'opacity-100' : 'opacity-0'
        }`}
      />
      <div
        className={`relative flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-md border border-line bg-raised text-fg shadow-2xl transition-all duration-200 motion-reduce:transition-none ${
          open ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0'
        }`}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="text-sm font-medium uppercase tracking-wider text-fg">{t('shortcuts.title')}</h2>
          <IconButton label={t('action.close')} size="sm" onClick={handleClose}>
            <CloseIcon size={20} />
          </IconButton>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {GROUPS.map((group) => (
            <section key={group.title} className="mb-4 last:mb-0">
              <h3 className="mb-2 font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{t(group.title)}</h3>
              <ul className="space-y-1">
                {group.items.map((item) => {
                  const capturing = rebinding === item.action
                  return (
                    <li key={item.action} className="flex items-center justify-between gap-4 py-1">
                      <span className="text-sm text-fg">{t(item.label)}</span>
                      <button
                        type="button"
                        aria-label={t('shortcuts.rebindAria', { name: t(item.label) })}
                        aria-pressed={capturing}
                        onClick={(e) => {
                          // Drop focus so the very next Space/Enter rebinds instead of re-clicking.
                          e.currentTarget.blur()
                          startRebind(item.action)
                        }}
                        disabled={rebinding !== null && !capturing}
                        className={`inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-sm border px-1.5 font-mono text-[11px] transition-colors ${
                          capturing
                            ? 'border-accent bg-accent/15 text-accent'
                            : 'border-line bg-raised-2 text-fg hover:border-accent/60 hover:text-accent disabled:opacity-40'
                        }`}
                      >
                        {capturing ? t('shortcuts.pressAnyKey') : displayKey(bindings[item.action])}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>

        <footer className="flex items-center justify-between gap-3 border-t border-line px-4 py-3">
          <p className="text-xs text-dim">{t('shortcuts.editHint')}</p>
          <button
            type="button"
            onClick={reset}
            className="shrink-0 rounded-sm border border-line bg-raised-2 px-2.5 py-1 text-xs text-fg transition-colors hover:border-accent/60 hover:text-accent"
          >
            {t('shortcuts.reset')}
          </button>
        </footer>
      </div>
    </div>
  )
}
