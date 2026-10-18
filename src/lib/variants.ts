import type { ProductImage, Variant } from './types'

export type OptionKey = 'color' | 'size' | 'material'
const KEYS: OptionKey[] = ['color', 'size', 'material']
export type Selection = Partial<Record<OptionKey, string | null>>

/** Distinct non-empty values of one option, in catalogue order. */
export function optionValues(variants: Variant[], key: OptionKey): string[] {
  return [...new Set(variants.filter((v) => v.is_active).map((v) => v[key]).filter((x): x is string => !!x))]
}

const matches = (v: Variant, sel: Selection, skip?: OptionKey): boolean =>
  KEYS.every((k) => k === skip || sel[k] == null || v[k] === sel[k])

/** The variant matching every chosen option; in-stock variants win when the selection is still ambiguous. */
export function resolveVariant(variants: Variant[], sel: Selection): Variant | undefined {
  const m = variants.filter((v) => v.is_active && matches(v, sel))
  return m.find((v) => v.stock_quantity > 0) ?? m[0]
}

/** Start on the first in-stock variant (or the first variant when everything is sold out). */
export function initialSelection(variants: Variant[]): Selection {
  const active = variants.filter((v) => v.is_active)
  const v = active.find((x) => x.stock_quantity > 0) ?? active[0]
  return v ? { color: v.color, size: v.size, material: v.material } : {}
}

/**
 * Change one option and snap the other options to the best valid combination:
 * keep as many existing choices as possible, preferring variants that are in stock.
 */
export function selectOption(variants: Variant[], sel: Selection, key: OptionKey, value: string): Selection {
  const pool = variants.filter((v) => v.is_active && v[key] === value)
  if (!pool.length) return sel
  const score = (v: Variant) => KEYS.filter((k) => k !== key && sel[k] != null && v[k] === sel[k]).length
  const best = [...pool].sort((a, b) => Number(b.stock_quantity > 0) - Number(a.stock_quantity > 0) || score(b) - score(a))
  const exact = pool.filter((v) => score(v) === KEYS.filter((k) => k !== key && sel[k] != null).length)
  const pick = exact.find((v) => v.stock_quantity > 0) ?? best[0]
  return { color: pick.color, size: pick.size, material: pick.material }
}

/** For each value of `key`: is there an in-stock variant with it, given the other chosen options? */
export function optionAvailability(variants: Variant[], sel: Selection, key: OptionKey): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  for (const val of optionValues(variants, key)) {
    out[val] = variants.some((v) => v.is_active && v[key] === val && v.stock_quantity > 0 && matches(v, sel, key))
  }
  return out
}

export const variantPrice = (v: Variant | undefined, basePrice: number): number => Number(v?.price ?? basePrice)

/** Gallery for a colour: that colour's images first, then shared images; every image when no colour is chosen. */
export function galleryFor(images: ProductImage[], color: string | null | undefined): ProductImage[] {
  const sorted = [...images].sort((a, b) => a.sort_order - b.sort_order)
  if (!color) return sorted
  const out = [...sorted.filter((i) => i.variant_color === color), ...sorted.filter((i) => i.variant_color === null)]
  return out.length ? out : sorted
}

export type StockState = 'in_stock' | 'low' | 'out'
export function stockState(qty: number | undefined): StockState {
  if (!qty || qty <= 0) return 'out'
  return qty <= 5 ? 'low' : 'in_stock'
}
export const variantLabel = (v: Pick<Variant, 'color' | 'size' | 'material'>): string => [v.color, v.size, v.material].filter(Boolean).join(' / ')
