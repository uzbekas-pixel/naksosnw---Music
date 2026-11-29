import { useEffect, useRef } from 'react'
import { CloseIcon, SearchIcon } from '@/components/icons'
import { useT } from '@/lib/i18n'
import { useLibrary } from '@/store/library'

export function SearchField() {
  const t = useT()
  const query = useLibrary((s) => s.query)
  const setQuery = useLibrary((s) => s.setQuery)
  const ref = useRef<HTMLInputElement>(null)

  // Press "/" anywhere to jump to search (desktop).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
      if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault()
        ref.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <div className="relative">
      <SearchIcon size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-dim" />
      <input
        ref={ref}
        type="text"
        data-search
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setQuery('')
            e.currentTarget.blur()
          }
        }}
        placeholder={t('search.placeholder')}
        aria-label={t('search.aria')}
        // 16px on mobile prevents iOS from zooming the page on focus.
        className="h-10 w-full rounded-sm border border-line bg-raised pl-9 pr-9 text-[16px] text-fg placeholder:text-dim focus:border-line-strong md:text-sm"
      />
      {query && (
        <button
          type="button"
          aria-label={t('search.clear')}
          onClick={() => {
            setQuery('')
            ref.current?.focus()
          }}
          className="absolute right-1 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center text-dim hover:text-fg"
        >
          <CloseIcon size={16} />
        </button>
      )}
    </div>
  )
}