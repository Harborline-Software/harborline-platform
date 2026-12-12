// Blazor-lane per-key default route, the bridge hlp.ui.detail-panel's tab bar uses. `@onkeydown:preventDefault`
// is a render-time directive and would swallow Escape and Tab too, so each tab names the keys it handles in
// data-handled-keys (Delete and Backspace only on a closable tab) and only those keys lose their browser default
// (scrolling on the arrows, Home and End). Everything else reaches the surrounding shell.
//
// Overflow, as the React projection's watchOverflow: data-overflow-start and data-overflow-end mark each side
// with more tabs beyond it (the stylesheet fades it), recomputed on scroll, resize and tab changes, on the block
// axis when the tablist is vertical. scrollLeft runs negative in RTL, so its magnitude is the distance from the
// logical start. The selected tab is scrolled
// into view on connect and when the selection moves, and a tab is when it takes focus; the stylesheet's
// scroll-padding keeps it clear of the fades and its scroll-behavior respects prefers-reduced-motion.
export const isRtl = tablist => getComputedStyle(tablist).direction === 'rtl'

export function connect(tablist) {
  const onKeyDown = event => {
    // A key with Alt, Ctrl or Meta is a browser or page shortcut (Alt+Left is Back); its default stays.
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const owner = event.target instanceof Element ? event.target.closest('[data-handled-keys]') : null
    if (owner && tablist.contains(owner) && owner.dataset.handledKeys.split(' ').includes(event.key)) event.preventDefault()
  }
  // The sibling close layer tracks the scrollport and its tabs in physical coordinates,
  // so clipping, RTL and vertical scrolling use the same geometry.
  const positionCloses = () => {
    const strip = tablist.parentElement
    const layer = tablist.nextElementSibling
    if (!strip || !(layer instanceof HTMLElement)) return
    const viewport = tablist.getBoundingClientRect()
    const parent = strip.getBoundingClientRect()
    layer.style.left = `${viewport.left - parent.left - strip.clientLeft}px`
    layer.style.top = `${viewport.top - parent.top - strip.clientTop}px`
    layer.style.width = `${viewport.width}px`
    layer.style.height = `${viewport.height}px`
    const rtl = getComputedStyle(tablist).direction === 'rtl'
    const tabs = tablist.querySelectorAll('.hl-tabs__tab')
    layer.querySelectorAll('.hl-tabs__close').forEach(button => {
      const tab = tabs[Number(button.dataset.tabIndex)]
      if (!tab) return
      const box = tab.getBoundingClientRect()
      button.style.left = `${(rtl ? box.left + 4 : box.right - 28) - viewport.left}px`
      button.style.top = `${box.top + (box.height - 24) / 2 - viewport.top}px`
    })
  }
  const vertical = () => tablist.getAttribute('aria-orientation') === 'vertical'
  const update = () => {
    const position = vertical() ? tablist.scrollTop : Math.abs(tablist.scrollLeft)
    const hidden = vertical() ? tablist.scrollHeight - tablist.clientHeight : tablist.scrollWidth - tablist.clientWidth
    tablist.toggleAttribute('data-overflow-start', position > 1)
    tablist.toggleAttribute('data-overflow-end', hidden - position > 1)
    positionCloses()
  }
  const reveal = (tab, behavior) => {
    if (!tab) return
    const view = tablist.getBoundingClientRect()
    const box = tab.getBoundingClientRect()
    const style = getComputedStyle(tablist)
    const before = vertical()
      ? box.top - view.top - (parseFloat(style.scrollPaddingTop) || 0)
      : box.left - view.left - (parseFloat(style.scrollPaddingLeft) || 0)
    const after = vertical()
      ? box.bottom - view.bottom + (parseFloat(style.scrollPaddingBottom) || 0)
      : box.right - view.right + (parseFloat(style.scrollPaddingRight) || 0)
    const delta = before < 0 ? before : after > 0 ? after : 0
    // An absolute target, so a second reveal during a smooth scroll lands on the same place.
    if (delta) tablist.scrollTo?.(vertical() ? { top: tablist.scrollTop + delta, behavior } : { left: tablist.scrollLeft + delta, behavior })
  }
  const selected = () => tablist.querySelector('.hl-tabs__tab[data-selected="true"]')
  const onFocus = event => reveal(event.target.closest('.hl-tabs__tab'), 'auto')
  const layer = tablist.nextElementSibling
  const onCloseFocus = event => {
    const button = event.target.closest('.hl-tabs__close')
    if (button) {
      reveal(tablist.querySelectorAll('.hl-tabs__tab')[Number(button.dataset.tabIndex)], 'auto')
      // Focus scrolling moves the tabs before the deferred scroll event positions their closes.
      update()
    }
  }
  const changes = new MutationObserver(records => {
    if (records.some(record => record.type === 'childList' && record.target === tablist)) {
      resize?.disconnect()
      resize?.observe(tablist)
      if (tablist.parentElement) resize?.observe(tablist.parentElement)
      tablist.querySelectorAll('.hl-tabs__tab').forEach(tab => resize?.observe(tab))
    }
    update()
    // A moved selection, or new tabs (which arrive already selected), bring the selected tab into view.
    if (records.some(record => (record.type === 'childList' && tablist.contains(record.target)) || record.attributeName === 'data-selected')) reveal(selected(), 'auto')
  })
  const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
  tablist.addEventListener('keydown', onKeyDown)
  tablist.addEventListener('scroll', update, { passive: true })
  tablist.addEventListener('focusin', onFocus)
  layer?.addEventListener('focusin', onCloseFocus)
  changes.observe(tablist, { childList: true, subtree: true, attributeFilter: ['data-selected', 'aria-orientation'] })
  if (tablist.nextElementSibling) changes.observe(tablist.nextElementSibling, { childList: true, subtree: true, attributeFilter: ['data-selected', 'aria-orientation'] })
  resize?.observe(tablist)
  if (tablist.parentElement) resize?.observe(tablist.parentElement)
  tablist.querySelectorAll('.hl-tabs__tab').forEach(tab => resize?.observe(tab))
  update()
  reveal(selected(), 'instant')
  return {
    dispose() {
      tablist.removeEventListener('keydown', onKeyDown)
      tablist.removeEventListener('scroll', update)
      tablist.removeEventListener('focusin', onFocus)
      layer?.removeEventListener('focusin', onCloseFocus)
      changes.disconnect()
      resize?.disconnect()
    }
  }
}
