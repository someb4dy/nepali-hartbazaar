import { createClient } from '@supabase/supabase-js'
import { env, isSupabaseConfigured } from './env'

// Without credentials the client points at a dead local URL; Layout shows a setup banner instead of the app failing silently.
export const supabase = createClient(
  isSupabaseConfigured ? env.supabaseUrl : 'http://localhost:54321',
  isSupabaseConfigured ? env.supabaseAnonKey : 'public-anon-key-not-configured',
  { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } },
)

/** Invoke an Edge Function with the signed-in user's JWT; throws a readable Error on failure. */
export async function callFunction<T>(name: string, body: unknown): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { body: body as Record<string, unknown> })
  if (error) {
    let message = error.message
    const ctx = (error as { context?: Response }).context
    if (ctx && typeof ctx.json === 'function') {
      try { const j = await ctx.json(); if (j?.error) message = String(j.error) } catch { /* keep default */ }
    }
    throw new Error(message)
  }
  if (data && typeof data === 'object' && 'error' in data && (data as { error?: string }).error) throw new Error(String((data as { error: string }).error))
  return data as T
}

const KNOWN: Array<[string, string]> = [
  ['AUTH_REQUIRED', 'Please sign in to continue.'],
  ['EMPTY_CART', 'Your cart is empty.'],
  ['COUPON_NOT_FOUND', 'That coupon code is not valid.'],
  ['COUPON_INVALID', 'That coupon code is not valid.'],
  ['COUPON_NOT_STARTED', 'That coupon code is not active yet.'],
  ['COUPON_EXPIRED', 'That coupon code has expired. Remove it to continue.'],
  ['COUPON_USED_UP', 'That coupon code has been used up. Remove it to continue.'],
  ['COUPON_MIN_SUBTOTAL', 'Your order is below the minimum spend for that coupon. Remove it or add more items.'],
  ['INVALID_ADDRESS', 'Please complete every required delivery address field.'],
  ['INVALID_QUANTITY', 'One of the quantities is not valid.'],
  ['INSUFFICIENT_STOCK', 'Some items no longer have enough stock. Please review your cart.'],
  ['ITEM_UNAVAILABLE', 'An item in your cart is no longer available. Please review your cart.'],
  ['NOT_SHIPPABLE', 'We do not currently ship to that country.'],
  ['ORDER_NOT_FOUND', 'We could not find that order.'],
  ['NOT_ELIGIBLE_STATUS', 'This order is not eligible for that request in its current state.'],
  ['USED_PRODUCT_NOT_ELIGIBLE', 'Used products are not eligible for a refund.'],
  ['EXCHANGE_WINDOW_EXPIRED', 'The exchange window for this order has closed.'],
  ['EXCHANGE_REASON_NOT_ELIGIBLE', 'Exchanges are available for incorrect or damaged items.'],
  ['REQUEST_ALREADY_OPEN', 'There is already an open request for this order.'],
  ['TOO_MANY_FILES', 'You can attach up to 5 files.'],
  ['INVALID_EVIDENCE', 'One of the attached files is not valid.'],
  ['FORBIDDEN', 'You do not have permission to do that.'],
  ['INVALID_TRANSITION', 'That status change is not allowed from the current status.'],
  ['TRACKING_REQUIRED', 'Add a carrier and tracking number before marking an order as shipped.'],
  ['DECISION_NOTE_REQUIRED', 'Please record a note explaining your decision.'],
  ['REFUND_EXCEEDS_TOTAL', 'That refund would exceed the order total.'],
  ['PROVIDER_REFERENCE_REQUIRED', 'A provider reference is required to confirm a refund.'],
]

/** Turns any thrown value into a message that is safe and useful to show a customer. */
export function friendlyError(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : (err as { message?: string } | null)?.message ?? ''
  for (const [code, text] of KNOWN) if (raw.includes(code)) return text
  if (/failed to fetch|networkerror|load failed/i.test(raw)) return 'Network problem. Please check your connection and try again.'
  if (/jwt|not authenticated/i.test(raw)) return 'Your session has expired. Please sign in again.'
  return raw || 'Something went wrong. Please try again.'
}
