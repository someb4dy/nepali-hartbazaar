import { describe, expect, it } from 'vitest'
import { galleryFor, initialSelection, optionAvailability, resolveVariant, selectOption, variantPrice } from './variants'
import type { ProductImage, Variant } from './types'

const v = (id: string, color: string, size: string | null, price: number | null, stock: number): Variant =>
  ({ id, product_id: 'p', sku: id, color, size, material: null, price, stock_quantity: stock, is_active: true })
const variants = [v('1', 'Red', 'S', null, 0), v('2', 'Red', 'L', null, 3), v('3', 'Blue', 'S', 120, 2)]
const img = (id: string, color: string | null, order: number): ProductImage => ({ id, product_id: 'p', variant_color: color, url: id, alt: null, sort_order: order })

describe('variant selection', () => {
  it('starts on the first in-stock variant', () => {
    expect(initialSelection(variants)).toMatchObject({ color: 'Red', size: 'L' })
  })
  it('resolves variant and variant-specific price', () => {
    const blue = resolveVariant(variants, { color: 'Blue' })
    expect(blue?.id).toBe('3')
    expect(variantPrice(blue, 100)).toBe(120)
    expect(variantPrice(resolveVariant(variants, { color: 'Red', size: 'L' }), 100)).toBe(100)
  })
  it('switching colour snaps to a valid combination', () => {
    const next = selectOption(variants, { color: 'Red', size: 'L' }, 'color', 'Blue')
    expect(next).toMatchObject({ color: 'Blue', size: 'S' })
  })
  it('reports out-of-stock options', () => {
    expect(optionAvailability(variants, { color: 'Red' }, 'size')).toEqual({ S: false, L: true })
  })
})

describe('colour galleries', () => {
  const images = [img('shared', null, 0), img('blue2', 'Blue', 1), img('blue1', 'Blue', 0), img('red1', 'Red', 0)]
  it('shows the selected colour first, then shared images', () => {
    expect(galleryFor(images, 'Blue').map((i) => i.url)).toEqual(['blue1', 'blue2', 'shared'])
  })
  it('falls back to shared images when a colour has none', () => {
    expect(galleryFor(images, 'Green').map((i) => i.url)).toEqual(['shared'])
  })
})
