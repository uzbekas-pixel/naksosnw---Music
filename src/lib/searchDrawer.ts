export type SearchDiscoveryTab = 'popular' | 'history'

/** Kept across search view visits, so the chosen discovery tab does not reset each time. */
let lastTab: SearchDiscoveryTab = 'popular'

export function getSearchDiscoveryTab(): SearchDiscoveryTab {
  return lastTab
}

export function setSearchDiscoveryTab(tab: SearchDiscoveryTab): void {
  lastTab = tab
}
