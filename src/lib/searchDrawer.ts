import { useUi } from '@/store/ui'

export type SearchDiscoveryTab = 'popular' | 'history'

/** Kept across drawer opens, so the chosen tab does not reset each time. */
let lastTab: SearchDiscoveryTab = 'popular'

export function getSearchDiscoveryTab(): SearchDiscoveryTab {
  return lastTab
}

export function setSearchDiscoveryTab(tab: SearchDiscoveryTab): void {
  lastTab = tab
}

/** Open the search drawer straight on its History tab (used by the Home History quick card). */
export function openSearchHistory(): void {
  lastTab = 'history'
  useUi.getState().openLibrary()
}
