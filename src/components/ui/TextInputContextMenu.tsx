import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { EmojiPicker } from '@/components/chat/EmojiPicker'
import { useT, type TKey } from '@/lib/i18n'

type TextField = HTMLInputElement | HTMLTextAreaElement

interface OpenMenu {
  field: TextField
  x: number
  y: number
  start: number
  end: number
  selected: string
}

/** Input types that never hold editable text, so they keep the browser's own handling. */
const NON_TEXT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'date',
  'datetime-local',
  'file',
  'hidden',
  'image',
  'month',
  'radio',
  'range',
  'reset',
  'submit',
  'time',
  'week',
])

/** Input types where an emoji picker makes sense. */
const EMOJI_TYPES = new Set(['text', 'search', 'email', 'url', 'tel'])

function inputType(field: TextField): string {
  if (field instanceof HTMLTextAreaElement) return 'textarea'
  return (field.getAttribute('type') ?? 'text').toLowerCase() || 'text'
}

function isTextField(field: TextField): boolean {
  if (field instanceof HTMLTextAreaElement) return true
  return !NON_TEXT_TYPES.has(inputType(field))
}

function supportsEmoji(field: TextField): boolean {
  const type = inputType(field)
  return type === 'textarea' || EMOJI_TYPES.has(type)
}

/** Read the caret/selection range; some input types throw on selectionStart, so guard it. */
function readRange(field: TextField): { start: number; end: number } {
  const length = field.value.length
  try {
    const start = field.selectionStart ?? length
    const end = field.selectionEnd ?? start
    return { start: Math.max(0, Math.min(start, length)), end: Math.max(0, Math.min(end, length)) }
  } catch {
    return { start: length, end: length }
  }
}

function focusField(field: TextField, start: number, end: number): void {
  if (!field.isConnected) return
  try {
    field.focus({ preventScroll: true })
  } catch {
    field.focus()
  }
  const length = field.value.length
  const from = Math.max(0, Math.min(start, length))
  const to = Math.max(from, Math.min(end, length))
  try {
    field.setSelectionRange(from, to)
  } catch {
    try {
      field.select()
    } catch {
      /* selection is unavailable on this field type */
    }
  }
}

/** Write text into the field, replacing [start, end). Prefers the native editing command so
 * React controlled inputs receive a real input event; falls back to the value setter. */
function replaceRange(field: TextField, start: number, end: number, text: string): boolean {
  if (!field.isConnected) return false
  focusField(field, start, end)
  const length = field.value.length
  const from = Math.max(0, Math.min(start, length))
  const to = Math.max(from, Math.min(end, length))
  try {
    if (document.execCommand('insertText', false, text)) return true
  } catch {
    /* fall through to the value setter below */
  }
  try {
    const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
    if (!setter) return false
    const next = `${field.value.slice(0, from)}${text}${field.value.slice(to)}`
    setter.call(field, next)
    field.dispatchEvent(new Event('input', { bubbles: true }))
    const caret = from + text.length
    try {
      field.setSelectionRange(caret, caret)
    } catch {
      /* keep the caret where the browser places it */
    }
    return true
  } catch {
    return false
  }
}

async function copyText(field: TextField, start: number, end: number, text: string): Promise<boolean> {
  if (!text) return false
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* permission or insecure context: use the in-document fallback below */
  }
  try {
    focusField(field, start, end)
    if (field.isConnected && document.execCommand('copy')) return true
  } catch {
    /* fall through to the temporary textarea below */
  }
  try {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    area.style.pointerEvents = 'none'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

async function readClipboard(field: TextField, start: number, end: number): Promise<string | null> {
  try {
    if (navigator.clipboard?.readText) {
      const value = await navigator.clipboard.readText()
      return typeof value === 'string' ? value : null
    }
  } catch {
    /* permission denied: try the legacy paste command */
  }
  try {
    focusField(field, start, end)
    if (field.isConnected && document.execCommand('paste')) {
      // execCommand pasted directly into the field, so there is nothing more to insert.
      return ''
    }
  } catch {
    /* no clipboard access */
  }
  return null
}

/**
 * Project-wide custom context menu for text fields. One instance listens for `contextmenu` on
 * every editable `<input>` and `<textarea>` (document capture), suppresses the browser menu and
 * shows a theme-aware menu with Undo, Cut, Copy, Paste, Select all and an emoji picker. The menu is
 * portalled to the body, clamped inside the viewport and dismisses on outside click, Escape,
 * scroll, resize or a selection change. Non-text fields and message-bubble menus on `div`s are
 * never intercepted, so chat bubble menus keep working without conflicts.
 */
export function TextInputContextMenu() {
  const t = useT()
  const [menu, setMenu] = useState<OpenMenu | null>(null)
  const [view, setView] = useState<'actions' | 'emoji'>('actions')
  const [notice, setNotice] = useState<TKey | null>(null)
  const menuRef = useRef<HTMLDivElement>(null)

  const close = () => {
    setMenu(null)
    setView('actions')
    setNotice(null)
  }

  // Intercept right-clicks on text fields anywhere in the app.
  useEffect(() => {
    const onContextMenu = (event: MouseEvent) => {
      const target = event.target as Element | null
      if (!target || typeof target.closest !== 'function') return
      // Our own emoji search box and any opt-out field keep native behavior.
      if (target.closest('[data-text-input-menu]')) return
      if (target.closest('[data-native-context-menu]')) return
      const field = target.closest('input, textarea') as TextField | null
      if (!field || !isTextField(field)) return
      if (field.disabled) return
      event.preventDefault()
      event.stopPropagation()
      const { start, end } = readRange(field)
      setView('actions')
      setNotice(null)
      setMenu({
        field,
        x: event.clientX,
        y: event.clientY,
        start,
        end,
        selected: field.value.slice(start, end),
      })
    }
    document.addEventListener('contextmenu', onContextMenu, true)
    return () => document.removeEventListener('contextmenu', onContextMenu, true)
  }, [])

  // Dismiss on outside press, Escape, scroll, resize, or a caret/selection change in the field.
  useEffect(() => {
    if (!menu) return
    const { field, start, end } = menu
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && menuRef.current?.contains(target)) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      close()
      focusField(field, start, end)
    }
    const onScroll = () => close()
    const onResize = () => close()
    const onSelectionChange = () => {
      if (document.activeElement !== field) return
      const range = readRange(field)
      if (range.start !== start || range.end !== end) close()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    document.addEventListener('selectionchange', onSelectionChange)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
      document.removeEventListener('selectionchange', onSelectionChange)
    }
  }, [menu])

  // Keep the portal menu fully inside the viewport (no clipping, no horizontal overflow).
  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return
    const el = menuRef.current
    const rect = el.getBoundingClientRect()
    const margin = 8
    const vw = window.innerWidth
    const vh = window.innerHeight
    const left = Math.max(margin, Math.min(menu.x, vw - rect.width - margin))
    const top = Math.max(margin, Math.min(menu.y, vh - rect.height - margin))
    el.style.left = `${left}px`
    el.style.top = `${top}px`
    el.style.visibility = 'visible'
  }, [menu, view, notice])

  // Move keyboard focus into the menu, or into the emoji search box when the picker opens.
  useEffect(() => {
    if (!menu) return
    if (view === 'emoji') {
      menuRef.current?.querySelector<HTMLInputElement>('input')?.focus()
      return
    }
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])')?.focus()
  }, [menu, view])

  if (!menu) return null

  const { field, start, end, selected } = menu
  const type = inputType(field)
  const isPassword = type === 'password'
  const readOnly = field.readOnly
  const hasSelection = selected.length > 0 && !isPassword
  const canCopy = hasSelection
  const canCut = hasSelection && !readOnly
  const canPaste = !readOnly
  const canUndo = !readOnly
  const canSelectAll = field.value.length > 0
  const canEmoji = !readOnly && supportsEmoji(field)

  const itemClass =
    'flex min-h-10 w-full min-w-0 items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-fg transition-colors hover:bg-fg/[0.07] disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/80'

  const moveFocus = (direction: 1 | -1) => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [],
    )
    if (items.length === 0) return
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement)
    const nextIndex = currentIndex < 0 ? 0 : (currentIndex + direction + items.length) % items.length
    items[nextIndex]?.focus()
  }

  const runUndo = () => {
    if (!field.isConnected) return close()
    focusField(field, start, end)
    try {
      document.execCommand('undo')
    } catch {
      /* undo is best-effort when the browser does not support the command */
    }
    close()
  }

  const runCopy = async () => {
    await copyText(field, start, end, selected)
    close()
  }

  const runCut = async () => {
    const copied = await copyText(field, start, end, selected)
    if (!copied) {
      setNotice('inputMenu.clipboardFailed')
      return
    }
    replaceRange(field, start, end, '')
    close()
  }

  const runPaste = async () => {
    if (!field.isConnected) return close()
    const value = await readClipboard(field, start, end)
    if (value === null) {
      setNotice('inputMenu.clipboardFailed')
      return
    }
    if (value.length > 0) replaceRange(field, start, end, value)
    close()
  }

  const runSelectAll = () => {
    if (!field.isConnected) return close()
    focusField(field, 0, field.value.length)
    close()
  }

  const insertEmoji = (emoji: string) => {
    if (!field.isConnected) return close()
    replaceRange(field, start, end, emoji)
    close()
  }

  return createPortal(
    <div
      ref={menuRef}
      data-text-input-menu=""
      role="menu"
      aria-label={t('inputMenu.label')}
      onKeyDown={(event) => {
        if (event.key === 'ArrowDown') {
          event.preventDefault()
          moveFocus(1)
        } else if (event.key === 'ArrowUp') {
          event.preventDefault()
          moveFocus(-1)
        }
      }}
      style={{ left: menu.x, top: menu.y, visibility: 'hidden' }}
      className={`fixed z-[150] min-w-0 max-w-[calc(100vw-1rem)] animate-fade overflow-hidden rounded-2xl border border-line bg-raised/95 p-1.5 text-sm shadow-[0_18px_50px_rgba(0,0,0,0.55)] backdrop-blur-xl ${
        view === 'emoji' ? 'w-[min(20rem,calc(100vw-1rem))]' : 'w-[min(13.5rem,calc(100vw-1rem))]'
      }`}
    >
      {view === 'emoji' ? (
        <div className="min-w-0">
          <p className="px-2 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-accent">
            {t('inputMenu.emoji')}
          </p>
          <EmojiPicker onPick={insertEmoji} />
        </div>
      ) : (
        <div className="flex min-w-0 flex-col">
          <button type="button" role="menuitem" disabled={!canUndo} onClick={runUndo} className={itemClass}>
            <span className="min-w-0 truncate">{t('inputMenu.undo')}</span>
          </button>
          <button type="button" role="menuitem" disabled={!canCut} onClick={() => void runCut()} className={itemClass}>
            <span className="min-w-0 truncate">{t('inputMenu.cut')}</span>
          </button>
          <button type="button" role="menuitem" disabled={!canCopy} onClick={() => void runCopy()} className={itemClass}>
            <span className="min-w-0 truncate">{t('inputMenu.copy')}</span>
          </button>
          <button type="button" role="menuitem" disabled={!canPaste} onClick={() => void runPaste()} className={itemClass}>
            <span className="min-w-0 truncate">{t('inputMenu.paste')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!canSelectAll}
            onClick={runSelectAll}
            className={itemClass}
          >
            <span className="min-w-0 truncate">{t('inputMenu.selectAll')}</span>
          </button>
          {canEmoji && (
            <>
              <div className="my-1 h-px bg-line" role="separator" />
              <button
                type="button"
                role="menuitem"
                onClick={() => setView('emoji')}
                className={itemClass}
              >
                <span className="min-w-0 truncate">{t('inputMenu.emoji')}</span>
              </button>
            </>
          )}
          {notice && (
            <p role="alert" className="px-3 pb-1.5 pt-1 text-[11px] leading-snug text-red-400">
              {t(notice)}
            </p>
          )}
        </div>
      )}
    </div>,
    document.body,
  )
}
