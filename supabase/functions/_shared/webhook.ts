import type { PaymentRow, Provider } from './types.ts'

export interface WebhookStore {
  findPaymentByReference(provider: Provider, reference: string): Promise<PaymentRow | null>
  markPaid(a: { orderId: string; provider: Provider; reference: string; txn: string; amount: number; currency: string; raw: unknown }):
    Promise<{ already_paid?: boolean; duplicate?: boolean; refund_queued?: boolean; status: string }>
  markAttempt(orderId: string, provider: Provider, reference: string, status: 'failed' | 'canceled', raw?: unknown): Promise<void>
  findRefund(providerRefundId: string, customId: string | null): Promise<{ id: string; order_id: string; amount: number; status: string } | null>
  recordRefundResult(refundId: string, success: boolean, providerRefundId: string, failure: string | null): Promise<void>
}
export interface PayPalEvent {
  id: string; event_type: string
  resource?: {
    id?: string; custom_id?: string; status?: string; amount?: { value: string; currency_code: string }
    supplementary_data?: { related_ids?: { order_id?: string } }
  }
}
export type WebhookResult = 'ignored' | 'paid' | 'already_paid' | 'failed' | 'refunded' | 'unknown_payment'

/** Handles an already signature-verified, de-duplicated PayPal event. Idempotent. */
export async function handlePaypalEvent(
  s: WebhookStore, evt: PayPalEvent, hooks: { onPaid?: (orderId: string) => Promise<void>; onRefunded?: (orderId: string, amount: number) => Promise<void> } = {},
): Promise<WebhookResult> {
  const r = evt.resource ?? {}
  switch (evt.event_type) {
    case 'PAYMENT.CAPTURE.COMPLETED': {
      const ppOrder = r.supplementary_data?.related_ids?.order_id
      if (!ppOrder || !r.id || !r.amount) return 'ignored'
      const pay = await s.findPaymentByReference('paypal', ppOrder)
      if (!pay) return 'unknown_payment'
      const res = await s.markPaid({ orderId: pay.order_id, provider: 'paypal', reference: ppOrder, txn: r.id, amount: Math.round(Number(r.amount.value) * 100) / 100, currency: r.amount.currency_code, raw: evt })
      if (res.already_paid) return 'already_paid'
      await hooks.onPaid?.(pay.order_id)
      return 'paid'
    }
    case 'PAYMENT.CAPTURE.DENIED':
    case 'PAYMENT.CAPTURE.DECLINED': {
      const ppOrder = r.supplementary_data?.related_ids?.order_id
      if (!ppOrder) return 'ignored'
      const pay = await s.findPaymentByReference('paypal', ppOrder)
      if (!pay) return 'unknown_payment'
      await s.markAttempt(pay.order_id, 'paypal', ppOrder, 'failed', evt)
      return 'failed'
    }
    case 'PAYMENT.CAPTURE.REFUNDED': {
      // resource is the refund. Only a provider-confirmed refund may complete one of our refund records.
      if (!r.id) return 'ignored'
      const rf = await s.findRefund(r.id, r.custom_id ?? null)
      if (!rf) return 'ignored'
      if (rf.status !== 'completed') {
        await s.recordRefundResult(rf.id, true, r.id, null)
        await hooks.onRefunded?.(rf.order_id, rf.amount)
      }
      return 'refunded'
    }
    default:
      return 'ignored'
  }
}
