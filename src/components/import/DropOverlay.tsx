import { useEffect, useState } from 'react'
import { useT } from '@/lib/i18n'
import { useLocalTracks } from '@/store/localTracks'

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')

export function DropOverlay() {
  const t = useT()
  const [active, setActive] = useState(false)

  useEffect(() => {
    let depth = 0 // dragenter/dragleave fire for every child element

    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth++
      setActive(true)
    }
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault() // required, otherwise the browser rejects the drop
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setActive(false)
    }
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setActive(false)
      void useLocalTracks.getState().importFiles(Array.from(e.dataTransfer?.files ?? []))
    }

    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragover', onOver)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [])

  if (!active) return null

  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-[70] grid place-items-center bg-base/85 backdrop-blur-sm">
      <div className="grid h-[min(60vh,28rem)] w-[min(90vw,40rem)] place-items-center rounded-md border border-dashed border-accent/70">
        <div className="text-center">
          <p className="font-mono text-xs uppercase tracking-[0.22em] text-accent">{t('drop.title')}</p>
          <p className="mt-2 text-sm text-dim">{t('drop.subtitle')}</p>
        </div>
      </div>
    </div>
  )
}