import { describe, expect, it } from 'vitest'
import { handlePaypalEvent, type PayPalEvent, type WebhookStore } from '../webhook.ts'
import { confirmManualRefund, executeProviderRefund, type AdminStore, type RefundRow } from '../admin.ts'
import { HttpError, type PaymentRow } from '../types.ts'
import { FULL_ENV, scriptedFetch } from './fakes.ts'

const payment: PaymentRow = { id: 'p1', order_id: 'o1', provider: 'paypal', provider_reference: 'PP-1', provider_transaction_id: 'CAP-1', status: 'paid', amount: 414, currency: 'USD' }
function webhookStore(): WebhookStore & { paid: unknown[]; failed: unknown[]; refunds: unknown[]; refund: { id: string; order_id: string; amount: number; status: string } | null; already: boolean } {
  const s = {
    paid: [] as unknown[], failed: [] as unknown[], refunds: [] as unknown[], already: false,
    refund: { id: 'r1', order_id: 'o1', amount: 414, status: 'pending' } as { id: string; order_id: string; amount: number; status: string } | null,
    async findPaymentByReference(_p: string, ref: string) { return ref === 'PP-1' ? { ...payment, status: 'pending' } : null },
    async markPaid(a: unknown) { s.paid.push(a); return { already_paid: s.already, status: 'order_placed' } },
    async markAttempt(...a: unknown[]) { s.failed.push(a) },
    async findRefund() { return s.refund },
    async recordRefundResult(...a: unknown[]) { s.refunds.push(a); if (s.refund) s.refund.status = 'completed' },
  }
  return s as never
}
const completed = (order = 'PP-1'): PayPalEvent => ({ id: 'EV1', event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'CAP-1', amount: { value: '414.00', currency_code: 'USD' }, supplementary_data: { related_ids: { order_id: order } } } })

describe('PayPal webhook handling', () => {
  it('marks the matching payment paid once and triggers the email hook', async () => {
    const s = webhookStore(); const paid: string[] = []
    expect(await handlePaypalEvent(s, completed(), { onPaid: async (o) => void paid.push(o) })).toBe('paid')
    expect(s.paid[0]).toMatchObject({ orderId: 'o1', reference: 'PP-1', txn: 'CAP-1', amount: 414, currency: 'USD' })
    expect(paid).toEqual(['o1'])
  })
  it('does not re-notify when the redirect already confirmed the payment', async () => {
    const s = webhookStore(); s.already = true; const paid: string[] = []
    expect(await handlePaypalEvent(s, completed(), { onPaid: async (o) => void paid.push(o) })).toBe('already_paid')
    expect(paid).toHaveLength(0)
  })
  it('ignores events for payments we never created', async () => {
    const s = webhookStore()
    expect(await handlePaypalEvent(s, completed('UNKNOWN'))).toBe('unknown_payment'); expect(s.paid).toHaveLength(0)
  })
  it('records a declined capture as a failed attempt', async () => {
    const s = webhookStore()
    expect(await handlePaypalEvent(s, { ...completed(), event_type: 'PAYMENT.CAPTURE.DENIED' })).toBe('failed')
    expect(s.failed).toHaveLength(1)
  })
  it('completes a refund only on the provider\'s REFUNDED event, and only once', async () => {
    const s = webhookStore(); const mails: number[] = []
    const evt: PayPalEvent = { id: 'EV2', event_type: 'PAYMENT.CAPTURE.REFUNDED', resource: { id: 'REF-9', custom_id: 'r1' } }
    expect(await handlePaypalEvent(s, evt, { onRefunded: async (_o, a) => void mails.push(a) })).toBe('refunded')
    expect(await handlePaypalEvent(s, evt, { onRefunded: async (_o, a) => void mails.push(a) })).toBe('refunded')
    expect(s.refunds).toHaveLength(1); expect(mails).toEqual([414])
  })
  it('ignores other event types', async () => {
    expect(await handlePaypalEvent(webhookStore(), { id: 'x', event_type: 'CUSTOMER.DISPUTE.CREATED' })).toBe('ignored')
  })
})

function adminStore(rf: Partial<RefundRow> = {}, pay: Partial<PaymentRow> = {}) {
  const row: RefundRow = { id: 'r1', order_id: 'o1', payment_id: 'p1', amount: 70, currency: 'USD', status: 'pending', method: 'provider_api', provider_refund_id: null, reason: 'Cancellation approved', ...rf }
  const calls: string[] = []; const results: unknown[][] = []
  const s: AdminStore = {
    async getRefund() { return row }, async getPayment() { return { ...payment, ...pay } },
    async setRefundProcessing(_id, pid) { calls.push(`processing:${pid}`) },
    async recordRefundResult(...a) { results.push(a) },
  }
  return { s, calls, results }
}
const refundRoutes = (status: string) => scriptedFetch({
  'POST /v1/oauth2/token': { body: { access_token: 't' } },
  'POST /v2/payments/captures/CAP-1/refund': { body: { id: 'REF-9', status } },
})

describe('provider refunds', () => {
  it('completes only when PayPal itself reports COMPLETED', async () => {
    const { s, results } = adminStore(); const f = refundRoutes('COMPLETED')
    expect(await executeProviderRefund(s, FULL_ENV, f.f, 'r1', 'admin')).toBe('completed')
    expect(results[0]).toEqual(['r1', true, 'REF-9', null, 'admin'])
    const call = f.calls.find((c) => c.url.includes('/refund'))!
    expect(call.headers['PayPal-Request-Id']).toBe('refund-r1')
    expect(call.body).toMatchObject({ amount: { value: '70.00', currency_code: 'USD' }, custom_id: 'r1' })
  })
  it('keeps a PENDING refund as processing until the webhook confirms it', async () => {
    const { s, calls, results } = adminStore()
    expect(await executeProviderRefund(s, FULL_ENV, refundRoutes('PENDING').f, 'r1', 'admin')).toBe('processing')
    expect(calls).toEqual(['processing:REF-9']); expect(results).toHaveLength(0)
  })
  it('records a rejected refund as failed, never completed', async () => {
    const { s, results } = adminStore()
    expect(await executeProviderRefund(s, FULL_ENV, refundRoutes('FAILED').f, 'r1', 'admin')).toBe('failed')
    expect(results[0][1]).toBe(false)
  })
  it('does nothing for an already completed refund, and refuses manual or capture-less ones', async () => {
    const f = scriptedFetch({})
    expect(await executeProviderRefund(adminStore({ status: 'completed' }).s, FULL_ENV, f.f, 'r1', 'a')).toBe('already_completed')
    await expect(executeProviderRefund(adminStore({ method: 'manual' }).s, FULL_ENV, f.f, 'r1', 'a')).rejects.toMatchObject({ code: 'MANUAL_REFUND' })
    await expect(executeProviderRefund(adminStore({}, { provider_transaction_id: null }).s, FULL_ENV, f.f, 'r1', 'a')).rejects.toMatchObject({ code: 'NO_CAPTURE' })
    expect(f.calls).toHaveLength(0)
  })
  it('manual (eSewa/Khalti) refunds need a provider reference', async () => {
    const { s, results } = adminStore({ method: 'manual' })
    await expect(confirmManualRefund(s, 'r1', '  ', 'a')).rejects.toBeInstanceOf(HttpError)
    await confirmManualRefund(s, 'r1', 'ESEWA-REF-123', 'a')
    expect(results[0]).toEqual(['r1', true, 'ESEWA-REF-123', null, 'a'])
    await expect(confirmManualRefund(adminStore({ method: 'provider_api' }).s, 'r1', 'REF12345', 'a')).rejects.toMatchObject({ code: 'NOT_MANUAL' })
  })
})
