import type { Adapter, Env, Initiated, InitiateInput, Outcome, VerifyInput } from '../types.ts'
import { fixed2, toNpr } from '../money.ts'
import { fromBase64, hmacSha256Base64, safeEqual } from '../crypto.ts'

const sandbox = (env: Env) => (env.get('ESEWA_ENV') ?? 'sandbox') !== 'live'
export const esewaFormUrl = (env: Env) => sandbox(env) ? 'https://rc-epay.esewa.com.np/api/epay/main/v2/form' : 'https://epay.esewa.com.np/api/epay/main/v2/form'
export const esewaStatusUrl = (env: Env) => sandbox(env) ? 'https://rc.esewa.com.np/api/epay/transaction/status/' : 'https://epay.esewa.com.np/api/epay/transaction/status/'

/** eSewa signs "name=value,name=value" for the listed fields with HMAC-SHA256, base64 encoded. */
export async function signEsewa(secret: string, fields: Record<string, string>, signed: string): Promise<string> {
  const msg = signed.split(',').map((k) => `${k}=${fields[k]}`).join(',')
  return hmacSha256Base64(secret, msg)
}

export interface EsewaData {
  transaction_code?: string; status?: string; total_amount?: string | number; transaction_uuid?: string
  product_code?: string; signed_field_names?: string; signature?: string
}
export function decodeEsewaData(b64: string): EsewaData | null {
  try { return JSON.parse(fromBase64(b64)) as EsewaData } catch { return null }
}
export async function verifyEsewaCallback(secret: string, d: EsewaData): Promise<boolean> {
  if (!d.signed_field_names || !d.signature) return false
  const fields: Record<string, string> = {}
  for (const k of d.signed_field_names.split(',')) fields[k] = String((d as Record<string, unknown>)[k] ?? '')
  return safeEqual(await signEsewa(secret, fields, d.signed_field_names), d.signature)
}

export const esewa: Adapter = {
  provider: 'esewa',
  usesNpr: true,
  configured: (env) => Boolean(env.get('ESEWA_SECRET_KEY') && env.get('ESEWA_MERCHANT_CODE')),

  async initiate(env, _f, i: InitiateInput): Promise<Initiated> {
    const secret = env.get('ESEWA_SECRET_KEY') as string
    const code = env.get('ESEWA_MERCHANT_CODE') as string
    const npr = toNpr(i.order.total, i.fxRate)
    const total = fixed2(npr)
    // transaction_uuid: letters, digits and hyphens only; unique per attempt
    const uuid = `${i.order.order_number}-${i.attempt}`
    const base = `${i.siteUrl}/payment/return/esewa/${i.order.id}`
    const fields: Record<string, string> = {
      amount: total, tax_amount: '0.00', total_amount: total, transaction_uuid: uuid, product_code: code,
      product_service_charge: '0.00', product_delivery_charge: '0.00',
      // eSewa appends "?data=..." to success_url, so these must not already contain a query string
      success_url: base, failure_url: `${base}/cancelled`,
      signed_field_names: 'total_amount,transaction_uuid,product_code',
    }
    fields.signature = await signEsewa(secret, fields, fields.signed_field_names)
    return { reference: uuid, amount: npr, currency: 'NPR', fxRate: i.fxRate, next: { type: 'form', url: esewaFormUrl(env), fields } }
  },

  async verify(env, f, v: VerifyInput): Promise<Outcome> {
    const secret = env.get('ESEWA_SECRET_KEY') as string
    const code = env.get('ESEWA_MERCHANT_CODE') as string
    let payment = v.pending[0]
    const data = v.params.data ? decodeEsewaData(v.params.data) : null
    if (data) {
      // the redirect payload is only a hint, but a forged one is rejected before we spend an API call
      if (!(await verifyEsewaCallback(secret, data))) return { kind: 'failed', raw: { reason: 'bad_signature' } }
      payment = v.pending.find((p) => p.provider_reference === data.transaction_uuid) ?? payment
    } else if (v.cancelled) {
      return { kind: 'canceled' }
    }
    if (!payment) return { kind: 'pending' }
    // authoritative check against eSewa's status API
    const url = `${esewaStatusUrl(env)}?product_code=${encodeURIComponent(code)}&total_amount=${encodeURIComponent(fixed2(payment.amount))}&transaction_uuid=${encodeURIComponent(payment.provider_reference)}`
    const res = await f(url)
    if (!res.ok) return { kind: 'pending', reference: payment.provider_reference }
    const s = (await res.json()) as { status?: string; ref_id?: string; total_amount?: string | number; transaction_uuid?: string }
    switch (s.status) {
      case 'COMPLETE':
        return { kind: 'paid', reference: payment.provider_reference, txn: s.ref_id ?? data?.transaction_code ?? payment.provider_reference, amount: Number(s.total_amount), currency: 'NPR', raw: s }
      case 'PENDING': case 'AMBIGUOUS':
        return { kind: 'pending', reference: payment.provider_reference }
      case 'CANCELED':
        return { kind: 'canceled', reference: payment.provider_reference, raw: s }
      default: // NOT_FOUND (user abandoned), FULL_REFUND etc.
        return { kind: v.cancelled ? 'canceled' : 'failed', reference: payment.provider_reference, raw: s }
    }
  },
}
