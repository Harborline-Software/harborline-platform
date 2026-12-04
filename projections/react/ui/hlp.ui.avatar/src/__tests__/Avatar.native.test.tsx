import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Avatar, avatarInitials } from '../Avatar'
import { qualityCases } from './fixtures'

describe('Avatar React projection', () => {
  it('omits the presence label when presence is none', () => {
    const { container } = render(<Avatar name="Ada Lovelace" presence="none" presenceLabel="Away" />)
    expect(container.querySelector('.hl-avatar')).toHaveAttribute('aria-label', 'Ada Lovelace')
  })
  it('applies the shared image URL policy', () => {
    const cases: { url: string; allowed: boolean }[] = JSON.parse(readFileSync(resolve(process.cwd(), '../../../../conformance/hlp.ui.safe-url/fixtures.json'), 'utf8'))
    for (const { url, allowed } of cases) {
      const { container, unmount } = render(<Avatar name="Ada Lovelace" src={url} />)
      expect(Boolean(container.querySelector('img')), url).toBe(allowed)
      unmount()
    }
  })

  it.each(['//example.invalid/a.png', 'javascript:void(0)', 'http://example.invalid/a.png', ' /a.png', '/\\evil'])('falls back before creating an image for %s', src => {
    const { container } = render(<Avatar name="Ada Lovelace" src={src} />)
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('.hl-avatar__initials')?.textContent).toBe('AL')
  })
  it.each(['/photo.png', './photo.png', '../photo.png', '?photo=1', '#photo', 'https://example.invalid/a.png'])('keeps allowed photo %s', src => {
    const { container } = render(<Avatar name="Ada Lovelace" src={src} />)
    expect(container.querySelector('img')).toHaveAttribute('src', src)
  })
  it('tries a new photo source again after an earlier one failed', () => {
    const { container, rerender } = render(<Avatar name="Ada Lovelace" src="/a.png" />)
    fireEvent.error(container.querySelector('img')!)
    expect(container.querySelector('img')).toBeNull()
    rerender(<Avatar name="Ada Lovelace" src="/b.png" />)
    expect(container.querySelector('img')).toHaveAttribute('src', '/b.png')
  })

  it('keeps a letter and its combining mark together as one initial', () => {
    expect(avatarInitials('émile')).toBe('ÉM')
  })

  it('draws the presence dot at the lower inline-end corner with a surface-coloured ring', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')
    const dot = css.match(/\.hl-avatar__presence \{([^}]*)\}/)![1]
    expect(dot).toContain('inset-block-end: 0;')
    expect(dot).toContain('inset-inline-end: 0;')
    expect(dot).toContain('box-shadow: 0 0 0 2px var(--hl-avatar-ring);')
    expect(dot).toContain('background: var(--hl-avatar-presence);')
  })

  it('keeps the dot visible in forced colours and the ring still under reduced motion', () => {
    const css = readFileSync(resolve(import.meta.dirname, '../style.css'), 'utf8')
    expect(css).toContain('@media (forced-colors: active)')
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
  })

  it('consumes every frozen quality case', () => {
    expect([...new Set(qualityCases.map(value => value.id))]).toEqual([
      'avatar.quality.name',
      'avatar.quality.reflow',
      'avatar.quality.rtl',
      'avatar.quality.graphemes',
      'avatar.quality.light-dark',
      'avatar.quality.tokens',
      'avatar.quality.forced-colors',
      'avatar.quality.reduced-motion',
      'avatar.quality.visual-parity',
    ])
  })
})
