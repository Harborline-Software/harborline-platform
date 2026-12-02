import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { Avatar, avatarInitials } from '../Avatar'
import { qualityCases } from './fixtures'

describe('Avatar React projection', () => {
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
