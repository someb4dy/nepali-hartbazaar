import { beforeEach, describe, expect, it } from 'vitest'
import { readRecent, rememberRecent, RECENT_LIMIT } from './recent'

describe('recently viewed', () => {
  beforeEach(() => window.localStorage.clear())

  it('starts empty', () => {
    expect(readRecent()).toEqual([])
  })

  it('puts the newest view first and does not repeat a slug', () => {
    rememberRecent('a')
    rememberRecent('b')
    rememberRecent('a')
    expect(readRecent()).toEqual(['a', 'b'])
  })

  it('keeps only the most recent views', () => {
    for (let i = 0; i < RECENT_LIMIT + 5; i++) rememberRecent(`p-${i}`)
    const list = readRecent()
    expect(list).toHaveLength(RECENT_LIMIT)
    expect(list[0]).toBe(`p-${RECENT_LIMIT + 4}`)
  })

  it('ignores corrupted stored values', () => {
    window.localStorage.setItem('nhb.recent.v1', '{not json')
    expect(readRecent()).toEqual([])
    window.localStorage.setItem('nhb.recent.v1', JSON.stringify({ a: 1 }))
    expect(readRecent()).toEqual([])
    window.localStorage.setItem('nhb.recent.v1', JSON.stringify(['ok', 42, '', null]))
    expect(readRecent()).toEqual(['ok'])
  })

  it('ignores empty slugs when remembering', () => {
    rememberRecent('')
    expect(readRecent()).toEqual([])
  })
})
