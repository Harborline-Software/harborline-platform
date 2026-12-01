// Keeps an open tooltip bubble inside the viewport: it is measured where the side rule placed it and
// moved back by the overflow, as the DES-0008 prototype clamps its tooltip to 8px from each edge.
// ponytail: measured once on open; a page that scrolls under an open tooltip is not re-clamped.
const margin = 8

function shift(start, end, limit) {
  if (start < margin) return margin - start
  if (end > limit - margin) return Math.max(margin - start, limit - margin - end)
  return 0
}

export function contain(bubble) {
  if (!bubble) return
  bubble.style.translate = ''
  const rect = bubble.getBoundingClientRect()
  const x = shift(rect.left, rect.right, window.innerWidth)
  const y = shift(rect.top, rect.bottom, window.innerHeight)
  if (x !== 0 || y !== 0) bubble.style.translate = `${x}px ${y}px`
}
