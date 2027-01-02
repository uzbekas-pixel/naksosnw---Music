import { useRef, type KeyboardEvent } from 'react'
import { ChatIcon, UserIcon } from '@/components/icons-extra'
import { UsersIcon } from '@/components/icons'
import { useT, type TKey } from '@/lib/i18n'

export type ChatTab = 'direct' | 'groups' | 'friends'

interface ChatTabsProps {
  active: ChatTab
  onChange: (tab: ChatTab) => void
  counts?: Partial<Record<ChatTab, number>>
}

const TABS: { id: ChatTab; labelKey: TKey; icon: typeof ChatIcon }[] = [
  { id: 'direct', labelKey: 'chat.tab.direct', icon: ChatIcon },
  { id: 'groups', labelKey: 'chat.tab.groups', icon: UsersIcon },
  { id: 'friends', labelKey: 'chat.tab.friends', icon: UserIcon },
]

/** Segmented Direct | Groups | Friends switcher with roving focus and arrow-key navigation. */
export function ChatTabs({ active, onChange, counts }: ChatTabsProps) {
  const t = useT()
  const buttonRefs = useRef<Record<ChatTab, HTMLButtonElement | null>>({
    direct: null,
    groups: null,
    friends: null,
  })

  const focusTab = (index: number) => {
    const wrapped = ((index % TABS.length) + TABS.length) % TABS.length
    const target = TABS[wrapped]
    onChange(target.id)
    buttonRefs.current[target.id]?.focus()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      focusTab(index + 1)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      focusTab(index - 1)
    } else if (event.key === 'Home') {
      event.preventDefault()
      focusTab(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      focusTab(TABS.length - 1)
    }
  }

  return (
    <div
      role="tablist"
      aria-label={t('chat.tabsLabel')}
      className="grid min-w-0 grid-cols-3 gap-1"
    >
      {TABS.map((tab, index) => {
        const selected = active === tab.id
        const Icon = tab.icon
        const count = counts?.[tab.id] ?? 0
        return (
          <button
            key={tab.id}
            ref={(node) => {
              buttonRefs.current[tab.id] = node
            }}
            type="button"
            role="tab"
            id={`chat-tab-${tab.id}`}
            aria-selected={selected}
            aria-controls={`chat-tabpanel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={`relative flex min-h-9 min-w-0 items-center justify-center gap-1 whitespace-nowrap rounded-lg px-1.5 text-[10px] font-medium transition-[background-color,color,box-shadow,transform] duration-200 motion-reduce:transition-none sm:min-h-8 sm:px-2 sm:text-[11px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 ${
              selected
                ? 'bg-fg/[0.075] font-semibold text-fg shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] ring-1 ring-inset ring-fg/[0.04]'
                : 'text-dim hover:bg-fg/[0.045] hover:text-fg active:scale-[0.985]'
            }`}
          >
            <Icon size={12} className={`shrink-0 ${selected ? 'text-accent' : ''}`} />
            <span className="min-w-0 truncate leading-none">{t(tab.labelKey)}</span>
            {count > 0 && (
              <span
                aria-hidden="true"
                className={`tnum inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none transition-colors ${
                  selected ? 'bg-accent/15 text-accent' : 'bg-fg/[0.06] text-dim'
                }`}
              >
                {count > 99 ? '99+' : count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
