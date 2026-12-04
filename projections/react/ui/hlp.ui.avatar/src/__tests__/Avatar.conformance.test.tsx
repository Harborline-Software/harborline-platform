import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Avatar, avatarInitials, type AvatarPresence, type AvatarSize } from '../Avatar'
import { fixture, sharedCases } from './fixtures'

// Expected values come from the neutral fixture corpus (conformance/hlp.ui.avatar/fixtures.yaml),
// which the component never reads; the colours and pixel sizes there are the DES-0008 prototype's.
const css = () => readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')
const rule = (selector: string) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return css().match(new RegExp(`${escaped} \\{([^}]*)\\}`))?.[1] ?? ''
}

describe('Avatar shared fixtures', () => {
  it('avatar.image', () => {
    const { input, expected } = fixture(sharedCases, 'avatar.image')
    render(<Avatar name={String(input.name)} src={String(input.src)} />)
    const image = document.querySelector('.hl-avatar img')
    expect(image !== null).toBe(expected.image)
    expect(image).toHaveAttribute('alt', expected.alt)
    expect(document.querySelector('.hl-avatar__initials') !== null).toBe(expected.initials)
    const { container } = render(<Avatar name={String(input.name)} src={String(input.blankSrc)} />)
    expect(container.querySelector('img') !== null).toBe(expected.blankSrcImage)
  })

  it('avatar.initials', () => {
    const { input, expected } = fixture(sharedCases, 'avatar.initials')
    const names = input.names as string[]
    expect(names.map(name => avatarInitials(name))).toEqual(expected.initials)
    for (const [index, name] of names.entries()) {
      const { unmount } = render(<Avatar name={name} />)
      expect(document.querySelector('.hl-avatar__initials')).toHaveTextContent((expected.initials as string[])[index])
      unmount()
    }
  })

  it('avatar.image-error', () => {
    const { input, expected } = fixture(sharedCases, 'avatar.image-error')
    render(<Avatar name={String(input.name)} src={String(input.src)} />)
    fireEvent.error(document.querySelector('.hl-avatar img')!)
    expect(document.querySelector('.hl-avatar img') !== null).toBe(expected.imageAfterError)
    expect(document.querySelector('.hl-avatar__initials')).toHaveTextContent(String(expected.initials))
  })

  it('avatar.image-error retries a source it failed on once the source has changed', () => {
    const { input, expected } = fixture(sharedCases, 'avatar.image-error')
    const { container, rerender } = render(<Avatar name={String(input.name)} src={String(input.src)} />)
    fireEvent.error(container.querySelector('img')!)
    for (const src of input.retrySrc as string[]) rerender(<Avatar name={String(input.name)} src={src} />)
    expect(container.querySelector('img')).toHaveAttribute('src', expected.retried)
  })

  it('avatar.presence', () => {
    const { input, expected } = fixture(sharedCases, 'avatar.presence')
    const presences = input.presences as AvatarPresence[]
    for (const [index, presence] of presences.entries()) {
      const { container, unmount } = render(<Avatar name="Ada Lovelace" presence={presence} />)
      const root = container.querySelector('.hl-avatar')!
      expect(root.querySelectorAll('.hl-avatar__presence')).toHaveLength((expected.dots as number[])[index])
      expect(root.getAttribute('data-presence')).toBe((expected.dataPresence as Array<string | null>)[index])
      unmount()
    }
    for (const [presence, colour] of Object.entries(expected.colours as Record<string, string>)) {
      expect(css()).toContain(`--hl-avatar-${presence}: ${colour};`)
      expect(rule(`.hl-avatar[data-presence='${presence}']`)).toContain(`--hl-avatar-presence: var(--hl-avatar-${presence});`)
    }
  })

  it('avatar.sizes', () => {
    const { input, expected } = fixture(sharedCases, 'avatar.sizes')
    const { container, unmount } = render(<Avatar name="Ada Lovelace" />)
    expect(container.querySelector('.hl-avatar')).toHaveAttribute('data-size', expected.default)
    unmount()
    for (const size of input.sizes as AvatarSize[]) {
      const { container: sized, unmount: done } = render(<Avatar name="Ada Lovelace" size={size} />)
      expect(sized.querySelector('.hl-avatar')).toHaveAttribute('data-size', size)
      done()
      expect(rule(`.hl-avatar[data-size='${size}']`)).toContain(`--hl-avatar-size: ${(expected.pixels as Record<string, number>)[size]}px;`)
    }
  })

  it('avatar.accessible-name', () => {
    const { input, expected } = fixture(sharedCases, 'avatar.accessible-name')
    const { unmount } = render(<Avatar name={String(input.name)} presence={input.presence as AvatarPresence} presenceLabel={String(input.presenceLabel)} />)
    expect(screen.getByRole(String(expected.role), { name: String(expected.name) })).toBeInTheDocument()
    unmount()
    render(<Avatar name={String(input.name)} presence={input.presence as AvatarPresence} />)
    expect(screen.getByRole(String(expected.role), { name: String(expected.nameWithoutLabel) })).toBeInTheDocument()
  })

  it('avatar.decorative', () => {
    const { input, expected } = fixture(sharedCases, 'avatar.decorative')
    const { container } = render(<Avatar decorative={Boolean(input.decorative)} name={String(input.name)} />)
    const root = container.querySelector('.hl-avatar')!
    expect(root.getAttribute('aria-hidden')).toBe(expected.ariaHidden)
    expect(root.getAttribute('role')).toBe(expected.role)
    expect(root.getAttribute('aria-label')).toBe(expected.ariaLabel)
  })

  it('avatar.xl-ring', () => {
    const { expected } = fixture(sharedCases, 'avatar.xl-ring')
    const ring = rule(String(expected.ringSelector))
    expect(ring).toContain('conic-gradient(')
    expect(ring).toContain('var(--hl-avatar-presence')
    const reduced = css().slice(css().indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduced.includes(`${String(expected.ringSelector)} { animation: none; }`)).toBe(expected.reducedMotionStill)
  })

  it('avatar.invalid-input', () => {
    const { input, expected } = fixture(sharedCases, 'avatar.invalid-input')
    expect(() => render(<Avatar name={String(input.name)} />)).toThrow(String(expected.error))
  })

  it('avatar.projection-equivalence', () => {
    fixture(sharedCases, 'avatar.projection-equivalence')
    const { container } = render(<Avatar className="consumer" data-test="x" name="Ada Lovelace" presence="online" size="lg" />)
    const root = container.querySelector('.hl-avatar')!
    expect(root).toHaveClass('hl-avatar', 'consumer')
    expect(root).toHaveAttribute('data-test', 'x')
    expect([...root.children].map(child => child.className)).toEqual(['hl-avatar__initials', 'hl-avatar__presence'])
  })
})
