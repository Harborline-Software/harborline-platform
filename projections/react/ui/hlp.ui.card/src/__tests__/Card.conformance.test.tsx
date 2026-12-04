import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import {
  Card,
  CardActions,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardMedia,
  CardOverline,
  CardTitle,
  type CardPadding,
  type CardTone,
  type CardVariant,
} from '../Card'
import { fixture, sharedCases } from './fixtures'

describe('Card revision-1 shared fixtures', () => {
  it('consumes every frozen neutral case', () => {
    expect(sharedCases.map(value => value.id)).toEqual([
      'card.defaults',
      'card.appearances',
      'card.padding',
      'card.horizontal',
      'card.separators',
      'card.heading-level',
      'card.region-composition',
      'card.react-compatibility-facades',
      'card.host-attributes',
      'card.frame-treatments',
      'card.header-slots',
      'card.projection-equivalence',
    ])
  })

  it('card.defaults', () => {
    fixture(sharedCases, 'card.defaults')
    render(<Card data-testid="card"><CardHeader>Header</CardHeader><CardContent>Body</CardContent></Card>)
    const card = screen.getByTestId('card')
    expect(card).toHaveAttribute('data-hl-variant', 'outlined')
    expect(card).toHaveAttribute('data-hl-padding', 'md')
    expect(card).toHaveAttribute('data-hl-orientation', 'vertical')
    expect(card).toHaveAttribute('data-hl-separators', 'false')
    expect(card).not.toHaveAttribute('role')
  })

  it('card.appearances', () => {
    const value = fixture(sharedCases, 'card.appearances')
    for (const variant of value.input.values as CardVariant[]) {
      const { unmount } = render(<Card data-testid={variant} variant={variant}><CardContent>{variant}</CardContent></Card>)
      expect(screen.getByTestId(variant)).toHaveAttribute('data-hl-variant', variant)
      unmount()
    }
  })

  it('card.padding', () => {
    const value = fixture(sharedCases, 'card.padding')
    for (const padding of value.input.values as CardPadding[]) {
      const { unmount } = render(
        <Card padding={padding}>
          <CardHeader data-testid="header">Header</CardHeader>
          <CardContent data-testid="content">Body</CardContent>
        </Card>,
      )
      expect(screen.getByTestId('header')).toHaveAttribute('data-hl-padding', padding)
      expect(screen.getByTestId('content')).toHaveAttribute('data-hl-padding', padding)
      unmount()
    }
  })

  it('card.horizontal', () => {
    fixture(sharedCases, 'card.horizontal')
    render(<Card data-testid="card" orientation="horizontal"><CardContent data-testid="content">Body</CardContent></Card>)
    expect(screen.getByTestId('card')).toHaveAttribute('data-hl-orientation', 'horizontal')
    expect(screen.getByTestId('content')).toHaveAttribute('data-hl-flex', 'true')
  })

  it('card.separators', () => {
    fixture(sharedCases, 'card.separators')
    render(
      <Card data-testid="card" orientation="horizontal" separators>
        <CardHeader>Header</CardHeader><CardContent>Body</CardContent>
      </Card>,
    )
    expect(screen.getByTestId('card')).toHaveAttribute('data-hl-separators', 'true')
  })

  it('card.heading-level', () => {
    fixture(sharedCases, 'card.heading-level')
    const levels = [1, 2, 3, 4, 5, 6] as const
    const { rerender } = render(<CardTitle>Title</CardTitle>)
    expect(screen.getByRole('heading', { level: 3 })).toBeInTheDocument()
    for (const level of levels) {
      rerender(<CardTitle as={`h${level}` as const}>Title</CardTitle>)
      expect(screen.getByRole('heading', { level })).toBeInTheDocument()
    }
  })

  it('card.region-composition', () => {
    fixture(sharedCases, 'card.region-composition')
    render(
      <Card>
        <CardHeader><CardTitle>Inspection</CardTitle></CardHeader>
        <CardContent><strong>Caller content</strong></CardContent>
      </Card>,
    )
    expect(screen.getByRole('heading', { name: 'Inspection' })).toBeInTheDocument()
    expect(screen.getByText('Caller content')).toBeInTheDocument()
  })

  it('card.react-compatibility-facades', () => {
    fixture(sharedCases, 'card.react-compatibility-facades')
    render(
      <Card asChild variant="elevated">
        <article data-testid="article">
          <CardDescription>Description</CardDescription>
          <CardFooter>Footer</CardFooter>
        </article>
      </Card>,
    )
    expect(screen.getByTestId('article')).toHaveClass('hl-card')
    expect(screen.getByTestId('article')).toHaveAttribute('data-hl-variant', 'elevated')
    expect(screen.getByText('Description').tagName).toBe('P')
    expect(screen.getByText('Footer')).toHaveClass('hl-card__footer')
  })

  it('card.header-slots selected link and clamp boundaries', () => {
    render(<Card selected><CardTitle href="#access">Access</CardTitle><CardDescription lines={1}>One</CardDescription><CardDescription lines={3}>Three</CardDescription></Card>)
    expect(screen.getByRole('link', { name: 'Access' })).toHaveAttribute('aria-current', 'true')
    expect(screen.getByText('One')).toHaveAttribute('data-hl-clamp', '1')
    expect(screen.getByText('Three')).toHaveAttribute('data-hl-clamp', '3')
  })

  it('card.host-attributes', () => {
    fixture(sharedCases, 'card.host-attributes')
    render(<Card className="consumer" data-case="card" data-testid="card"><CardContent>Body</CardContent></Card>)
    expect(screen.getByTestId('card')).toHaveClass('hl-card', 'consumer')
    expect(screen.getByTestId('card')).toHaveAttribute('data-case', 'card')
  })

  it('card.frame-treatments', () => {
    const value = fixture(sharedCases, 'card.frame-treatments')
    const { rerender } = render(<Card data-testid="card"><CardContent>Body</CardContent></Card>)
    for (const attribute of Object.values(value.expected.attributes as Record<string, string>)) {
      expect(screen.getByTestId('card')).not.toHaveAttribute(attribute)
    }
    for (const tone of value.input.tones as CardTone[]) {
      rerender(<Card data-testid="card" tone={tone}><CardContent>Body</CardContent></Card>)
      expect(screen.getByTestId('card')).toHaveAttribute('data-hl-tone', tone)
    }
    rerender(<Card data-testid="card" accent="none"><CardContent>Body</CardContent></Card>)
    expect(screen.getByTestId('card')).not.toHaveAttribute('data-hl-accent')
    rerender(<Card data-testid="card" accent="top" interactive selected><CardContent>Body</CardContent></Card>)
    expect(screen.getByTestId('card')).toHaveAttribute('data-hl-accent', 'top')
    for (const attribute of ['data-hl-interactive', 'data-hl-selected']) {
      expect(screen.getByTestId('card')).toHaveAttribute(attribute, 'true')
    }
    expect(screen.getByTestId('card')).not.toHaveAttribute('role')
    expect(screen.getByTestId('card')).not.toHaveAttribute('tabindex')
  })

  it('card.header-slots', () => {
    fixture(sharedCases, 'card.header-slots')
    render(
      <Card>
        <CardHeader>
          <CardMedia data-testid="media">M</CardMedia>
          <CardOverline>Grounds</CardOverline>
          <CardTitle href="#access">Access</CardTitle>
          <CardDescription lines={2}>Two lines</CardDescription>
          <CardActions data-testid="actions">A</CardActions>
        </CardHeader>
        <CardFooter>Footer</CardFooter>
      </Card>,
    )
    expect(screen.getByTestId('media')).toHaveClass('hl-card__media')
    expect(screen.getByText('Grounds')).toHaveClass('hl-card__overline')
    expect(screen.getByRole('link', { name: 'Access' })).toHaveClass('hl-card__link')
    expect(screen.getByRole('link', { name: 'Access' })).not.toHaveAttribute('aria-current')
    expect(screen.getByText('Two lines')).toHaveAttribute('data-hl-clamp', '2')
    expect(screen.getByTestId('actions')).toHaveClass('hl-card__actions')
    expect(screen.getByText('Footer')).toHaveClass('hl-card__footer')
  })

  it('card.projection-equivalence', () => {
    fixture(sharedCases, 'card.projection-equivalence')
    render(
      <Card data-testid="card" orientation="horizontal" padding="lg" separators variant="raised">
        <CardHeader data-testid="header"><CardTitle as="h2">Title</CardTitle></CardHeader>
        <CardContent data-testid="content">Body</CardContent>
      </Card>,
    )
    expect(screen.getByTestId('card')).toHaveAttribute('data-hl-orientation', 'horizontal')
    expect(screen.getByTestId('header')).toHaveAttribute('data-hl-padding', 'lg')
    expect(screen.getByTestId('content')).toHaveAttribute('data-hl-padding', 'lg')
    expect(screen.getByRole('heading', { level: 2 })).toBeInTheDocument()
  })
})
