import { useEffect, useMemo, useRef, useState } from 'react'
import { AppleEmoji } from '@/components/chat/AppleEmoji'
import { EMOJI_CATEGORIES, searchEmojis } from '@/components/chat/emojiData'
import { SearchIcon } from '@/components/icons'
import { useT } from '@/lib/i18n'

/**
 * Rich, organized emoji picker: search plus category tabs over Apple-style emoji images.
 * It stays inside its parent panel width, so it never causes page overflow on narrow phones.
 * The grid and tab strip use momentum touch scrolling, mouse-wheel scrolling and hidden
 * scrollbars, keeping the same compact card footprint while holding the full catalog.
 */
export function EmojiPicker({
  onPick,
  className = '',
}: {
  onPick: (emoji: string) => void
  className?: string
}) {
  const t = useT()
  const [query, setQuery] = useState('')
  const [categoryId, setCategoryId] = useState(EMOJI_CATEGORIES[0].id)
  const gridRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)

  const activeCategory = EMOJI_CATEGORIES.find((item) => item.id === categoryId) ?? EMOJI_CATEGORIES[0]
  const searching = query.trim().length > 0
  const results = useMemo(() => (searching ? searchEmojis(query) : activeCategory.emojis), [searching, query, activeCategory])

  // Start each category or search result from the top, without jumping the page.
  useEffect(() => {
    if (gridRef.current) gridRef.current.scrollTop = 0
  }, [categoryId, query])

  const chooseCategory = (id: string) => {
    setCategoryId(id)
    setQuery('')
  }

  return (
    <div className={`flex min-w-0 max-w-full flex-col gap-1.5 ${className}`}>
      <div className="relative min-w-0">
        <SearchIcon size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('chat.searchEmoji')}
          aria-label={t('chat.searchEmoji')}
          maxLength={40}
          className="h-8 w-full min-w-0 rounded-lg border border-line bg-base/50 pl-7 pr-2 text-base text-fg placeholder:text-dim focus:border-accent/60 focus:outline-none sm:text-xs"
        />
      </div>

      {!searching && (
        <div
          ref={tabsRef}
          className="emoji-tabs flex min-w-0 max-w-full items-center gap-0.5 overflow-x-auto overscroll-contain pb-0.5"
          onWheel={(e) => {
            // Let a vertical wheel over the category strip scroll the tabs sideways.
            const strip = tabsRef.current
            if (!strip || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
            strip.scrollLeft += e.deltaY
            e.preventDefault()
          }}
        >
          {EMOJI_CATEGORIES.map((category) => {
            const active = category.id === activeCategory.id
            return (
              <button
                key={category.id}
                type="button"
                aria-label={t(category.labelKey)}
                title={t(category.labelKey)}
                aria-pressed={active}
                onClick={() => chooseCategory(category.id)}
                className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm transition-[background-color,transform] duration-150 active:scale-90 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                  active ? 'bg-accent/20 ring-1 ring-inset ring-accent/40' : 'hover:bg-fg/[0.08]'
                }`}
              >
                <span className="inline-flex h-4 w-4 items-center justify-center [&>img]:h-full [&>img]:w-full [&>span]:text-sm [&>span]:leading-none">
                  <AppleEmoji emoji={category.icon} />
                </span>
              </button>
            )
          })}
        </div>
      )}

      <div
        ref={gridRef}
        className="emoji-scroll max-h-44 min-w-0 max-w-full overflow-y-auto overscroll-contain pr-0.5"
      >
        {results.length === 0 ? (
          <p className="py-5 text-center text-xs text-dim">{t('chat.noEmoji')}</p>
        ) : (
          <div className="grid min-w-0 grid-cols-8 gap-0.5">
            {results.map((item) => (
              <button
                key={item.emoji}
                type="button"
                onClick={() => onPick(item.emoji)}
                aria-label={item.emoji}
                title={item.emoji}
                className="grid h-8 min-w-0 place-items-center rounded-lg transition-[background-color,transform] duration-100 hover:bg-fg/[0.09] active:scale-90 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
              >
                <span className="inline-flex h-5 w-5 items-center justify-center [&>img]:h-full [&>img]:w-full [&>span]:text-lg [&>span]:leading-none">
                  <AppleEmoji emoji={item.emoji} />
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
