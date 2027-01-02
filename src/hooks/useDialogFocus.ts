import { useEffect, type RefObject } from 'react'

/**
 * Shared focus management for modal / sheet dialogs.
 *
 * While `open` is true:
 *  - focus moves into the dialog (the first focusable control, or the container itself),
 *  - Tab / Shift+Tab stay inside the dialog (focus trap),
 *  - everything outside the dialog in the page is marked `inert`, so background controls are
 *    unreachable by keyboard and screen readers.
 *
 * On close / unmount focus returns to the element that had it before the dialog opened. Escape and
 * swipe-to-close handlers stay in each component, so gestures keep working unchanged. Multiple
 * stacked dialogs are supported: the most recently opened one owns the focus trap and all open
 * dialog subtrees stay non-inert.
 */

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

interface Trap {
  container: HTMLElement
  restore: HTMLElement | null
}

const stack: Trap[] = []
/** Elements we marked inert, with their previous inert attribute value (null = absent). */
const inerted = new Map<Element, string | null>()

function focusableIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute('disabled') || el.getAttribute('aria-hidden') === 'true') return false
    if (el.tabIndex < 0) return false
    if (el.closest('[inert]')) return false
    return el.getClientRects().length > 0
  })
}

/** Mark every sibling branch outside the open dialogs inert; restore previous state first. */
function updateInert(): void {
  for (const [el, previous] of inerted) {
    if (previous === null) el.removeAttribute('inert')
    else el.setAttribute('inert', previous)
  }
  inerted.clear()

  const containers = stack.map((trap) => trap.container).filter((el) => el.isConnected)
  if (containers.length === 0) return

  for (const container of containers) {
    let node: Element | null = container
    while (node && node !== document.body && node.parentElement) {
      const parent: Element = node.parentElement
      for (const sibling of Array.from(parent.children)) {
        if (sibling === node) continue
        if (containers.some((other) => sibling.contains(other))) continue
        if (sibling.hasAttribute('inert')) continue
        inerted.set(sibling, sibling.getAttribute('inert'))
        sibling.setAttribute('inert', '')
      }
      node = parent
    }
  }
}

export interface DialogFocusOptions {
  /** Element that should receive focus first (e.g. a form field). Defaults to the first control. */
  initialFocusRef?: RefObject<HTMLElement | null>
}

export function useDialogFocus(
  open: boolean,
  ref: RefObject<HTMLElement | null>,
  options: DialogFocusOptions = {},
): void {
  const initialFocusRef = options.initialFocusRef
  useEffect(() => {
    if (!open) return
    const container = ref.current
    if (!container) return

    const restore = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const trap: Trap = { container, restore }
    stack.push(trap)
    updateInert()

    const focusFirst = () => {
      if (!container.isConnected) return
      const target = initialFocusRef?.current ?? focusableIn(container)[0] ?? container
      if (target === container && !container.hasAttribute('tabindex')) container.setAttribute('tabindex', '-1')
      try {
        target.focus({ preventScroll: true })
      } catch {
        target.focus()
      }
    }
    const raf = requestAnimationFrame(focusFirst)

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return
      // Only the top-most dialog traps Tab.
      if (stack[stack.length - 1] !== trap) return
      const items = focusableIn(container)
      if (items.length === 0) {
        event.preventDefault()
        container.focus()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement
      if (event.shiftKey) {
        if (active === first || !container.contains(active)) {
          event.preventDefault()
          last.focus()
        }
      } else if (active === last || !container.contains(active)) {
        event.preventDefault()
        first.focus()
      }
    }
    container.addEventListener('keydown', onKeyDown)

    return () => {
      cancelAnimationFrame(raf)
      container.removeEventListener('keydown', onKeyDown)
      const index = stack.indexOf(trap)
      if (index >= 0) stack.splice(index, 1)
      updateInert()
      const target = trap.restore
      if (target && target.isConnected && !target.closest('[inert]')) {
        requestAnimationFrame(() => {
          try {
            target.focus({ preventScroll: true })
          } catch {
            // The trigger may have been removed in the meantime; nothing to restore then.
          }
        })
      }
    }
  }, [open, ref, initialFocusRef])
}
