// Project keyed light-DOM panels into independently scrollable columns. Regrouping changes a slot name,
// never the framework parent or DOM identity of a panel. Adopt any columns parsed from the response.
export function syncEndDockColumns(dock, columnSource) {
  if (!dock?.isConnected || !columnSource?.isConnected) return
  const count = Math.ceil(dock.childElementCount / 2)
  const root = dock.shadowRoot ?? dock.attachShadow({ mode: 'open' })
  const columns = [...root.querySelectorAll('[part="column"]')]
  while (columns.length < count) {
    // Copy the inert column, leaving the framework's reference on the hidden wrapper.
    const column = columnSource.firstElementChild.cloneNode(true)
    column.setAttribute('part', 'column')
    column.firstElementChild.name = `end-column-${columns.length + 1}`
    root.append(column)
    columns.push(column)
  }
  while (columns.length > count) columns.pop().remove()
  dock.setAttribute('data-end-dock-columns', '')
}
