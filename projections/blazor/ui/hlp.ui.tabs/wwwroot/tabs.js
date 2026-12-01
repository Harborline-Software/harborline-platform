// Blazor-lane per-key default route. `@onkeydown:preventDefault` is a render-time directive and would
// swallow Escape and Tab too, so the handled set is read from the tablist's data-handled-keys attribute
// and only those keys lose their browser default (scrolling on the arrows, Home and End).
export function connect(tablist) {
  const onKeyDown = event => {
    if ((tablist.dataset.handledKeys ?? '').split(' ').includes(event.key)) event.preventDefault()
  }
  tablist.addEventListener('keydown', onKeyDown)
  return {
    dispose() {
      tablist.removeEventListener('keydown', onKeyDown)
    }
  }
}
