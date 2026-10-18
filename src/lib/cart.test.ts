import { describe, expect, it } from 'vitest'
import { addLine, clampQty, countItems, mergeCarts, parseStoredCart, removeLine, setLineQty } from './cart'

describe('cart', () => {
  it('adds new and existing lines', () => {
    let c = addLine([], 'a', 2)
    c = addLine(c, 'a', 1)
    c = addLine(c, 'b')
    expect(c).toEqual([{ variant_id: 'a', quantity: 3 }, { variant_id: 'b', quantity: 1 }])
    expect(countItems(c)).toBe(4)
  })
  it('caps by stock and by the per-line maximum', () => {
    expect(addLine([], 'a', 10, 3)[0].quantity).toBe(3)
    expect(addLine([{ variant_id: 'a', quantity: 19 }], 'a', 5)[0].quantity).toBe(20)
  })
  it('updates and removes', () => {
    const c = [{ variant_id: 'a', quantity: 2 }]
    expect(setLineQty(c, 'a', 5)[0].quantity).toBe(5)
    expect(setLineQty(c, 'a', 0)).toEqual([])
    expect(removeLine(c, 'a')).toEqual([])
  })
  it('merges guest cart into user cart', () => {
    expect(mergeCarts([{ variant_id: 'a', quantity: 2 }], [{ variant_id: 'a', quantity: 3 }, { variant_id: 'b', quantity: 1 }]))
      .toEqual([{ variant_id: 'a', quantity: 5 }, { variant_id: 'b', quantity: 1 }])
  })
  it('clamps weird quantities', () => {
    expect(clampQty(NaN)).toBe(1)
    expect(clampQty(-4)).toBe(1)
    expect(clampQty(2.9)).toBe(2)
    expect(clampQty(999)).toBe(20)
  })
  it('parses corrupted storage safely', () => {
    expect(parseStoredCart(null)).toEqual([])
    expect(parseStoredCart('not json')).toEqual([])
    expect(parseStoredCart('{"a":1}')).toEqual([])
    expect(parseStoredCart('[{"variant_id":"a","quantity":3},{"variant_id":5},null]')).toEqual([{ variant_id: 'a', quantity: 3 }])
  })
})
