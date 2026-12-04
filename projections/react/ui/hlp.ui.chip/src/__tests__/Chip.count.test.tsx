import { render, screen, cleanup } from '@testing-library/react'
import { afterEach, it, expect } from 'vitest'
import { Chip } from '../Chip'
import { fixture, sharedCases } from './fixtures'
afterEach(cleanup)
it.each(['', '   ', undefined])('uses visible text for a blank accessible label %s', label => {
  render(<Chip text="Open" count={12} accessibleLabel={label} />)
  expect(screen.getByRole('button', { name: 'Open 12' })).toBeInTheDocument()
})
it('uses visible text for a whitespace label without a count', () => {
  render(<Chip text="Open" accessibleLabel="   " />)
  expect(screen.getByRole('button', { name: 'Open' })).not.toHaveAttribute('aria-label')
})
it('keeps the label and count as the only flex items', () => {
  render(<Chip text="Open" count={12} defaultSelected />)
  const body = screen.getByRole('button', { name: 'Open 12' })
  expect(Array.from(body.children, child => child.className)).toEqual(['hl-chip__text', 'hl-chip__count'])
})
// T-1303 acceptance 2–3: ticket literals are the oracle.
it.each(['chip.count-number', 'chip.count-zero', 'chip.count-string', 'chip.count-max-safe-integer', 'chip.count-exact-quoted-digits'])('%s renders its fixture count and name', id => {
  const { input, expected } = fixture(sharedCases, id)
  if ((typeof input.count !== 'number' && typeof input.count !== 'string') || typeof expected.accessibleName !== 'string') throw new Error('invalid fixture')
  render(<Chip text="Open" count={input.count} />)
  const body = screen.getByRole('button', { name: expected.accessibleName })
  expect(body).toHaveTextContent(expected.accessibleName)
  expect(body.querySelector('.hl-chip__count')?.textContent).toBe(expected.text)
})
it('appends the count to an accessible label without changing the remove label', () => {
  render(<Chip accessibleLabel="Open" removable {...{ count: 12 }} />)
  expect(screen.getByRole('button', { name: 'Open 12' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Remove Open' })).toBeInTheDocument()
})
const invalid = fixture(sharedCases, 'chip.invalid-count')
if (!Array.isArray(invalid.input.values) || typeof invalid.expected.error !== 'string') throw new Error('invalid fixture')
it.each(invalid.input.values)('rejects invalid count %s', count => {
  expect(() => render(<Chip text="Open" count={count} />)).toThrow(invalid.expected.error)
})

it.each([false, true])('non-selectable counted chip exposes text without a prohibited label, removable=%s', removable => {
  const { container } = render(<Chip text="Visible" accessibleLabel="Open" count={12} selectable={false} removable={removable} />)
  const body = container.querySelector('.hl-chip__body')!
  expect(body).not.toHaveAttribute('aria-label')
  expect(body.querySelector('[aria-hidden="true"].hl-chip__text')).toHaveTextContent('Visible')
  expect(body.querySelector('.hl-chip__sr-only')).toHaveTextContent('Open')
  expect(body.querySelector('.hl-chip__count')).toHaveTextContent('12')
})
it.each([NaN, Infinity, -Infinity])('rejects non-finite count %s', count => {
  expect(() => render(<Chip text="Open" count={count} />)).toThrow('invalid-count')
})
it('non-selectable whitespace label falls back to visible text', () => {
  const { container } = render(<Chip text="Open" accessibleLabel="   " count={12} selectable={false} />)
  const body = container.querySelector('.hl-chip__body')!
  expect(body.querySelector('.hl-chip__sr-only')).toBeNull()
  expect(body.querySelector('.hl-chip__text')).not.toHaveAttribute('aria-hidden')
  expect(body).toHaveTextContent('Open 12')
})
it('marks both parts of a removable non-selectable selected chip', () => {
  const { container } = render(<Chip text="Open" selectable={false} removable selected />)
  expect(container.querySelector('.hl-chip')).toHaveAttribute('data-hl-selected', 'true')
  expect(container.querySelector('.hl-chip__body')).toHaveAttribute('data-hl-selected', 'true')
})
