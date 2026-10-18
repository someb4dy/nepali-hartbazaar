import type { OrderStatus, PaymentStatus, RefundPolicy, ShippingRate, TaxRate } from './types'

export const DEFAULT_POLICY: RefundPolicy = {
  pre_shipping_refund_pct: 100,
  post_shipping_fee_pct: 30,
  exchange_window_days: 7,
  exclude_used_products: true,
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** A flash sale is running when it has a discount and its end time is still in the future. */
export function saleActive(salePercent: number | null | undefined, saleEndsAt: string | null | undefined, now: Date = new Date()): boolean {
  return Number(salePercent ?? 0) > 0 && !!saleEndsAt && new Date(saleEndsAt).getTime() > now.getTime()
}

/** Mirrors public.effective_unit_price: the flash-sale price while the sale is running, otherwise the normal price. */
export function effectiveUnitPrice(
  price: number, salePercent: number | null | undefined, saleEndsAt: string | null | undefined, now: Date = new Date(),
): number {
  if (!saleActive(salePercent, saleEndsAt, now)) return round2(price)
  return round2((price * (100 - Number(salePercent))) / 100)
}

const COUPON_MESSAGES: Record<string, string> = {
  COUPON_NOT_FOUND: 'That code is not valid.',
  COUPON_INVALID: 'That code is not valid.',
  COUPON_NOT_STARTED: 'That code is not active yet.',
  COUPON_EXPIRED: 'That code has expired.',
  COUPON_USED_UP: 'That code has already been used the maximum number of times.',
  COUPON_MIN_SUBTOTAL: 'Your order is below the minimum spend for that code.',
}
/** Turns a coupon error ("CODE" or "CODE: detail") into a sentence a shopper can act on. */
export function couponErrorMessage(raw: string): string {
  const code = raw.split(':')[0].trim()
  return COUPON_MESSAGES[code] ?? 'We could not apply that code. Please try again.'
}

/** Country-specific rate beats the worldwide fallback (empty country list); cheapest wins. Mirrors create_order. */
export function pickShippingRate(rates: ShippingRate[], country: string): ShippingRate | null {
  const cc = country.toUpperCase()
  const active = rates.filter((r) => r.is_active !== false)
  const byPrice = (a: ShippingRate, b: ShippingRate) => a.base_price - b.base_price
  return (
    active.filter((r) => r.country_codes.includes(cc)).sort(byPrice)[0] ??
    active.filter((r) => r.country_codes.length === 0).sort(byPrice)[0] ??
    null
  )
}

export interface Totals {
  subtotal: number; discount: number; shipping: number; tax: number; total: number
  taxLabel: string | null; shippable: boolean; rate: ShippingRate | null
}

/**
 * CLIENT-SIDE ESTIMATE ONLY. It mirrors public.create_order so customers see the same numbers up front,
 * but the database recomputes prices, the coupon, shipping, tax and total, and is the single source of truth.
 * Free shipping is judged on the gross subtotal; tax is charged on the subtotal after the discount.
 */
export function estimateTotals(
  subtotal: number, itemCount: number, country: string, rates: ShippingRate[], taxes: TaxRate[], discount = 0,
): Totals {
  const sub = round2(subtotal)
  const disc = Math.min(round2(Math.max(discount, 0)), sub)
  const rate = pickShippingRate(rates, country)
  let shipping = 0
  if (rate) {
    shipping = rate.base_price + rate.per_additional_item * Math.max(itemCount - 1, 0)
    if (rate.free_over !== null && sub >= rate.free_over) shipping = 0
  }
  shipping = round2(shipping)
  const t = taxes.find((x) => x.is_active !== false && x.country_code === country.toUpperCase())
  const tax = round2(round2(sub - disc) * Number(t?.rate ?? 0))
  return {
    subtotal: sub, discount: disc, shipping, tax, total: round2(sub - disc + shipping + tax),
    taxLabel: t?.label ?? null, shippable: rate !== null, rate,
  }
}

/** Explicit USD -> NPR conversion for eSewa/Khalti. The converted amount is shown before payment. */
export const toNpr = (usd: number, usdToNpr: number): number => round2(usd * usdToNpr)

export type CancellationPreview = { ok: true; refund: number; fee: number } | { ok: false; reason: string }

/** Mirrors submit_order_request (SQL). The database re-checks everything. */
export function previewCancellation(
  status: OrderStatus, paymentStatus: PaymentStatus, total: number, itemUsed: boolean, policy: RefundPolicy = DEFAULT_POLICY,
): CancellationPreview {
  if (paymentStatus !== 'paid' && paymentStatus !== 'partially_paid') return { ok: false, reason: 'Only paid orders can be canceled with a refund.' }
  if (status === 'order_placed' || status === 'processing') {
    const refund = round2((total * policy.pre_shipping_refund_pct) / 100)
    return { ok: true, refund, fee: round2(total - refund) }
  }
  if (status === 'shipped' || status === 'out_for_delivery') {
    if (itemUsed && policy.exclude_used_products) return { ok: false, reason: 'Used products are not eligible for a refund.' }
    const fee = round2((total * policy.post_shipping_fee_pct) / 100)
    return { ok: true, fee, refund: round2(total - fee) }
  }
  return { ok: false, reason: 'This order can no longer be canceled. If you received the wrong item, request an exchange.' }
}

export type Eligibility = { ok: true } | { ok: false; reason: string }

export function exchangeEligibility(status: OrderStatus, deliveredAt: string | null, now: Date = new Date(), policy: RefundPolicy = DEFAULT_POLICY): Eligibility {
  if (status !== 'delivered' || !deliveredAt) return { ok: false, reason: 'Exchanges can be requested after your order is delivered.' }
  const deadline = new Date(deliveredAt).getTime() + policy.exchange_window_days * 86_400_000
  if (now.getTime() > deadline) return { ok: false, reason: `The ${policy.exchange_window_days}-day exchange window has closed.` }
  return { ok: true }
}
