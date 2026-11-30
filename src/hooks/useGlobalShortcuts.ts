import { useEffect } from 'react'
import { usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'
import { useLikes } from '@/store/likes'
import { useUi } from '@/store/ui'

const SEEK_STEP = 5 // seconds
const VOLUME_STEP = 0.05

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  )
}

/**
 * Global playback shortcuts, ignored while the user is typing in any field:
 * Space: play/pause · ←/→: seek ∓5s (Shift/Ctrl: prev/next) · ↑/↓: volume · M: mute ·
 * L: like · S: shuffle · R: repeat · F: full-screen player · /: search · ?: help.
 */
export function useGlobalShortcuts() {
  useEffect(() => {
    const focusSearch = () => {
      const input = document.querySelector<HTMLInputElement>('input[data-search]')
      input?.focus()
      input?.select()
    }

    const onKey = (e: KeyboardEvent) => {
      // Never hijack keystrokes while typing (inputs, textareas, selects, contentEditable),
      // mid-IME composition, or when a focused control already handled the key.
      if (e.defaultPrevented || e.isComposing || isTyping(e.target)) return

      const target = e.target as HTMLElement | null
      const player = usePlayer.getState()
      // Ctrl/Cmd/Alt combos stay with the browser; Shift is reserved for track skipping.
      const noMod = !e.metaKey && !e.ctrlKey && !e.altKey

      switch (e.key) {
        case ' ':
        case 'Spacebar': {
          if (!noMod || e.repeat || !player.current) return
          // Buttons, links, rows and sliders handle Space themselves.
          if (target?.closest('button, a, [role="button"], [role="slider"], [role^="menuitem"]')) return
          e.preventDefault()
          player.togglePlay()
          return
        }
        case 'ArrowLeft':
        case 'ArrowRight': {
          if (e.metaKey || e.altKey || !player.current) return // leave Cmd/Alt combos to the OS
          // A focused slider or menu owns its own arrow keys.
          if (target?.closest('[role="slider"], [role="menu"]')) return
          e.preventDefault()
          if (e.ctrlKey || e.shiftKey) {
            if (e.key === 'ArrowRight') player.next()
            else player.prev()
          } else {
            const delta = e.key === 'ArrowRight' ? SEEK_STEP : -SEEK_STEP
            player.seek(useProgress.getState().currentTime + delta) // seek() clamps and updates the store synchronously
          }
          return
        }
        case 'ArrowUp':
        case 'ArrowDown': {
          if (!noMod) return
          if (target?.closest('[role="slider"], [role="menu"]')) return
          e.preventDefault()
          player.setVolume(player.volume + (e.key === 'ArrowUp' ? VOLUME_STEP : -VOLUME_STEP))
          return
        }
        case 'm':
        case 'M': {
          if (!noMod || e.repeat || !player.current) return
          e.preventDefault()
          player.toggleMute()
          return
        }
        case 'l':
        case 'L': {
          if (!noMod || e.repeat || !player.current) return
          e.preventDefault()
          useLikes.getState().toggle(player.current.id)
          return
        }
        case 's':
        case 'S': {
          if (!noMod || e.repeat) return
          e.preventDefault()
          player.toggleShuffle()
          return
        }
        case 'r':
        case 'R': {
          if (!noMod || e.repeat) return
          e.preventDefault()
          player.cycleRepeat()
          return
        }
        case 'f':
        case 'F': {
          if (!noMod || e.repeat || !player.current) return
          e.preventDefault()
          if (useUi.getState().nowPlayingOpen) useUi.getState().closeNowPlaying()
          else useUi.getState().openNowPlaying()
          return
        }
        case '?': {
          if (!noMod || e.repeat) return
          e.preventDefault()
          if (useUi.getState().shortcutsOpen) useUi.getState().closeShortcuts()
          else useUi.getState().openShortcuts()
          return
        }
        case '/': {
          if (!noMod || e.shiftKey || e.repeat) return
          e.preventDefault()
          // The track list lives in the drawer now, so reveal it and focus its search field.
          useUi.getState().openLibrary()
          window.setTimeout(focusSearch, 60)
          return
        }
      }
    }

    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
