import { CloseIcon } from '@/components/icons'
import { ZapIcon } from '@/components/icons-extra'
import { useT, type TKey } from '@/lib/i18n'
import { useLibrary } from '@/store/library'
import { useRecentSearches } from '@/store/recentSearches'
import { useOnlineSearch } from '@/store/search'

/**
 * One-tap discovery prompts shown when the search box is empty. Each is a genre / mood / language
 * that maps to a ready-made query, so a tap starts a search instantly.
 */
const QUICK_CHIPS: { label: TKey; query: string }[] = [
  { label: 'search.chip.uzbekPop', query: 'uzbek pop hits' },
  { label: 'search.chip.russianHits', query: 'russian hits' },
  { label: 'search.chip.englishTop', query: 'english top hits' },
  { label: 'search.chip.chill', query: 'chill music' },
  { label: 'search.chip.workout', query: 'workout music' },
]

/** The search drawer's empty state: recent queries and quick discovery, both one tap from results. */
export function SearchEmptyState() {
  const t = useT()
  const recents = useRecentSearches((s) => s.queries)
  const removeRecent = useRecentSearches((s) => s.remove)
  const clearRecents = useRecentSearches((s) => s.clear)
  const setQuery = useLibrary((s) => s.setQuery)

  // Fill the field and kick off the lookup — the debounced store runs it right away for a pasted value.
  const apply = (value: string) => {
    setQuery(value)
    useOnlineSearch.getState().run(value)
  }

  return (
    <div className="animate-fade pt-4">
      <p className="text-sm text-dim">{t('search.hint')}</p>

      {recents.length > 0 && (
        <section aria-label={t('search.recent')} className="mt-6">
          <div className="mb-2.5 flex items-center justify-between gap-3">
            <h3 className="text-xs font-medium uppercase tracking-wider text-dim">{t('search.recent')}</h3>
            <button
              type="button"
              onClick={clearRecents}
              className="text-xs text-dim transition-colors hover:text-accent"
            >
              {t('search.recentClear')}
            </button>
          </div>
          <ul className="flex flex-wrap gap-2">
            {recents.map((query) => (
              <li
                key={query}
                className="inline-flex items-center overflow-hidden rounded-full border border-line bg-raised/70 transition-colors hover:border-accent/50"
              >
                <button
                  type="button"
                  onClick={() => apply(query)}
                  className="max-w-[12rem] truncate py-1.5 pl-3 pr-1.5 text-[13px] text-fg transition-colors hover:text-accent"
                >
                  {query}
                </button>
                <button
                  type="button"
                  aria-label={t('search.recentRemove', { query })}
                  title={t('search.recentRemove', { query })}
                  onClick={() => removeRecent(query)}
                  className="grid h-7 w-7 place-items-center text-dim transition-colors hover:text-accent"
                >
                  <CloseIcon size={13} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label={t('search.discover')} className="mt-6">
        <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-dim">
          <ZapIcon size={13} className="shrink-0 text-accent/70" />
          {t('search.discover')}
        </h3>
        <ul className="flex flex-wrap gap-2">
          {QUICK_CHIPS.map((chip) => (
            <li key={chip.label}>
              <button
                type="button"
                onClick={() => apply(chip.query)}
                className="inline-flex items-center rounded-full border border-line bg-raised/70 px-3.5 py-1.5 text-[13px] text-fg transition-colors hover:border-accent/50 hover:text-accent"
              >
                {t(chip.label)}
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
