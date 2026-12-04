import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Page } from '../Page'

// T-1317 page-card-projection-parity: the Blazor lane (PageTests.MarkupMatchesTheSharedLiteral) asserts these same literals.
describe('Page projection parity markup', () => {
  it('emits the shared header, actions and body markup', () => {
    const { container } = render(<Page title="Campus tasks" subtitle="Open work at this place" actions={<button type="button">New task</button>}><p>Body</p></Page>)
    expect(container.innerHTML).toBe('<div class="hl-page"><header class="hl-page__header" data-hl-sticky="true"><div class="hl-page__heading-copy"><h1 class="hl-page__title">Campus tasks</h1><div class="hl-page__subtitle">Open work at this place</div></div><div class="hl-page__actions"><button type="button">New task</button></div></header><section tabindex="0" class="hl-page__body" data-hl-padding="md"><p>Body</p></section></div>')
  })

  it('emits the shared markup for a non-sticky h2 page with lg padding', () => {
    const { container } = render(<Page title="Campus tasks" titleAs="h2" sticky={false} bodyPadding="lg">Body</Page>)
    expect(container.innerHTML).toBe('<div class="hl-page"><header class="hl-page__header"><div class="hl-page__heading-copy"><h2 class="hl-page__title">Campus tasks</h2></div></header><section tabindex="0" class="hl-page__body" data-hl-padding="lg">Body</section></div>')
  })

  it('emits no subtitle or actions container for null slots, as Blazor does', () => {
    const { container } = render(<Page title="Campus tasks" subtitle={null} actions={null}>Body</Page>)
    expect(container.innerHTML).toBe('<div class="hl-page"><header class="hl-page__header" data-hl-sticky="true"><div class="hl-page__heading-copy"><h1 class="hl-page__title">Campus tasks</h1></div></header><section tabindex="0" class="hl-page__body" data-hl-padding="md">Body</section></div>')
  })

  it('omits wrappers for boolean slots', () => {
    const { container } = render(<Page title="Campus tasks" subtitle={false} actions={false}>Body</Page>)
    expect(container.querySelector('.hl-page__subtitle')).toBeNull()
    expect(container.querySelector('.hl-page__actions')).toBeNull()
  })
})
