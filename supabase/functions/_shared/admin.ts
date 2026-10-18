import type { Env, PaymentRow } from './types.ts'
import { HttpError } from './types.ts'
import { paypalRefund } from './providers/paypal.ts'

export interface RefundRow { id: string; order_id: string; payment_id: string | null; amount: number; currency: string; status: string; method: string; provider_refund_id: string | null; reason: string | null }
export interface AdminStore {
  getRefund(id: string): Promise<RefundRow | null>
  getPayment(id: string): Promise<PaymentRow | null>
  setRefundProcessing(id: string, providerRefundId: string | null): Promise<void>
  recordRefundResult(refundId: string, success: boolean, providerRefundId: string | null, failure: string | null, actor: string): Promise<void>
}
export type RefundOutcome = 'completed' | 'processing' | 'failed' | 'already_completed'

/**
 * Executes a refund through the provider's own API (PayPal). The refund is recorded as completed only when PayPal
 * itself reports COMPLETED; PENDING stays 'processing' until the PayPal webhook confirms it.
 */
export async function executeProviderRefund(s: AdminStore, env: Env, f: typeof fetch, refundId: string, actor: string): Promise<RefundOutcome> {
  const rf = await s.getRefund(refundId)
  if (!rf) throw new HttpError(404, 'REFUND_NOT_FOUND')
  if (rf.status === 'completed') return 'already_completed'
  if (rf.method !== 'provider_api' || !rf.payment_id) throw new HttpError(409, 'MANUAL_REFUND', 'This refund must be issued manually, then confirmed with the provider reference.')
  const pay = await s.getPayment(rf.payment_id)
  if (!pay || pay.provider !== 'paypal' || !pay.provider_transaction_id) throw new HttpError(409, 'NO_CAPTURE', 'No PayPal capture is recorded for this payment.')
  const r = await paypalRefund(env, f, { captureId: pay.provider_transaction_id, refundId: rf.id, amount: rf.amount, currency: rf.currency, note: rf.reason ?? undefined })
  if (r.status === 'COMPLETED' && r.id) { await s.recordRefundResult(rf.id, true, r.id, null, actor); return 'completed' }
  if (r.status === 'PENDING') { await s.setRefundProcessing(rf.id, r.id); return 'processing' }
  await s.recordRefundResult(rf.id, false, null, 'PayPal rejected the refund', actor)
  return 'failed'
}

/** An admin attests that a manual (eSewa/Khalti) refund was issued and supplies the provider's reference. */
export async function confirmManualRefund(s: AdminStore, refundId: string, reference: string, actor: string): Promise<void> {
  const ref = reference.trim()
  if (ref.length < 4) throw new HttpError(422, 'PROVIDER_REFERENCE_REQUIRED', 'Enter the refund reference from the provider portal.')
  const rf = await s.getRefund(refundId)
  if (!rf) throw new HttpError(404, 'REFUND_NOT_FOUND')
  if (rf.method !== 'manual') throw new HttpError(409, 'NOT_MANUAL', 'This refund is processed through the provider API.')
  await s.recordRefundResult(rf.id, true, ref, null, actor)
}
