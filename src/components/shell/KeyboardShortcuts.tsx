import { useEffect } from 'react'
import { CloseIcon } from '@/components/icons'
import { IconButton } from '@/components/ui/IconButton'
import { useT, type TKey } from '@/lib/i18n'
import { useUi } from '@/store/ui'

interface Shortcut {
  keys: string[]
  label: TKey
}

interface Group {
  title: TKey
  items: Shortcut[]
}

const GROUPS: Group[] = [
  {
    title: 'shortcuts.group.playback',
    items: [
      { keys: ['Space'], label: 'shortcuts.playPause' },
      { keys: ['←', '→'], label: 'shortcuts.seek' },
      { keys: ['Shift', '← / →'], label: 'shortcuts.prevNext' },
      { keys: ['↑', '↓'], label: 'shortcuts.volume' },
      { keys: ['M'], label: 'shortcuts.mute' },
      { keys: ['L'], label: 'shortcuts.like' },
      { keys: ['S'], label: 'shortcuts.shuffle' },
      { keys: ['R'], label: 'shortcuts.repeat' },
    ],
  },
  {
    title: 'shortcuts.group.navigation',
    items: [
      { keys: ['F'], label: 'shortcuts.fullscreen' },
      { keys: ['/'], label: 'shortcuts.search' },
      { keys: ['?'], label: 'shortcuts.help' },
    ],
  },
]

/** Cheatsheet of every global shortcut, toggled from anywhere with "?". */
export function KeyboardShortcuts() {
  const t = useT()
  const open = useUi((s) => s.shortcutsOpen)
  const close = useUi((s) => s.closeShortcuts)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('shortcuts.title')}
      inert={!open}
      className={`fixed inset-0 z-[70] grid place-items-center p-4 ${open ? '' : 'pointer-events-none'}`}
    >
      <div
        aria-hidden="true"
        onClick={close}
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
          <IconButton label={t('action.close')} size="sm" onClick={close}>
            <CloseIcon size={20} />
          </IconButton>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {GROUPS.map((group) => (
            <section key={group.title} className="mb-4 last:mb-0">
              <h3 className="mb-2 font-mono text-[11px] uppercase tracking-[0.18em] text-dim">{t(group.title)}</h3>
              <ul className="space-y-1">
                {group.items.map((item) => (
                  <li key={item.label} className="flex items-center justify-between gap-4 py-1">
                    <span className="text-sm text-fg">{t(item.label)}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {item.keys.map((key) => (
                        <kbd
                          key={key}
                          className="inline-flex h-6 min-w-6 items-center justify-center rounded-sm border border-line bg-raised-2 px-1.5 font-mono text-[11px] text-fg"
                        >
                          {key}
                        </kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <p className="mt-3 border-t border-line pt-3 text-xs text-dim">{t('shortcuts.hint')}</p>
        </div>
      </div>
    </div>
  )
}
