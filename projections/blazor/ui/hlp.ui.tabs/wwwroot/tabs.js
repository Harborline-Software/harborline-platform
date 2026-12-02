// Blazor-lane per-key default route, the bridge hlp.ui.detail-panel's tab bar uses. `@onkeydown:preventDefault`
// is a render-time directive and would swallow Escape and Tab too, so each tab names the keys it handles in
// data-handled-keys (Delete and Backspace only on a closable tab) and only those keys lose their browser default
// (scrolling on the arrows, Home and End). Everything else reaches the surrounding shell.
export function connect(tablist) {
  const onKeyDown = event => {
    const owner = event.target instanceof Element ? event.target.closest('[data-handled-keys]') : null
    if (owner && tablist.contains(owner) && owner.dataset.handledKeys.split(' ').includes(event.key)) event.preventDefault()
  }
  tablist.addEventListener('keydown', onKeyDown)
  return {
    dispose() {
      tablist.removeEventListener('keydown', onKeyDown)
    }
  }
}
