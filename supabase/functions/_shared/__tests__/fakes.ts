import type { Adapter, CodSettings, Env, OrderRow, OrderSummary, PaymentPlan, PaymentRow, PlaceProvider, Provider } from '../types.ts'
import type { Deps, Store } from '../core.ts'
import { esewa } from '../providers/esewa.ts'
import { khalti } from '../providers/khalti.ts'
import { paypal } from '../providers/paypal.ts'

export const mkEnv = (vars: Record<string, string> = {}): Env => ({ get: (n) => vars[n] })
export const FULL_ENV = mkEnv({
  PAYPAL_CLIENT_ID: 'cid', PAYPAL_CLIENT_SECRET: 'sec', PAYPAL_ENV: 'sandbox',
  ESEWA_MERCHANT_CODE: 'EPAYTEST', ESEWA_SECRET_KEY: '8gBm/:&EnhH.1/q', ESEWA_ENV: 'sandbox',
  KHALTI_SECRET_KEY: 'ksec', KHALTI_ENV: 'sandbox',
})
export const USER = { id: 'user-1' }
export const ADDRESS = { full_name: 'Anita K', phone: '+14155550123', line1: '1 Main St', city: 'SF', postal_code: '94105', country_code: 'us' }
export const VARIANT = '30000000-0000-4000-8000-000000000001'
export const PLACE_BODY = (provider: PlaceProvider) => ({
  action: 'place', items: [{ variant_id: VARIANT, quantity: 2 }], address: ADDRESS, email: 'a@b.co', phone: '+14155550123', idempotency_key: 'idem-key-0001', provider,
})

export interface FakeStore extends Store {
  orders: Map<string, OrderRow>; payments: PaymentRow[]; calls: string[]
  paid: { orderId: string; reference: string; amount: number; currency: string }[]
  attempts: { reference: string; status: string }[]
  payable: { currency: string | null; amount: number | null; fx: number | null } | null
  settings: { usdToNpr: number; methods: Partial<Record<Provider, boolean>>; cod: CodSettings }
  plans: { orderId: string; provider: string }[]
  planResult: PaymentPlan
  markPaidResult: { already_paid?: boolean; refund_queued?: boolean; status: string }
  markPaidError: Error | null
  createdWith: unknown
}
export function fakeStore(over: Partial<OrderRow> = {}): FakeStore {
  const order: OrderRow = { id: 'ord-1', order_number: 'NHB-2610-01001', user_id: USER.id, email: 'a@b.co', status: 'pending_payment', payment_status: 'pending', total: 414, currency: 'USD', payment_expires_at: new Date(Date.now() + 20 * 60_000).toISOString(), online_due: 414, cod_balance: 0, ...over }
  const s: FakeStore = {
    orders: new Map([[order.id, order]]), payments: [], calls: [], paid: [], attempts: [], payable: null,
    settings: { usdToNpr: 133, methods: {}, cod: { enabled: true, max_total_usd: 50, max_total_npr: 6000, deposit_pct: 10 } },
    plans: [], planResult: { ok: true, mode: 'prepaid', online_due: 414, cod_balance: 0 },
    async setPlan(orderId, provider) { s.plans.push({ orderId, provider }); return s.planResult },
    markPaidResult: { status: 'order_placed' }, markPaidError: null, createdWith: null,
    async getSettings() { return s.settings },
    async createOrder(_u, v) { s.calls.push('createOrder'); s.createdWith = v; return { id: order.id, order_number: order.order_number, status: order.status, payment_status: order.payment_status, total: order.total, currency: 'USD' } as OrderSummary },
    async getOrder(id) { return s.orders.get(id) ?? null },
    async setPayable(_o, currency, amount, fx) { s.payable = { currency, amount, fx } },
    async insertPayment(p) { s.calls.push('insertPayment'); s.payments.unshift({ id: `pay-${s.payments.length}`, status: 'pending', ...p }) },
    async paymentsFor(orderId, provider) { return s.payments.filter((p) => p.order_id === orderId && p.provider === provider) },
    async markPaid(a) { s.calls.push('markPaid'); if (s.markPaidError) throw s.markPaidError; s.paid.push(a); return s.markPaidResult },
    async markAttempt(_o, _p, reference, status) { s.attempts.push({ reference, status }) },
  }
  return s
}
export function fakeDeps(store: Store, fetchImpl: typeof fetch, over: Partial<Deps> = {}): Deps & { notified: string[] } {
  const notified: string[] = []
  const adapters: Record<Provider, Adapter> = { paypal, esewa, khalti }
  return { store, adapters, env: FULL_ENV, siteUrl: 'https://shop.test', fetch: fetchImpl, notify: async (o) => { notified.push(o.id) }, notified, ...over }
}
/** Scripted fetch: matches by "METHOD url-substring" and returns JSON. Records every call. */
export function scriptedFetch(routes: Record<string, { status?: number; body: unknown }>) {
  const calls: { method: string; url: string; body: unknown; headers: Record<string, string> }[] = []
  const f = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url); const method = (init?.method ?? 'GET').toUpperCase()
    calls.push({ method, url: u, body: init?.body ? safeJson(String(init.body)) : null, headers: (init?.headers ?? {}) as Record<string, string> })
    const key = Object.keys(routes).find((k) => { const [m, frag] = k.split(' '); return m === method && u.includes(frag) })
    if (!key) return new Response(JSON.stringify({ error: `unscripted ${method} ${u}` }), { status: 599 })
    const r = routes[key]
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'Content-Type': 'application/json' } })
  }) as typeof fetch
  return { f, calls }
}
function safeJson(s: string): unknown { try { return JSON.parse(s) } catch { return s } }
