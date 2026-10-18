import { describe, expect, it } from 'vitest'
import { estimateTotals, exchangeEligibility, pickShippingRate, previewCancellation, toNpr } from './pricing'
import type { ShippingRate, TaxRate } from './types'

const rates: ShippingRate[] = [
  { id: '1', name: 'World', country_codes: [], base_price: 20, per_additional_item: 5, free_over: 500, est_days_min: 8, est_days_max: 18 },
  { id: '2', name: 'US', country_codes: ['US'], base_price: 10, per_additional_item: 2, free_over: null, est_days_min: 5, est_days_max: 9 },
]
const taxes: TaxRate[] = [{ country_code: 'GB', label: 'VAT', rate: 0.2 }]

describe('shipping + tax estimate (matches create_order SQL)', () => {
  it('prefers a country-specific rate over the fallback', () => {
    expect(pickShippingRate(rates, 'us')?.id).toBe('2')
    expect(pickShippingRate(rates, 'FR')?.id).toBe('1')
  })
  it('matches the SQL test fixture: 320 subtotal, 3 items, GB => 30 shipping, 64 tax, 414 total', () => {
    const e = estimateTotals(320, 3, 'GB', rates, taxes)
    expect([e.shipping, e.tax, e.total]).toEqual([30, 64, 414])
    expect(e.taxLabel).toBe('VAT')
  })
  it('free shipping over threshold', () => {
    expect(estimateTotals(600, 1, 'FR', rates, taxes).shipping).toBe(0)
  })
  it('reports unshippable when no rate applies', () => {
    expect(estimateTotals(50, 1, 'FR', [rates[1]], taxes).shippable).toBe(false)
  })
})

describe('refund / exchange policy preview (matches submit_order_request SQL)', () => {
  it('full refund before shipping', () => {
    expect(previewCancellation('order_placed', 'paid', 414, false)).toEqual({ ok: true, refund: 414, fee: 0 })
  })
  it('30% fee after shipping', () => {
    expect(previewCancellation('shipped', 'paid', 100, false)).toEqual({ ok: true, fee: 30, refund: 70 })
  })
  it('used products excluded after shipping', () => {
    expect(previewCancellation('shipped', 'paid', 100, true).ok).toBe(false)
  })
  it('delivered or unpaid orders cannot be canceled', () => {
    expect(previewCancellation('delivered', 'paid', 100, false).ok).toBe(false)
    expect(previewCancellation('order_placed', 'pending', 100, false).ok).toBe(false)
  })
  it('exchange window is 7 days from delivery', () => {
    const delivered = '2026-10-01T00:00:00Z'
    expect(exchangeEligibility('delivered', delivered, new Date('2026-10-07T00:00:00Z')).ok).toBe(true)
    expect(exchangeEligibility('delivered', delivered, new Date('2026-10-09T00:00:00Z')).ok).toBe(false)
    expect(exchangeEligibility('shipped', null, new Date()).ok).toBe(false)
  })
  it('converts USD to NPR explicitly', () => {
    expect(toNpr(10.5, 133)).toBe(1396.5)
  })
})
