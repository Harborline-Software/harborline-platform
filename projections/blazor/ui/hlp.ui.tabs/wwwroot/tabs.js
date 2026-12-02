// Blazor-lane per-key default route, the bridge hlp.ui.detail-panel's tab bar uses. `@onkeydown:preventDefault`
// is a render-time directive and would swallow Escape and Tab too, so each tab names the keys it handles in
// data-handled-keys (Delete and Backspace only on a closable tab) and only those keys lose their browser default
// (scrolling on the arrows, Home and End). Everything else reaches the surrounding shell.
//
// Overflow, as the React projection's watchOverflow: data-overflow-start and data-overflow-end mark each side
// with more tabs beyond it (the stylesheet fades it), recomputed on scroll, resize and tab changes. scrollLeft
// runs negative in RTL, so its magnitude is the distance from the logical start. The selected tab is scrolled
// into view on connect and when the selection moves, and a tab is when it takes focus; the stylesheet's
// scroll-padding keeps it clear of the fades and its scroll-behavior respects prefers-reduced-motion.
export function connect(tablist) {
  const onKeyDown = event => {
    const owner = event.target instanceof Element ? event.target.closest('[data-handled-keys]') : null
    if (owner && tablist.contains(owner) && owner.dataset.handledKeys.split(' ').includes(event.key)) event.preventDefault()
  }
  const update = () => {
    const position = Math.abs(tablist.scrollLeft)
    tablist.toggleAttribute('data-overflow-start', position > 1)
    tablist.toggleAttribute('data-overflow-end', tablist.scrollWidth - tablist.clientWidth - position > 1)
  }
  const reveal = (tab, behavior) => {
    if (!tab) return
    const view = tablist.getBoundingClientRect()
    const box = tab.getBoundingClientRect()
    const style = getComputedStyle(tablist)
    const before = box.left - view.left - (parseFloat(style.scrollPaddingLeft) || 0)
    const after = box.right - view.right + (parseFloat(style.scrollPaddingRight) || 0)
    const delta = before < 0 ? before : after > 0 ? after : 0
    // An absolute target, so a second reveal during a smooth scroll lands on the same place.
    if (delta) tablist.scrollTo?.({ left: tablist.scrollLeft + delta, behavior })
  }
  const selected = () => tablist.querySelector('.hl-tabs__tab[data-selected="true"]')
  const onFocus = event => reveal(event.target.closest('.hl-tabs__tab'), 'auto')
  const changes = new MutationObserver(records => {
    update()
    if (records.some(record => record.attributeName === 'data-selected')) reveal(selected(), 'auto')
  })
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
  tablist.addEventListener('keydown', onKeyDown)
  tablist.addEventListener('scroll', update, { passive: true })
  tablist.addEventListener('focusin', onFocus)
  changes.observe(tablist, { childList: true, subtree: true, attributeFilter: ['data-selected'] })
  resize?.observe(tablist)
  update()
  reveal(selected(), 'instant')
  return {
    dispose() {
      tablist.removeEventListener('keydown', onKeyDown)
      tablist.removeEventListener('scroll', update)
      tablist.removeEventListener('focusin', onFocus)
      changes.disconnect()
      resize?.disconnect()
    }
  }
}
