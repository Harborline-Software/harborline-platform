// Project keyed light-DOM panels into independently scrollable columns. Regrouping changes a slot name,
// never the framework parent or DOM identity of a panel. The light-DOM grid is the prerender fallback.
export function syncEndDockColumns(dock, columnSource) {
  if (!dock?.isConnected || !columnSource?.isConnected) return
  const count = Math.ceil(dock.childElementCount / 2)
  const root = dock.shadowRoot ?? dock.attachShadow({ mode: 'open' })
  while (root.childElementCount < count) {
    // Copy the inert column, leaving the framework's reference on the hidden wrapper.
    const column = columnSource.firstElementChild.cloneNode(true)
    column.setAttribute('part', 'column')
    column.firstElementChild.name = `end-column-${root.childElementCount + 1}`
    root.append(column)
  }
  while (root.childElementCount > count) root.lastElementChild.remove()
  dock.setAttribute('data-end-dock-columns', '')
}
