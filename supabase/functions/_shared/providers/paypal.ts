import type { Adapter, Env, Initiated, InitiateInput, Outcome, VerifyInput } from '../types.ts'
import { fixed2, round2 } from '../money.ts'

export const paypalBase = (env: Env) => (env.get('PAYPAL_ENV') ?? 'sandbox') !== 'live' ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com'

export async function paypalToken(env: Env, f: typeof fetch): Promise<string> {
  const id = env.get('PAYPAL_CLIENT_ID'); const secret = env.get('PAYPAL_CLIENT_SECRET')
  const res = await f(`${paypalBase(env)}/v1/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${btoa(`${id}:${secret}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  })
  const j = (await res.json().catch(() => ({}))) as { access_token?: string }
  if (!res.ok || !j.access_token) throw new Error(`PAYPAL_AUTH_FAILED:${res.status}`)
  return j.access_token
}

interface PpCapture { id: string; status: string; amount?: { value: string; currency_code: string } }
interface PpOrder {
  id: string; status: string
  links?: { rel: string; href: string }[]
  purchase_units?: { payments?: { captures?: PpCapture[] } }[]
}
const firstCapture = (o: PpOrder): PpCapture | undefined => o.purchase_units?.[0]?.payments?.captures?.[0]

function outcomeFromCapture(orderId: string, c: PpCapture | undefined, raw: unknown): Outcome {
  if (!c) return { kind: 'pending', reference: orderId }
  if (c.status === 'COMPLETED' && c.amount) {
    return { kind: 'paid', reference: orderId, txn: c.id, amount: round2(Number(c.amount.value)), currency: c.amount.currency_code, raw }
  }
  if (c.status === 'PENDING') return { kind: 'pending', reference: orderId }
  return { kind: 'failed', reference: orderId, raw }
}

export const paypal: Adapter = {
  provider: 'paypal',
  usesNpr: false,
  configured: (env) => Boolean(env.get('PAYPAL_CLIENT_ID') && env.get('PAYPAL_CLIENT_SECRET')),

  async initiate(env, f, i: InitiateInput): Promise<Initiated> {
    const token = await paypalToken(env, f)
    const base = `${i.siteUrl}/payment/return/paypal/${i.order.id}`
    const res = await f(`${paypalBase(env)}/v2/checkout/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'PayPal-Request-Id': `${i.order.id}-${i.attempt}` },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{
          reference_id: i.order.order_number, custom_id: i.order.id, invoice_id: `${i.order.order_number}-${i.attempt}`,
          description: `Nepali HartBazaar order ${i.order.order_number}`,
          amount: { currency_code: 'USD', value: fixed2(i.order.total) },
        }],
        payment_source: { paypal: { experience_context: {
          brand_name: 'Nepali HartBazaar', user_action: 'PAY_NOW', shipping_preference: 'NO_SHIPPING',
          return_url: base, cancel_url: `${base}/cancelled`,
        } } },
      }),
    })
    const j = (await res.json().catch(() => ({}))) as PpOrder
    const url = j.links?.find((l) => l.rel === 'payer-action' || l.rel === 'approve')?.href
    if (!res.ok || !j.id || !url) throw new Error(`PAYPAL_CREATE_FAILED:${res.status}`)
    return { reference: j.id, amount: round2(i.order.total), currency: 'USD', fxRate: null, next: { type: 'redirect', url } }
  },

  async verify(env, f, v: VerifyInput): Promise<Outcome> {
    // PayPal appends ?token=<paypal order id>&PayerID=... to return_url and ?token= to cancel_url
    const ppOrderId = v.params.token ?? v.pending[0]?.provider_reference
    if (!ppOrderId) return v.cancelled ? { kind: 'canceled' } : { kind: 'pending' }
    if (v.cancelled) return { kind: 'canceled', reference: ppOrderId }
    const token = await paypalToken(env, f)
    const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    const get = await f(`${paypalBase(env)}/v2/checkout/orders/${encodeURIComponent(ppOrderId)}`, { headers: auth })
    if (!get.ok) return { kind: 'pending', reference: ppOrderId }
    let o = (await get.json()) as PpOrder
    if (o.status === 'APPROVED') {
      // buyer approved: capture. The request id makes a double-click / retry capture exactly once.
      const cap = await f(`${paypalBase(env)}/v2/checkout/orders/${encodeURIComponent(ppOrderId)}/capture`, {
        method: 'POST', headers: { ...auth, 'PayPal-Request-Id': `capture-${ppOrderId}` }, body: '{}',
      })
      if (!cap.ok) {
        const re = await f(`${paypalBase(env)}/v2/checkout/orders/${encodeURIComponent(ppOrderId)}`, { headers: auth })
        if (!re.ok) return { kind: 'failed', reference: ppOrderId }
        o = (await re.json()) as PpOrder
      } else o = (await cap.json()) as PpOrder
    }
    if (o.status === 'COMPLETED') return outcomeFromCapture(ppOrderId, firstCapture(o), o)
    if (o.status === 'VOIDED') return { kind: 'canceled', reference: ppOrderId, raw: o }
    return { kind: 'pending', reference: ppOrderId } // CREATED / PAYER_ACTION_REQUIRED: buyer has not finished
  },
}

/** Refund a captured payment through PayPal. The request id makes the call safe to retry. */
export async function paypalRefund(env: Env, f: typeof fetch, p: {
  captureId: string; refundId: string; amount: number; currency: string; note?: string
}): Promise<{ status: 'COMPLETED' | 'PENDING' | 'FAILED'; id: string | null; raw: unknown }> {
  const token = await paypalToken(env, f)
  const res = await f(`${paypalBase(env)}/v2/payments/captures/${encodeURIComponent(p.captureId)}/refund`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'PayPal-Request-Id': `refund-${p.refundId}` },
    body: JSON.stringify({ amount: { value: fixed2(p.amount), currency_code: p.currency }, custom_id: p.refundId, note_to_payer: (p.note ?? 'Refund').slice(0, 255) }),
  })
  const j = (await res.json().catch(() => ({}))) as { id?: string; status?: string }
  if (!res.ok) return { status: 'FAILED', id: null, raw: j }
  return { status: j.status === 'COMPLETED' ? 'COMPLETED' : j.status === 'PENDING' ? 'PENDING' : 'FAILED', id: j.id ?? null, raw: j }
}

/** Verifies a webhook with PayPal's verify-webhook-signature API. */
export async function paypalVerifyWebhook(env: Env, f: typeof fetch, headers: Headers, rawBody: string): Promise<boolean> {
  const webhookId = env.get('PAYPAL_WEBHOOK_ID')
  if (!webhookId) return false
  const token = await paypalToken(env, f)
  const res = await f(`${paypalBase(env)}/v1/notifications/verify-webhook-signature`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      auth_algo: headers.get('paypal-auth-algo'), cert_url: headers.get('paypal-cert-url'),
      transmission_id: headers.get('paypal-transmission-id'), transmission_sig: headers.get('paypal-transmission-sig'),
      transmission_time: headers.get('paypal-transmission-time'), webhook_id: webhookId, webhook_event: JSON.parse(rawBody),
    }),
  })
  const j = (await res.json().catch(() => ({}))) as { verification_status?: string }
  return res.ok && j.verification_status === 'SUCCESS'
}
