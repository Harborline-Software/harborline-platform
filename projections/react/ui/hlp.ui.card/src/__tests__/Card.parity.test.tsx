import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Card, CardActions, CardContent, CardDescription, CardFooter, CardHeader, CardMedia, CardOverline, CardTitle } from '../Card'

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

  it('emits the frame treatments, header slots and footer markup', () => {
    const { container } = render(<Card tone="success" accentEdge dashed interactive selected><CardHeader><CardMedia ring>M</CardMedia><CardOverline>Grounds</CardOverline><CardTitle overline>Access</CardTitle><CardDescription lines={2}>Two lines</CardDescription><CardActions>A</CardActions></CardHeader><CardContent>Body</CardContent><CardFooter>Foot</CardFooter></Card>)
    expect(container.innerHTML).toBe('<div class="hl-card" data-hl-variant="outlined" data-hl-padding="md" data-hl-orientation="vertical" data-hl-separators="false" data-hl-tone="success" data-hl-accent-edge="true" data-hl-dashed="true" data-hl-interactive="true" data-hl-selected="true"><div class="hl-card__header" data-hl-padding="md"><div class="hl-card__media" data-hl-ring="true">M</div><p class="hl-card__overline">Grounds</p><h3 class="hl-card__title" data-hl-overline="true">Access</h3><p class="hl-card__description" data-hl-clamp="2">Two lines</p><div class="hl-card__actions">A</div></div><div class="hl-card__content" data-hl-flex="false" data-hl-padding="md">Body</div><div class="hl-card__footer" data-hl-padding="md">Foot</div></div>')
  })

  it('emits plain description, media and footer regions without optional attributes', () => {
    const { container } = render(<><CardMedia>M</CardMedia><CardDescription>D</CardDescription><CardFooter>F</CardFooter></>)
    expect(container.innerHTML).toBe('<div class="hl-card__media">M</div><p class="hl-card__description">D</p><div class="hl-card__footer" data-hl-padding="md">F</div>')
  })

  // T-1317 PR #614 review: the Blazor lane (CardTests.DescriptionRejectsUnsupportedLineCounts) rejects the same values.
  it('rejects a description clamp outside one to three lines', () => {
    for (const lines of [0, 4, -1]) {
      expect(() => render(<CardDescription lines={lines as 1}>D</CardDescription>)).toThrow('card-description-lines-invalid')
    }
  })
})
