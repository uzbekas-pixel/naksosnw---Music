import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { t } from '@/lib/i18n'
import { useLocalTracks } from '@/store/localTracks'
import { usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'
import { actionForKey, useShortcuts } from '@/store/shortcuts'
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
 * Global playback shortcuts, ignored while the user is typing in any field. Every key is resolved
 * through the persisted shortcuts store (`useShortcuts`), so rebinding a key in the cheatsheet takes
 * effect immediately; the defaults are Space: play/pause · ←/→: seek ∓5s · ↑/↓: volume (with a
 * toast) · M: mute · N: next · P: previous · L: lyrics panel · R: repeat · F: full-screen player ·
 * S: settings · /: search · ? (Shift+/): help · Esc: close the open overlay. The media-player
 * convention Alt+←/→: previous/next is kept as a fixed extra alongside the rebindable keys.
 */
export function useGlobalShortcuts() {
  const navigate = useNavigate()
  const bindings = useShortcuts((s) => s.bindings)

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
      const ui = useUi.getState()
      const tell = (message: string) => useLocalTracks.getState().notify('ok', message)

      // Alt + ←/→: previous / next track. Checked first so the plain-arrow seek never sees it.
      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        if (!player.current) return
        e.preventDefault()
        if (e.key === 'ArrowRight') player.next()
        else player.prev()
        return
      }

      // Ctrl/Cmd combos stay with the browser; Alt is reserved for track skipping above.
      if (e.metaKey || e.ctrlKey || e.altKey) return

      const action = actionForKey(bindings, e.key)
      if (!action) return

      switch (action) {
        case 'playPause': {
          if (e.repeat || !player.current) return
          // Buttons, links, rows and sliders handle Space themselves.
          if (target?.closest('button, a, [role="button"], [role="slider"], [role^="menuitem"]')) return
          e.preventDefault()
          player.togglePlay()
          return
        }
        case 'seekBack':
        case 'seekForward': {
          if (!player.current) return
          // A focused slider or menu owns its own arrow keys.
          if (target?.closest('[role="slider"], [role="menu"]')) return
          e.preventDefault()
          // seek() clamps and updates the store synchronously.
          player.seek(useProgress.getState().currentTime + (action === 'seekForward' ? SEEK_STEP : -SEEK_STEP))
          return
        }
        case 'volumeUp':
        case 'volumeDown': {
          if (target?.closest('[role="slider"], [role="menu"]')) return
          e.preventDefault()
          const step = action === 'volumeUp' ? VOLUME_STEP : -VOLUME_STEP
          const level = Math.min(1, Math.max(0, player.volume + step))
          player.setVolume(level)
          // A toast confirms the level even when the mini-bar is hidden or scrolled away.
          tell(t('shortcuts.volumeToast', { n: Math.round(level * 100) }))
          return
        }
        case 'mute': {
          if (e.repeat || !player.current) return
          e.preventDefault()
          player.toggleMute()
          tell(usePlayer.getState().muted ? t('shortcuts.muted') : t('shortcuts.unmuted'))
          return
        }
        case 'next': {
          if (e.repeat || !player.current) return
          e.preventDefault()
          player.next()
          return
        }
        case 'prev': {
          if (e.repeat || !player.current) return
          e.preventDefault()
          player.prev()
          return
        }
        case 'lyrics': {
          if (e.repeat || !player.current) return
          e.preventDefault()
          // Open the player first when it is closed, so "L" always lands on the lyrics panel.
          if (ui.nowPlayingOpen) useUi.getState().toggleLyrics()
          else {
            ui.openNowPlaying()
            ui.openLyrics()
          }
          return
        }
        case 'repeat': {
          if (e.repeat) return
          e.preventDefault()
          player.cycleRepeat()
          return
        }
        case 'fullscreen': {
          if (e.repeat || !player.current) return
          e.preventDefault()
          if (ui.nowPlayingOpen) ui.closeNowPlaying()
          else ui.openNowPlaying()
          return
        }
        case 'settings': {
          if (e.repeat) return
          e.preventDefault()
          navigate('/settings')
          return
        }
        case 'search': {
          if (e.repeat) return
          e.preventDefault()
          // The track list lives in the drawer now, so reveal it and focus its search field.
          ui.openLibrary()
          window.setTimeout(focusSearch, 60)
          return
        }
        case 'help': {
          if (e.repeat) return
          e.preventDefault()
          if (ui.shortcutsOpen) ui.closeShortcuts()
          else ui.openShortcuts()
          return
        }
        case 'close': {
          // Overlays (now-playing, sheets, menus, the help dialog) close themselves on Escape via
          // their own handlers; only step in for the library drawer, and only when nothing else is
          // on top, so a single press unwinds exactly one layer.
          const overlayOpen =
            ui.nowPlayingOpen || ui.shortcutsOpen || ui.gameOpen || ui.profileOpen || ui.authOpen || ui.queueOpen
          if (overlayOpen) return
          if (ui.libraryOpen) ui.closeLibrary()
          return
        }
      }
    }

    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, bindings])
}
