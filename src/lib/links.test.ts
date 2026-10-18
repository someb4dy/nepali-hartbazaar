import { describe, expect, it } from 'vitest'
import { safeLink, wrapIndex } from './links'

describe('safeLink', () => {
  it('accepts site-relative paths as internal links', () => {
    expect(safeLink('/shop?sort=newest')).toEqual({ href: '/shop?sort=newest', external: false })
  })

  it('accepts http and https as external links', () => {
    expect(safeLink('https://example.com/offer')).toEqual({ href: 'https://example.com/offer', external: true })
    expect(safeLink('http://example.com')?.external).toBe(true)
  })

  it('rejects script, data and protocol-relative URLs', () => {
    expect(safeLink('javascript:alert(1)')).toBeNull()
    expect(safeLink('JavaScript:alert(1)')).toBeNull()
    expect(safeLink('data:text/html,hi')).toBeNull()
    expect(safeLink('//evil.example')).toBeNull()
  })

  it('returns null for empty or missing values', () => {
    expect(safeLink(null)).toBeNull()
    expect(safeLink(undefined)).toBeNull()
    expect(safeLink('   ')).toBeNull()
  })
})

describe('wrapIndex', () => {
  it('wraps forwards and backwards around the list', () => {
    expect(wrapIndex(3, 3)).toBe(0)
    expect(wrapIndex(-1, 3)).toBe(2)
    expect(wrapIndex(1, 3)).toBe(1)
  })

  it('returns 0 for an empty list', () => {
    expect(wrapIndex(5, 0)).toBe(0)
  })
})
