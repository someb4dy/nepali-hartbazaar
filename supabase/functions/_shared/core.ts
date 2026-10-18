import type { Adapter, CodSettings, Env, NextAction, OrderRow, OrderSummary, PaymentPlan, PaymentRow, PlaceProvider, Provider } from './types.ts'
import { HttpError } from './types.ts'
import { placeSchema, retrySchema, verifySchema } from './validate.ts'
import { randomId } from './crypto.ts'

export interface Store {
  getSettings(): Promise<{ usdToNpr: number; methods: Partial<Record<Provider, boolean>>; cod: CodSettings }>
  createOrder(userId: string, v: { items: { variant_id: string; quantity: number }[]; address: unknown; email: string; phone: string; key: string; coupon?: string }): Promise<OrderSummary>
  getOrder(id: string): Promise<OrderRow | null>
  /** decides COD vs online (and any deposit) for a pending order; COD orders are placed here */
  setPlan(orderId: string, provider: PlaceProvider): Promise<PaymentPlan>
  setPayable(orderId: string, currency: string | null, amount: number | null, fx: number | null): Promise<void>
  insertPayment(p: { order_id: string; provider: Provider; provider_reference: string; amount: number; currency: string }): Promise<void>
  /** every attempt for the order+provider, newest first */
  paymentsFor(orderId: string, provider: Provider): Promise<PaymentRow[]>
  markPaid(a: { orderId: string; provider: Provider; reference: string; txn: string; amount: number; currency: string; raw: unknown }):
    Promise<{ already_paid?: boolean; duplicate?: boolean; refund_queued?: boolean; status: string }>
  markAttempt(orderId: string, provider: Provider, reference: string, status: 'failed' | 'canceled', raw?: unknown): Promise<void>
}

export interface Deps {
  store: Store
  adapters: Record<Provider, Adapter>
  env: Env
  siteUrl: string
  fetch: typeof fetch
  notify: (order: OrderRow, template: 'order_paid') => Promise<void>
  log?: (msg: string, extra?: unknown) => void
}
export interface AuthUser { id: string }

export interface PaymentConfig {
  paypal: boolean; esewa: boolean; khalti: boolean; usd_to_npr: number
  cod: boolean; cod_limit_usd: number; cod_limit_npr: number; deposit_pct: number
}
export interface PlacedOrder {
  order: { id: string; order_number: string; total: number; currency: string }
  payable: { currency: string; amount: number; fx_rate: number | null }
  next: NextAction
}
export interface VerifyResult { status: 'paid' | 'pending' | 'failed' | 'canceled' | 'refund_pending'; order_id: string; order_number: string }

const bad = (e: { issues: { path: (string | number)[]; message: string }[] }) =>
  new HttpError(400, 'INVALID_REQUEST', e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).slice(0, 3).join('; '))

/** A provider is offered only when its credentials are complete, the admin has not disabled it, and (for NPR) an FX rate exists. */
export async function handleConfig(d: Deps): Promise<PaymentConfig> {
  const s = await d.store.getSettings()
  const on = (p: Provider) => d.adapters[p].configured(d.env) && s.methods[p] !== false && (!d.adapters[p].usesNpr || s.usdToNpr > 0)
  return {
    paypal: on('paypal'), esewa: on('esewa'), khalti: on('khalti'), usd_to_npr: s.usdToNpr,
    cod: s.cod.enabled !== false, cod_limit_usd: s.cod.max_total_usd, cod_limit_npr: s.cod.max_total_npr, deposit_pct: s.cod.deposit_pct,
  }
}

/** due = the amount to charge online now (the full total, or only the deposit for over-limit orders). */
async function startPayment(d: Deps, order: OrderRow, provider: Provider, fx: number, due: number = order.total): Promise<PlacedOrder> {
  if (order.payment_expires_at && new Date(order.payment_expires_at).getTime() <= Date.now()) throw new HttpError(410, 'ORDER_EXPIRED', 'This order has expired. Please place a new one.')
  const adapter = d.adapters[provider]
  let initiated
  try {
    initiated = await adapter.initiate(d.env, d.fetch, { order: { ...order, total: due }, siteUrl: d.siteUrl, attempt: randomId(3), fxRate: fx })
  } catch (e) {
    d.log?.('provider initiate failed', { provider, message: e instanceof Error ? e.message : String(e) })
    if (e instanceof Error && e.message === 'KHALTI_MIN_AMOUNT') throw new HttpError(422, 'KHALTI_MIN_AMOUNT', 'Khalti requires a minimum of Rs 10.')
    throw new HttpError(502, 'PROVIDER_ERROR', 'The payment provider could not start the payment. Please try again or choose another method.')
  }
  // record the attempt BEFORE the customer leaves, so a later verification can always be matched to it
  await d.store.insertPayment({ order_id: order.id, provider, provider_reference: initiated.reference, amount: initiated.amount, currency: initiated.currency })
  if (adapter.usesNpr) await d.store.setPayable(order.id, initiated.currency, initiated.amount, initiated.fxRate)
  else await d.store.setPayable(order.id, null, null, null)
  return {
    order: { id: order.id, order_number: order.order_number, total: order.total, currency: order.currency },
    payable: { currency: initiated.currency, amount: initiated.amount, fx_rate: initiated.fxRate },
    next: initiated.next,
  }
}

async function requireAvailable(d: Deps, provider: PlaceProvider): Promise<number> {
  const cfg = await handleConfig(d)
  if (!cfg[provider]) throw new HttpError(409, 'PROVIDER_UNAVAILABLE', 'That payment method is not available right now.')
  return cfg.usd_to_npr
}

/** Cash on delivery: nothing is charged now. The order is already placed by the plan step. */
function codPlaced(d: Deps, order: OrderRow): PlacedOrder {
  return {
    order: { id: order.id, order_number: order.order_number, total: order.total, currency: order.currency },
    payable: { currency: 'USD', amount: 0, fx_rate: null },
    next: { type: 'redirect', url: `${d.siteUrl}/orders/${order.id}?placed=cod` },
  }
}

export async function handlePlace(d: Deps, user: AuthUser, raw: unknown): Promise<PlacedOrder> {
  const p = placeSchema.safeParse(raw)
  if (!p.success) throw bad(p.error)
  const fx = await requireAvailable(d, p.data.provider) // checked BEFORE stock is reserved
  const summary = await d.store.createOrder(user.id, { items: p.data.items, address: p.data.address, email: p.data.email, phone: p.data.phone, key: p.data.idempotency_key, coupon: p.data.coupon })
  const order = await d.store.getOrder(summary.id)
  if (!order || order.user_id !== user.id) throw new HttpError(404, 'ORDER_NOT_FOUND')
  if (order.status !== 'pending_payment') throw new HttpError(409, 'ORDER_NOT_PAYABLE', 'This order has already been paid or closed.')
  const plan = await d.store.setPlan(order.id, p.data.provider)
  if (!plan.ok) throw new HttpError(422, 'COD_NOT_AVAILABLE', 'Cash on delivery is only available for smaller orders. Please choose an online payment method.')
  if (p.data.provider === 'cod') return codPlaced(d, order)
  return startPayment(d, order, p.data.provider, fx, plan.online_due)
}

export async function handleRetry(d: Deps, user: AuthUser, raw: unknown): Promise<PlacedOrder> {
  const p = retrySchema.safeParse(raw)
  if (!p.success) throw bad(p.error)
  const order = await d.store.getOrder(p.data.order_id)
  if (!order || order.user_id !== user.id) throw new HttpError(404, 'ORDER_NOT_FOUND')
  if (order.status !== 'pending_payment') throw new HttpError(409, 'ORDER_NOT_PAYABLE', 'This order has already been paid or closed.')
  if (order.online_due <= 0) throw new HttpError(409, 'ORDER_NOT_PAYABLE', 'This order is paid on delivery and has no online payment due.')
  const fx = await requireAvailable(d, p.data.provider)
  return startPayment(d, order, p.data.provider, fx, order.online_due)
}

/**
 * The browser redirect is never trusted. We ask the provider (server to server) what happened and only then
 * call mark_order_paid, which re-checks amount and currency against the payment row recorded at initiation.
 */
export async function handleVerify(d: Deps, user: AuthUser, raw: unknown): Promise<VerifyResult> {
  const p = verifySchema.safeParse(raw)
  if (!p.success) throw bad(p.error)
  const { order_id, provider, params } = p.data
  const order = await d.store.getOrder(order_id)
  if (!order || order.user_id !== user.id) throw new HttpError(404, 'ORDER_NOT_FOUND')
  const result = (status: VerifyResult['status']): VerifyResult => ({ status, order_id: order.id, order_number: order.order_number })

  if (['paid', 'partially_refunded', 'refunded'].includes(order.payment_status)) return result('paid') // idempotent re-visit

  const attempts = (await d.store.paymentsFor(order.id, provider)).filter((a) => a.status !== 'paid')
  const cancelled = params.cancelled === '1'
  const outcome = await d.adapters[provider].verify(d.env, d.fetch, { order, params, pending: attempts, cancelled })

  switch (outcome.kind) {
    case 'paid': {
      const known = (await d.store.paymentsFor(order.id, provider)).some((a) => a.provider_reference === outcome.reference)
      if (!known) throw new HttpError(404, 'PAYMENT_NOT_FOUND')
      let r
      try {
        r = await d.store.markPaid({ orderId: order.id, provider, reference: outcome.reference, txn: outcome.txn, amount: outcome.amount, currency: outcome.currency, raw: outcome.raw })
      } catch (e) {
        if (e instanceof HttpError && e.code === 'AMOUNT_MISMATCH') d.log?.('AMOUNT MISMATCH', { order: order.id, provider })
        throw e
      }
      if (r.refund_queued) return result('refund_pending')
      if (!r.already_paid) { try { await d.notify(order, 'order_paid') } catch (e) { d.log?.('notify failed', e) } }
      return result('paid')
    }
    case 'pending':
      return result('pending')
    case 'failed':
    case 'canceled': {
      const status = outcome.kind === 'failed' ? 'failed' : 'canceled'
      const targets = outcome.reference ? [outcome.reference] : attempts.filter((a) => a.status === 'pending').map((a) => a.provider_reference)
      for (const ref of targets) await d.store.markAttempt(order.id, provider, ref, status, outcome.raw)
      return result(status)
    }
  }
}
