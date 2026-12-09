// Project keyed light-DOM panels into independently scrollable columns. Regrouping changes a slot name,
// never the framework parent or DOM identity of a panel. The light-DOM grid is the prerender fallback.
export function syncEndDockColumns(dock) {
  if (!dock?.isConnected) return
  const count = Math.ceil(dock.childElementCount / 2)
  const root = dock.shadowRoot ?? dock.attachShadow({ mode: 'open' })
  while (root.childElementCount < count) {
    const column = dock.ownerDocument.createElement('div')
    column.setAttribute('part', 'column')
    const slot = dock.ownerDocument.createElement('slot')
    slot.name = `end-column-${root.childElementCount + 1}`
    column.append(slot)
    root.append(column)
  }
  while (root.childElementCount > count) root.lastElementChild.remove()
  dock.setAttribute('data-end-dock-columns', '')
}
