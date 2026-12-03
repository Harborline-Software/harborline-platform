import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Badge } from '../Badge'

describe('Badge revision-1', () => {
  it('projects independent style axes, overlay, icons, and live region', () => {
    render(<Badge themeColor="success" fillMode="outline" rounded="full" size="sm" align={{ horizontal: 'end', vertical: 'top' }} position="edge" cutoutBorder announceChanges leadingIcon="L" trailingIcon="T" className="consumer">3 updates</Badge>)
    const root = screen.getByText('3 updates').closest('.hl-badge')!
    expect(root).toHaveClass('hl-badge--success', 'hl-badge--outline', 'hl-badge--rounded-full', 'hl-badge--top-end-edge', 'hl-badge--cutout', 'consumer')
    expect(screen.getByText('3 updates')).toHaveAttribute('aria-live', 'polite')
    expect(root.querySelectorAll('[aria-hidden=true]')).toHaveLength(2)
  })

  // T-1317: a dashed border marks a provisional count (an open role, a dotted line). The Blazor lane (BadgeTests.DashedBorderIsAnIndependentAxis) asserts the same literals.
  it('draws a dashed border only when asked', () => {
    const { container, rerender } = render(<Badge fillMode="outline" rounded="full" dashed>1 open role</Badge>)
    expect(container.innerHTML).toBe('<span dir="ltr" class="hl-badge hl-badge--md hl-badge--outline hl-badge--rounded-full hl-badge--default hl-badge--dashed" data-hl-fill="outline">1 open role</span>')
    rerender(<Badge fillMode="outline" rounded="full">1 open role</Badge>)
    expect(container.firstElementChild).not.toHaveClass('hl-badge--dashed')
  })

  // T-1317 review: dashed only restyles an outline. A flat badge has no border, and a bare dashed rule
  // would give it the initial medium-width border.
  it('dashes only an outlined badge outside forced colours', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')
    const outsideForcedColours = css.slice(0, css.indexOf('@media (forced-colors:active)'))
    expect(outsideForcedColours).toContain('.hl-badge--outline.hl-badge--dashed{border-style:dashed}')
    expect(outsideForcedColours).not.toMatch(/(^|[},])\.hl-badge--dashed\{/)
  })

  it('dashes only an outlined badge in forced colours', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')
    const forcedColours = css.slice(css.indexOf('@media (forced-colors:active)'))
    expect(forcedColours).toContain('.hl-badge--outline.hl-badge--dashed{border-style:dashed}')
    expect(forcedColours).not.toMatch(/(^|[{},])\.hl-badge--dashed\{/)
  })
})
