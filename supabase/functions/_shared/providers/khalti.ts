import type { Adapter, Env, Initiated, InitiateInput, Outcome, VerifyInput } from '../types.ts'
import { round2, toNpr, toPaisa } from '../money.ts'

const base = (env: Env) => (env.get('KHALTI_ENV') ?? 'sandbox') !== 'live' ? 'https://dev.khalti.com' : 'https://khalti.com'
export const KHALTI_MIN_PAISA = 1000 // Rs 10

export const khalti: Adapter = {
  provider: 'khalti',
  usesNpr: true,
  configured: (env) => Boolean(env.get('KHALTI_SECRET_KEY')),

  async initiate(env, f, i: InitiateInput): Promise<Initiated> {
    const npr = toNpr(i.order.total, i.fxRate)
    const paisa = toPaisa(npr)
    if (paisa < KHALTI_MIN_PAISA) throw new Error('KHALTI_MIN_AMOUNT')
    const res = await f(`${base(env)}/api/v2/epayment/initiate/`, {
      method: 'POST',
      headers: { Authorization: `Key ${env.get('KHALTI_SECRET_KEY')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        return_url: `${i.siteUrl}/payment/return/khalti/${i.order.id}`,
        website_url: i.siteUrl,
        amount: paisa,
        purchase_order_id: `${i.order.order_number}-${i.attempt}`,
        purchase_order_name: `Order ${i.order.order_number}`,
      }),
    })
    const j = (await res.json().catch(() => ({}))) as { pidx?: string; payment_url?: string; detail?: string }
    if (!res.ok || !j.pidx || !j.payment_url) throw new Error(`KHALTI_INITIATE_FAILED:${res.status}`)
    return { reference: j.pidx, amount: round2(paisa / 100), currency: 'NPR', fxRate: i.fxRate, next: { type: 'redirect', url: j.payment_url } }
  },

  async verify(env, f, v: VerifyInput): Promise<Outcome> {
    const pidx = v.params.pidx ?? v.pending[0]?.provider_reference
    if (!pidx) return v.cancelled ? { kind: 'canceled' } : { kind: 'pending' }
    // authoritative lookup; the redirect query string is ignored
    const res = await f(`${base(env)}/api/v2/epayment/lookup/`, {
      method: 'POST',
      headers: { Authorization: `Key ${env.get('KHALTI_SECRET_KEY')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ pidx }),
    })
    if (!res.ok) return { kind: 'pending', reference: pidx }
    const j = (await res.json()) as { status?: string; total_amount?: number; transaction_id?: string | null }
    switch (j.status) {
      case 'Completed':
        return { kind: 'paid', reference: pidx, txn: j.transaction_id ?? pidx, amount: round2(Number(j.total_amount) / 100), currency: 'NPR', raw: j }
      case 'Pending': case 'Initiated':
        return { kind: 'pending', reference: pidx }
      case 'User canceled':
        return { kind: 'canceled', reference: pidx, raw: j }
      default: // Expired, Refunded, Partially Refunded...
        return { kind: 'failed', reference: pidx, raw: j }
    }
  },
}
