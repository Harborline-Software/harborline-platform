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
