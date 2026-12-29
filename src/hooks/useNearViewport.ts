import { useEffect, useRef, useState } from 'react'

/**
 * True once the element comes near the viewport (default: 320 px before it is visible). Used to
 * defer below-the-fold work (network lookups, image-heavy shelves) until the user scrolls close, so
 * the first Home paint stays light on phones. Falls back to a short timer when IntersectionObserver
 * is unavailable.
 */
export function useNearViewport<T extends HTMLElement>(rootMargin = '320px 0px') {
  const ref = useRef<T | null>(null)
  const [near, setNear] = useState(false)

  useEffect(() => {
    if (near) return
    const node = ref.current
    if (!node) return
    if (typeof IntersectionObserver === 'undefined') {
      const timer = window.setTimeout(() => setNear(true), 800)
      return () => window.clearTimeout(timer)
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true)
          observer.disconnect()
        }
      },
      { rootMargin },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [near, rootMargin])

  return { ref, near }
}
