import { describe, expect, it } from 'vitest'
import { safeUrl } from '../safe-url.js'

describe('shared URL policy', () => {
  it.each([
    ['/path', false, true], ['./path', false, true], ['../path', false, true], ['?q=1', false, true], ['#section', false, true],
    ['http://example.invalid/', false, true], ['https://example.invalid/', false, true],
    ['javascript:void(0)', false, false], ['data:text/html,x', false, false], ['vbscript:msgbox(1)', false, false],
    ['//example.invalid/', false, false], [' /path', false, false], ['/bad\npath', false, false], ['/\\evil', false, false],
    ['https://', false, false], ['/bad%zz', false, false],
    ['/photo.png', true, true], ['https://example.invalid/a.png', true, true], ['data:image/svg+xml,%3Csvg%3E', true, false],
    ['http://example.invalid/a.png', true, false], ['//example.invalid/a.png', true, false], ['data:text/html,x', true, false],
  ])('classifies %s with image=%s as %s', (value, image, expected) => {
    expect(safeUrl(value, image)).toBe(expected)
  })
})
