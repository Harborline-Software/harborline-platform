export { syncEndDockColumns } from './app-shell-rev7-dock.js'

// The browser side of the rev7 pane resize handle (AppShellRev7Split.razor). Blazor cannot capture the pointer, and its
// :preventDefault directive is a render-time flag that cannot vary per key, so both happen here, where the React
// AppShellRev7 PaneSplit does them inline. Bare keys only: a Mod chord belongs to the shell.
export function attachSplit(element, keys) {
  if (!element?.isConnected) return { dispose() {} }
  const down = event => {
    if (event.button !== 0) return
    event.preventDefault()
    element.focus()
    element.setPointerCapture(event.pointerId)
  }
  const key = event => {
    if (!event.ctrlKey && !event.metaKey && !event.altKey && keys.includes(event.key)) event.preventDefault()
  }
  element.addEventListener('pointerdown', down)
  element.addEventListener('keydown', key)
  return {
    dispose() {
      element.removeEventListener('pointerdown', down)
      element.removeEventListener('keydown', key)
    },
  }
}

// What a drag or key on a handle starts from: [direction, rendered size]. The direction is -1 when the computed
// direction is rtl, an ancestor's dir included, as dock-divider.js reads it; the size is the pane's rendered one, the
// sibling before the rail's and Start sidebar's handle and after the End and Bottom panels'.
export function splitStart(element, pane) {
  if (!element?.isConnected) return null
  const box = (pane === 'rail' || pane === 'start-sidebar' ? element.previousElementSibling : element.nextElementSibling)?.getBoundingClientRect()
  return [getComputedStyle(element).direction === 'rtl' ? -1 : 1, (pane === 'bottom-panel' ? box?.height : box?.width) || 0]
}

// Keep shortcut capture on this frame; Blazor's delegated keyboard events cannot selectively prevent browser defaults.
export function attachShellShortcuts(element, receiver, controls) {
  let owned = new WeakSet(controls.filter(Boolean))
  const key = event => {
    const path = event.composedPath()
    const target = path[0]
    if (event.defaultPrevented || !owned.has(target) || target.getRootNode().activeElement !== target ||
      path.find(node => node.matches?.('[data-shell-id][data-revision="7"]')) !== element ||
      !(event.ctrlKey || event.metaKey) || event.shiftKey || event.repeat || event.isComposing) return
    const editable = target.closest('[contenteditable]')
    if (target.closest('input, textarea, select, [role="textbox"]') ||
      (editable && editable.getAttribute('contenteditable')?.toLowerCase() !== 'false')) return
    // Capture the ID from this rendered frame before crossing the asynchronous .NET boundary.
    const dock = event.altKey && event.code === 'KeyB' && element.dataset.endDockShortcut === 'true'
    const workspaceId = !event.altKey && /^[1-9]$/.test(event.key)
      ? element.getAttribute(`data-workspace-shortcut-${event.key}`) : null
    if (!dock && workspaceId === null) return
    event.preventDefault()
    event.stopPropagation()
    void receiver.invokeMethodAsync('RouteShellShortcut', workspaceId)
  }
  element.addEventListener('keydown', key)
  return {
    setControls(next) { owned = new WeakSet(next.filter(Boolean)) },
    dispose() { element.removeEventListener('keydown', key) },
  }
}

// The frame may be mounted in a narrow host even when the viewport is wide.
export function observeShell(element, receiver, controls) {
  const observer = new ResizeObserver(([entry]) => {
    if (!element.isConnected || !entry) return
    const width = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width
    if (width <= 0) return
    const active = element.ownerDocument.activeElement
    const ownFocus = active?.closest('[data-shell-id][data-revision="7"]') === element ? active : null
    const control = ownFocus?.getAttribute('aria-controls')
    const pane = ownFocus?.closest('[data-pane]')
    const paneId = pane?.getAttribute('data-pane')
    const isClose = pane && ownFocus?.parentElement === pane && ownFocus.matches('.hl-app-shell__details-close')
    const focusedPane = control === `${element.dataset.shellId}-end-sidebar` ? 'end-trigger'
      : control === `${element.dataset.shellId}-start-sidebar` ? 'start-trigger'
      : isClose && paneId === 'end-sidebar' ? 'end-close'
      : isClose && paneId === 'start-sidebar' ? 'start-close'
      : paneId ?? null
    void receiver.invokeMethodAsync('SetFrameWidth', width, focusedPane)
  })
  observer.observe(element, { box: 'border-box' })
  const keys = attachShellShortcuts(element, receiver, controls)
  return { setControls: keys.setControls, dispose() { observer.disconnect(); keys.dispose() } }
}


// Move lost focus only after the host removes a panel. Never take focus back from another control or nested shell.
export function focusAfterDockClose(element) {
  const doc = element.ownerDocument
  if (doc.activeElement && doc.activeElement !== doc.body) return
  const owned = [...element.querySelectorAll('[data-end-dock-close], main[data-pane="main"]')]
    .filter(node => node.closest('[data-shell-id][data-revision="7"]') === element)
  const target = owned.find(node => node.hasAttribute('data-end-dock-close')) ?? owned[0]
  target?.focus({ preventScroll: true })
}
