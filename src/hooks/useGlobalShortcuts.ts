import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { t } from '@/lib/i18n'
import { isShortTrack } from '@/services/shortTracks'
import { useLibrary } from '@/store/library'
import { useLocalTracks } from '@/store/localTracks'
import { useOnlineTracks } from '@/store/onlineTracks'
import { usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'
import { actionForKey, eventKey, useShortcuts } from '@/store/shortcuts'
import { useUi } from '@/store/ui'
import { useLikes } from '@/store/likes'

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
 * effect immediately; the defaults are Space: play/pause · ←/→: seek ∓5s · ↑/↓: volume ·
 * M: mute · N: next · P: previous · L: lyrics panel (not for short/preview or Hub tracks) ·
 * R: repeat · Z: shuffle · V: like · Q: queue panel · F: full-screen player · S: settings ·
 * K (or Ctrl/Cmd+K): search · H (or F1): help · Esc: close the open overlay. Letter keys resolve
 * through `event.code`, so they work on English, Russian and Uzbek layouts; the legacy / and ?
 * keys still work. The media-player convention Alt+←/→: previous/next is kept as a fixed extra.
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

      // Ctrl/Cmd + K opens search on every layout; checked before the modifier guard below.
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        if (e.repeat) return
        e.preventDefault()
        if (window.location.pathname !== '/search') navigate('/search')
        window.setTimeout(focusSearch, 80)
        return
      }

      // Ctrl/Cmd combos stay with the browser; Alt is reserved for track skipping above.
      if (e.metaKey || e.ctrlKey || e.altKey) return

      // Layout-independent resolution: prefer the physical key, then fall back to the legacy
      // Shift-dependent search/help keys so older bindings and documentation still work.
      const pressed = eventKey(e)
      let action = actionForKey(bindings, pressed)
      if (!action && e.key === '/') action = 'search'
      if (!action && e.key === '?') action = 'help'
      if (!action && e.key === 'F1') action = 'help'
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
          // The player's own volume control is the single volume indicator; no extra toast.
          player.setVolume(level)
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
          // Hub audio (cartoons, audiobooks, podcasts) and short/preview tracks have no lyrics panel.
          if (player.context?.type === 'hub' || isShortTrack(player.current)) return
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
        case 'shuffle': {
          if (e.repeat) return
          e.preventDefault()
          player.toggleShuffle()
          tell(usePlayer.getState().shuffle ? t('shortcuts.shuffleOn') : t('shortcuts.shuffleOff'))
          return
        }
        case 'queue': {
          if (e.repeat || !player.current) return
          e.preventDefault()
          if (ui.queueOpen) ui.closeQueue()
          else ui.openQueue()
          return
        }
        case 'like': {
          if (e.repeat || !player.current) return
          e.preventDefault()
          const track = player.current
          const likes = useLikes.getState()
          const wasLiked = track.id in likes.likedAt
          if (!wasLiked && !useLibrary.getState().tracksById[track.id]) {
            useOnlineTracks.getState().add([track])
          }
          likes.toggle(track.id)
          tell(t(wasLiked ? 'shortcuts.unliked' : 'shortcuts.liked'))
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
          // Search is a dedicated section; open it and focus its field.
          if (window.location.pathname !== '/search') navigate('/search')
          window.setTimeout(focusSearch, 80)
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
          // their own handlers; Search's own field handles Escape when it has focus.
          return
        }
      }
    }

    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, bindings])
}
