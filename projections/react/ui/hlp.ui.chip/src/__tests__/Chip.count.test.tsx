import { render, screen, cleanup } from '@testing-library/react'
import { afterEach, it, expect } from 'vitest'
import { Chip } from '../Chip'
import { fixture, sharedCases } from './fixtures'
afterEach(cleanup)
// T-1303 acceptance 2–3: ticket literals are the oracle.
it.each(['chip.count-number', 'chip.count-zero', 'chip.count-string'])('%s renders its fixture count and name', id => {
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
