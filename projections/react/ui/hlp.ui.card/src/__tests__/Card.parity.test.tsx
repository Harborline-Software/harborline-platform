import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Card, CardContent, CardHeader, CardTitle } from '../Card'

// T-1317 page-card-projection-parity and T-1316: the Blazor lane (CardTests.MarkupMatchesTheSharedLiteral) asserts these same literals.
describe('Card projection parity markup', () => {
  it('emits the shared surface, title and content markup with no style attribute', () => {
    const { container } = render(<Card><CardHeader><CardTitle>Inspection summary</CardTitle></CardHeader><CardContent>Three rooms remain ready for review.</CardContent></Card>)
    expect(container.innerHTML).toBe('<div class="hl-card" data-hl-variant="outlined" data-hl-padding="md" data-hl-orientation="vertical" data-hl-separators="false"><div class="hl-card__header" data-hl-padding="md"><h3 class="hl-card__title">Inspection summary</h3></div><div class="hl-card__content" data-hl-flex="false" data-hl-padding="md">Three rooms remain ready for review.</div></div>')
  })

  it('gives header and content outside a card the md default padding', () => {
    const { container } = render(<><CardHeader>Header</CardHeader><CardContent>Body</CardContent></>)
    expect(container.innerHTML).toBe('<div class="hl-card__header" data-hl-padding="md">Header</div><div class="hl-card__content" data-hl-flex="false" data-hl-padding="md">Body</div>')
  })
})
