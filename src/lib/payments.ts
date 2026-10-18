import { callFunction } from './supabase'
import type { AddressInput, PaymentProvider, PlaceProvider } from './types'

export interface PaymentConfig {
  paypal: boolean; esewa: boolean; khalti: boolean; usd_to_npr: number
  cod: boolean; cod_limit_usd: number; cod_limit_npr: number; deposit_pct: number
}
export type NextAction =
  | { type: 'redirect'; url: string }
  | { type: 'form'; url: string; fields: Record<string, string> }

export interface PlacedOrder {
  order: { id: string; order_number: string; total: number; currency: string }
  payable: { currency: string; amount: number; fx_rate: number | null }
  next: NextAction
}
export interface VerifyResult { status: 'paid' | 'pending' | 'failed' | 'canceled' | 'refund_pending'; order_id: string; order_number: string }

export const getPaymentConfig = () => callFunction<PaymentConfig>('checkout', { action: 'config' })

export const placeOrder = (p: {
  items: { variant_id: string; quantity: number }[]; address: AddressInput; email: string; phone: string
  idempotency_key: string; provider: PlaceProvider; coupon?: string
}) => callFunction<PlacedOrder>('checkout', { action: 'place', ...p })

export const retryPayment = (orderId: string, provider: PaymentProvider) =>
  callFunction<PlacedOrder>('checkout', { action: 'retry', order_id: orderId, provider })

/** The provider redirect is never trusted: the server re-verifies with the provider's API. */
export const verifyPayment = (p: { provider: PaymentProvider; order_id: string; params: Record<string, string> }) =>
  callFunction<VerifyResult>('checkout', { action: 'verify', ...p })

/** Follows a NextAction: a plain redirect, or an auto-submitted POST form (eSewa). */
export function followNext(next: NextAction): void {
  if (next.type === 'redirect') { window.location.assign(next.url); return }
  const form = document.createElement('form')
  form.method = 'POST'; form.action = next.url
  for (const [k, v] of Object.entries(next.fields)) {
    const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = v; form.appendChild(i)
  }
  document.body.appendChild(form); form.submit()
}
