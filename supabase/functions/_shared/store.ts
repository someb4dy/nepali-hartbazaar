import type { SupabaseClient } from '@supabase/supabase-js'
import type { CodSettings, OrderRow, OrderSummary, PaymentPlan, PaymentRow, PlaceProvider, Provider } from './types.ts'
import { HttpError } from './types.ts'
import type { Store } from './core.ts'
import { renderEmail, sendEmail, type EmailData, type EmailTemplate } from './email.ts'
import type { Env } from './types.ts'

const STATUS_BY_CODE: Record<string, number> = {
  AUTH_REQUIRED: 401, NOT_SHIPPABLE: 422, INVALID_ADDRESS: 422, INVALID_QUANTITY: 422, EMPTY_CART: 422,
  COUPON_NOT_FOUND: 422, COUPON_INVALID: 422, COUPON_NOT_STARTED: 422, COUPON_EXPIRED: 422, COUPON_USED_UP: 422, COUPON_MIN_SUBTOTAL: 422,
  ITEM_UNAVAILABLE: 409, INSUFFICIENT_STOCK: 409, AMOUNT_MISMATCH: 409, PAYMENT_NOT_FOUND: 404, ORDER_NOT_FOUND: 404,
  ORDER_NOT_PAYABLE: 409, FORBIDDEN: 403, INVALID_TRANSITION: 409, TRACKING_REQUIRED: 422, NOT_ELIGIBLE_STATUS: 409,
  REFUND_EXCEEDS_TOTAL: 409, NO_PAID_PAYMENT: 409, REQUEST_ALREADY_DECIDED: 409, REQUEST_NOT_FOUND: 404,
  DECISION_NOTE_REQUIRED: 422, INVALID_REFUND_AMOUNT: 422, REASON_REQUIRED: 422, PROVIDER_REFERENCE_REQUIRED: 422,
  REFUND_NOT_FOUND: 404, DUPLICATE_REFUND_MUST_BE_FULL: 409,
  COD_NOT_AVAILABLE: 422, NO_COD_BALANCE: 409, INVALID_REQUEST: 422,
}
/** Turns a Postgres exception raised by our SQL functions ("CODE" or "CODE:detail") into an HttpError. */
export function dbError(e: { message: string }): HttpError {
  const code = e.message.split(':')[0].trim()
  const status = STATUS_BY_CODE[code]
  return status ? new HttpError(status, code, e.message) : new HttpError(500, 'DB_ERROR', 'Unexpected database error')
}
function must<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw dbError(r.error)
  return r.data as T
}

export function supabaseStore(db: SupabaseClient): Store {
  return {
    async getSettings() {
      const rows = must(await db.from('store_settings').select('key,value').in('key', ['fx', 'payment_methods', 'cod'])) as { key: string; value: Record<string, unknown> }[]
      const get = (k: string) => rows.find((r) => r.key === k)?.value ?? {}
      const c = get('cod') as Partial<CodSettings>
      const cod: CodSettings = {
        enabled: c.enabled !== false,
        max_total_usd: Number(c.max_total_usd ?? 50), max_total_npr: Number(c.max_total_npr ?? 6000), deposit_pct: Number(c.deposit_pct ?? 10),
      }
      return { usdToNpr: Number((get('fx') as { usd_to_npr?: number }).usd_to_npr ?? 0), methods: get('payment_methods') as Partial<Record<Provider, boolean>>, cod }
    },
    async createOrder(userId, v) {
      const r = await db.rpc('create_order', { p_user: userId, p_items: v.items, p_address: v.address, p_email: v.email, p_phone: v.phone, p_idempotency_key: v.key, p_coupon: v.coupon ?? null })
      return must(r) as OrderSummary
    },
    async getOrder(id) {
      const r = await db.from('orders').select('id,order_number,user_id,email,status,payment_status,total,currency,payment_expires_at,online_due,cod_balance').eq('id', id).maybeSingle()
      return must(r) as OrderRow | null
    },
    async setPlan(orderId, provider: PlaceProvider) {
      const r = await db.rpc('set_order_payment_plan', { p_order: orderId, p_provider: provider })
      return must(r) as PaymentPlan
    },
    async setPayable(orderId, currency, amount, fx) {
      must(await db.from('orders').update({ payable_currency: currency, payable_amount: amount, fx_rate: fx }).eq('id', orderId).select('id'))
    },
    async insertPayment(p) {
      must(await db.from('payments').insert({ ...p, status: 'pending' }).select('id'))
    },
    async paymentsFor(orderId, provider) {
      const r = await db.from('payments').select('id,order_id,provider,provider_reference,provider_transaction_id,status,amount,currency')
        .eq('order_id', orderId).eq('provider', provider).order('created_at', { ascending: false })
      return (must(r) ?? []) as PaymentRow[]
    },
    async markPaid(a) {
      const r = await db.rpc('mark_order_paid', { p_order: a.orderId, p_provider: a.provider, p_reference: a.reference, p_txn: a.txn, p_amount: a.amount, p_currency: a.currency, p_raw: a.raw ?? null })
      return must(r) as { already_paid?: boolean; duplicate?: boolean; refund_queued?: boolean; status: string }
    },
    async markAttempt(orderId, provider, reference, status, raw) {
      must(await db.rpc('mark_payment_attempt', { p_order: orderId, p_provider: provider, p_reference: reference, p_status: status, p_raw: raw ?? null }))
    },
  }
}

/** Renders, sends and records an email for an order. Never throws: email trouble must not break payments. */
export async function sendOrderEmail(db: SupabaseClient, env: Env, f: typeof fetch, siteUrl: string, orderId: string, template: EmailTemplate, extra: Partial<EmailData> = {}): Promise<void> {
  try {
    const o = await db.from('orders').select('id,order_number,user_id,email,total,currency,carrier,tracking_number,tracking_url').eq('id', orderId).maybeSingle()
    const order = o.data as { id: string; order_number: string; user_id: string; email: string; total: number; currency: string; carrier: string | null; tracking_number: string | null; tracking_url: string | null } | null
    if (!order) return
    const it = await db.from('order_items').select('product_name,variant_label,quantity,unit_price').eq('order_id', orderId)
    const items = ((it.data ?? []) as { product_name: string; variant_label: string | null; quantity: number; unit_price: number }[])
      .map((i) => ({ name: i.product_name, variant: i.variant_label, qty: i.quantity, unit: Number(i.unit_price) }))
    const msg = renderEmail(template, {
      order_number: order.order_number, total: Number(order.total), currency: order.currency, siteUrl, orderId, items,
      carrier: order.carrier, tracking_number: order.tracking_number, tracking_url: order.tracking_url, ...extra,
    })
    const r = await sendEmail(env, f, order.email, msg)
    await db.from('notifications').insert({
      user_id: order.user_id, order_id: orderId, channel: 'email', template, recipient: order.email,
      status: r.status, error: r.status === 'failed' ? r.error : r.status === 'skipped' ? r.reason : null,
    })
  } catch (e) { console.error('sendOrderEmail failed', e) }
}
