// Blazor's render-time preventDefault would also suppress Tab and activation.
// Limit synchronous cancellation to the unmodified keys this legend handles.
const navigation = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'])

export const isRtl = legend => getComputedStyle(legend).direction === 'rtl'

export function connect(legend) {
  const onKeyDown = event => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !navigation.has(event.key)) return
    const pill = event.target instanceof Element ? event.target.closest('button.hl-waffle-chart__legend-item') : null
    if (pill?.closest('.hl-waffle-chart__legend') === legend) event.preventDefault()
  }
  legend.addEventListener('keydown', onKeyDown)
  return { dispose: () => legend.removeEventListener('keydown', onKeyDown) }
}
