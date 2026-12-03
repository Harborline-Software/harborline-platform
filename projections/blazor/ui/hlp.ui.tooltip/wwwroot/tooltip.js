// Keeps an open tooltip bubble inside the viewport: it is measured where the side rule placed it and
// moved back by the overflow, as the DES-0008 prototype clamps its tooltip to 8px from each edge; again on
// every viewport resize or scroll while it is open. The layout viewport excludes a classic scrollbar,
// which window.innerWidth and innerHeight include.
const margin = 8

function shift(start, end, limit) {
  if (start < margin) return margin - start
  if (end > limit - margin) return Math.max(margin - start, limit - margin - end)
  return 0
}

function contain(bubble) {
  if (!bubble) return
  bubble.style.translate = ''
  const viewport = document.documentElement
  bubble.style.setProperty('--hl-tooltip-viewport-width', `${viewport.clientWidth}px`)
  const rect = bubble.getBoundingClientRect()
  const x = shift(rect.left, rect.right, viewport.clientWidth)
  const y = shift(rect.top, rect.bottom, viewport.clientHeight)
  if (x !== 0 || y !== 0) bubble.style.translate = `${x}px ${y}px`
}

// Connected while the bubble is open; the component disposes the connection when it closes. WCAG 1.4.13:
// Escape dismisses the tooltip wherever focus is, so a hover-opened one too. An Escape inside the trigger
// wrapper is consumed there, as the React projection stops it, so an enclosing dialog stays open; it never
// reaches the page listener.
export function connect(bubble, owner) {
  const trigger = bubble.parentElement
  const again = () => contain(bubble)
  const dismiss = () => owner.invokeMethodAsync('OnEscapeKey')
  const fromTrigger = event => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    dismiss()
  }
  const fromPage = event => { if (event.key === 'Escape') dismiss() }
  again()
  window.addEventListener('resize', again)
  window.addEventListener('scroll', again, true)
  trigger?.addEventListener('keydown', fromTrigger)
  document.addEventListener('keydown', fromPage)
  return {
    contain: again,
    dispose() {
      window.removeEventListener('resize', again)
      window.removeEventListener('scroll', again, true)
      trigger?.removeEventListener('keydown', fromTrigger)
      document.removeEventListener('keydown', fromPage)
    },
  }
}
