import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { usePlayer } from '@/store/player'
import { useProgress } from '@/store/progress'

const SEEK_STEP = 5 // seconds

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return (
    target.isContentEditable ||
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  )
}

/** Space: play/pause · ←/→: seek ∓5s · M: mute · /: search. Ignored while typing. */
export function useGlobalShortcuts() {
  const navigate = useNavigate()
  const { pathname } = useLocation()

  useEffect(() => {
    const focusSearch = () => {
      const input = document.querySelector<HTMLInputElement>('input[data-search]')
      input?.focus()
      input?.select()
    }

    const onKey = (e: KeyboardEvent) => {
      // defaultPrevented: a focused slider already handled its own arrow keys.
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return
      const player = usePlayer.getState()
      const target = e.target as HTMLElement | null

      switch (e.key) {
        case ' ':
        case 'Spacebar': {
          if (e.repeat || !player.current) return
          // Buttons, links, rows and sliders handle Space themselves.
          if (target?.closest('button, a, [role="button"], [role="slider"], [role^="menuitem"]')) return
          e.preventDefault()
          player.togglePlay()
          return
        }
        case 'ArrowLeft':
        case 'ArrowRight': {
          if (!player.current || target?.closest('[role="slider"], [role="menu"]')) return
          e.preventDefault()
          const delta = e.key === 'ArrowRight' ? SEEK_STEP : -SEEK_STEP
          player.seek(useProgress.getState().currentTime + delta) // seek() clamps and updates the store synchronously
          return
        }
        case 'm':
        case 'M': {
          if (e.repeat) return
          e.preventDefault()
          player.toggleMute()
          return
        }
        case '/': {
          if (e.repeat) return
          e.preventDefault()
          if (pathname === '/') focusSearch()
          else {
            navigate('/')
            window.setTimeout(focusSearch, 60)
          }
          return
        }
      }
    }

    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, pathname])
}