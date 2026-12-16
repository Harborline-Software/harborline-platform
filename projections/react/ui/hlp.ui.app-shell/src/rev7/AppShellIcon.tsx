/** Original App Shell glyphs, shared by the retained V5 and canonical V7 consumers. */
export const RailIcon = () => <svg data-shell-icon="rail" aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor"><rect x="1.5" y="2" width="13" height="12" rx="2"/><path d="M5.5 2v12"/></svg>
export const SearchIcon = () => <svg data-shell-icon="search" aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>
export const TreeIcon = () => <svg data-shell-icon="tree" aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor"><path d="M2 4h5M2 8h9M2 12h9"/></svg>
export const CloseIcon = () => <svg data-shell-icon="close" aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor"><path d="m5 5 10 10M15 5 5 15"/></svg>
export function AppShellIcon({ name }: { name: 'rail' | 'search' | 'list' | 'close' }) {
  const Icon = { rail: RailIcon, search: SearchIcon, list: TreeIcon, close: CloseIcon }[name]
  return <Icon />
}
