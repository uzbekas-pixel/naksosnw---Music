import { useMemo, useState } from 'react'
import { AppleEmoji } from '@/components/chat/AppleEmoji'
import { EMOJI_CATEGORIES, searchEmojis } from '@/components/chat/emojiData'
import { SearchIcon } from '@/components/icons'
import { useT } from '@/lib/i18n'

/**
 * Rich, organized emoji picker: search plus category tabs over Apple-style emoji images.
 * It stays inside its parent panel width, so it never causes page overflow on narrow phones.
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

  const activeCategory = EMOJI_CATEGORIES.find((item) => item.id === categoryId) ?? EMOJI_CATEGORIES[0]
  const searching = query.trim().length > 0
  const results = useMemo(() => (searching ? searchEmojis(query) : activeCategory.emojis), [searching, query, activeCategory])

  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${className}`}>
      <div className="relative min-w-0">
        <SearchIcon size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-dim" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('chat.searchEmoji')}
          aria-label={t('chat.searchEmoji')}
          maxLength={40}
          className="h-8 w-full min-w-0 rounded-lg border border-white/[0.08] bg-base/50 pl-7 pr-2 text-base text-fg placeholder:text-dim focus:border-accent/60 focus:outline-none sm:text-xs"
        />
      </div>

      {!searching && (
        <div className="flex min-w-0 items-center gap-1 overflow-x-auto overscroll-contain pb-0.5">
          {EMOJI_CATEGORIES.map((category) => {
            const active = category.id === activeCategory.id
            return (
              <button
                key={category.id}
                type="button"
                aria-label={t(category.labelKey)}
                title={t(category.labelKey)}
                aria-pressed={active}
                onClick={() => setCategoryId(category.id)}
                className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg text-sm transition-colors motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
                  active ? 'bg-accent/20 ring-1 ring-accent/40' : 'hover:bg-white/[0.07]'
                }`}
              >
                <AppleEmoji emoji={category.icon} />
              </button>
            )
          })}
        </div>
      )}

      <div className="max-h-44 min-w-0 overflow-y-auto overscroll-contain pr-0.5">
        {results.length === 0 ? (
          <p className="py-5 text-center text-xs text-dim">{t('chat.noEmoji')}</p>
        ) : (
          <div className="grid grid-cols-8 gap-0.5">
            {results.map((item) => (
              <button
                key={item.emoji}
                type="button"
                onClick={() => onPick(item.emoji)}
                aria-label={item.emoji}
                title={item.emoji}
                className="grid h-8 min-w-0 place-items-center rounded-lg transition-colors hover:bg-white/[0.08] motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
              >
                <AppleEmoji emoji={item.emoji} />
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
