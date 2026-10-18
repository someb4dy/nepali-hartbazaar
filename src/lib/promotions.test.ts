import { describe, expect, it } from 'vitest'
import { couponErrorMessage, effectiveUnitPrice, estimateTotals, saleActive } from './pricing'
import type { ShippingRate, TaxRate } from './types'

const NOW = new Date('2026-10-18T12:00:00Z')
const LATER = '2026-10-19T12:00:00Z'
const EARLIER = '2026-10-17T12:00:00Z'

const rates: ShippingRate[] = [
  { id: '1', name: 'World', country_codes: [], base_price: 20, per_additional_item: 5, free_over: 500, est_days_min: 8, est_days_max: 18 },
  { id: '2', name: 'US', country_codes: ['US'], base_price: 10, per_additional_item: 2, free_over: null, est_days_min: 5, est_days_max: 9 },
]
const taxes: TaxRate[] = [{ country_code: 'US', label: 'Sales tax', rate: 0.1 }]

describe('flash sales', () => {
  it('is active only with a discount and a future end time', () => {
    expect(saleActive(25, LATER, NOW)).toBe(true)
    expect(saleActive(25, EARLIER, NOW)).toBe(false)
    expect(saleActive(null, LATER, NOW)).toBe(false)
    expect(saleActive(0, LATER, NOW)).toBe(false)
    expect(saleActive(25, null, NOW)).toBe(false)
  })

  it('discounts the price while running and returns to normal after the end time', () => {
    expect(effectiveUnitPrice(100, 25, LATER, NOW)).toBe(75)
    expect(effectiveUnitPrice(19.99, 15, LATER, NOW)).toBe(16.99)
    expect(effectiveUnitPrice(100, 25, EARLIER, NOW)).toBe(100)
    expect(effectiveUnitPrice(100, null, null, NOW)).toBe(100)
  })
})

describe('coupon error messages', () => {
  it('turns server codes into readable sentences', () => {
    expect(couponErrorMessage('COUPON_EXPIRED: x')).toBe('That code has expired.')
    expect(couponErrorMessage('COUPON_NOT_FOUND')).toBe('That code is not valid.')
    expect(couponErrorMessage('SOMETHING_ELSE')).toBe('We could not apply that code. Please try again.')
  })
})

describe('estimateTotals with a discount', () => {
  it('takes the discount off before tax, and keeps the total consistent', () => {
    // 100 subtotal, 10 off, US: shipping 10 (one item), tax 10% of 90 = 9
    const t = estimateTotals(100, 1, 'US', rates, taxes, 10)
    expect(t.discount).toBe(10)
    expect(t.shipping).toBe(10)
    expect(t.tax).toBe(9)
    expect(t.total).toBe(109)
  })

  it('judges free shipping on the gross subtotal, not the discounted one', () => {
    const rule: ShippingRate[] = [{ ...rates[0], country_codes: ['US'], free_over: 100 }]
    const t = estimateTotals(100, 1, 'US', rule, [], 20)
    expect(t.shipping).toBe(0)
    expect(t.total).toBe(80)
  })

  it('never discounts more than the subtotal', () => {
    const t = estimateTotals(50, 1, 'US', rates, [], 500)
    expect(t.discount).toBe(50)
    expect(t.total).toBe(t.shipping)
  })

  it('defaults to no discount', () => {
    const t = estimateTotals(100, 1, 'US', rates, taxes)
    expect(t.discount).toBe(0)
    expect(t.total).toBe(100 + 10 + 10)
  })
})
