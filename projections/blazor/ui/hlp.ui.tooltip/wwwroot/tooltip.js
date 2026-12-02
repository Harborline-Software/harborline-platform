// Keeps an open tooltip bubble inside the viewport: it is measured where the side rule placed it and
// moved back by the overflow, as the DES-0008 prototype clamps its tooltip to 8px from each edge; again on
// every viewport resize or scroll while it is open.
const margin = 8
const watched = new WeakSet()

function shift(start, end, limit) {
  if (start < margin) return margin - start
  if (end > limit - margin) return Math.max(margin - start, limit - margin - end)
  return 0
}

export function contain(bubble) {
  if (!bubble) return
  measure(bubble)
  if (watched.has(bubble)) return
  watched.add(bubble)
  // ponytail: the closing render removes the bubble, and the listeners drop themselves at the next
  // resize or scroll; a connection handle to dispose on close if that lag ever matters.
  const again = () => {
    if (bubble.isConnected) return measure(bubble)
    window.removeEventListener('resize', again)
    window.removeEventListener('scroll', again, true)
  }
  window.addEventListener('resize', again)
  window.addEventListener('scroll', again, true)
}

function measure(bubble) {
  bubble.style.translate = ''
  const rect = bubble.getBoundingClientRect()
  const x = shift(rect.left, rect.right, window.innerWidth)
  const y = shift(rect.top, rect.bottom, window.innerHeight)
  if (x !== 0 || y !== 0) bubble.style.translate = `${x}px ${y}px`
}
