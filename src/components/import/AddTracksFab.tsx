import { useLocation } from 'react-router-dom'
import { AddTracksButton } from '@/components/import/AddTracksButton'

/** The two primary tabs; importing tracks only makes sense while one of them is showing. */
const TABS = ['/', '/albums']

interface Props {
  /** Lifts the button clear of the bottom player bar whenever that bar is showing. */
  raised: boolean
}

/**
 * Circular floating action button that replaces the old header "+" on the two primary tabs.
 * Mounted once by the shell, so it keeps its position across route changes.
 */
export function AddTracksFab({ raised }: Props) {
  const { pathname } = useLocation()
  if (!TABS.includes(pathname)) return null

  return (
    // z-[35]: above the page content, below the library drawer (z-45) and every sheet.
    <div
      data-onboard="add-tracks"
      className={`fixed right-4 z-[35] transition-[bottom] duration-300 ease-out motion-reduce:transition-none sm:right-6 lg:right-8 ${
        raised
          ? 'bottom-[calc(var(--spacing-player)+env(safe-area-inset-bottom)+1rem)]'
          : 'bottom-[calc(env(safe-area-inset-bottom)+1rem)]'
      }`}
    >
      <AddTracksButton variant="fab" />
    </div>
  )
}
