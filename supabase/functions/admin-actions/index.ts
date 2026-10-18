// Edge Function: admin-actions. Every action re-checks is_admin() in the database with the caller's own JWT.
// Order/request/refund mutations call the SECURITY DEFINER SQL functions as the user (so auth.uid() is the admin),
// then send notifications. Provider refunds use the service role because record_refund_result is service-only.
import { createClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { corsFor, errorResponse, json } from '../_shared/http.ts'
import { HttpError, type Env, type PaymentRow } from '../_shared/types.ts'
import { confirmManualRefund, executeProviderRefund, type AdminStore, type RefundRow } from '../_shared/admin.ts'
import { dbError, sendOrderEmail } from '../_shared/store.ts'
import { esewa } from '../_shared/providers/esewa.ts'
import { khalti } from '../_shared/providers/khalti.ts'
import { paypal } from '../_shared/providers/paypal.ts'

const env: Env = { get: (n) => Deno.env.get(n) }
const uuid = z.string().uuid()
const statuses = ['pending_payment', 'order_placed', 'processing', 'shipped', 'out_for_delivery', 'delivered', 'cancellation_requested', 'canceled', 'refund_pending', 'partially_refunded', 'refunded', 'exchange_requested', 'exchange_in_progress', 'exchange_completed'] as const
const httpUrl = z.string().url().max(500).refine((u) => /^https?:\/\//i.test(u), 'must be http(s)')
const S = {
  update_order: z.object({ order_id: uuid, status: z.enum(statuses).nullish(), note: z.string().max(1000).nullish(), carrier: z.string().max(80).nullish(), tracking_number: z.string().max(80).nullish(), tracking_url: httpUrl.nullish() }),
  decide_request: z.object({ request_id: uuid, approve: z.boolean(), note: z.string().min(1).max(1000), refund_amount: z.number().positive().max(1_000_000).nullish() }),
  create_refund: z.object({ order_id: uuid, amount: z.number().positive().max(1_000_000), reason: z.string().min(1).max(500), payment_id: uuid.nullish() }),
  execute_refund: z.object({ refund_id: uuid }),
  confirm_refund: z.object({ refund_id: uuid, reference: z.string().min(4).max(120) }),
  mark_cod_collected: z.object({ order_id: uuid, note: z.string().max(300).nullish() }),
  cancel_cod_order: z.object({ order_id: uuid, note: z.string().min(1).max(500) }),
}
const parse = <T extends z.ZodTypeAny>(s: T, v: unknown): z.infer<T> => {
  const r = s.safeParse(v)
  if (!r.success) throw new HttpError(400, 'INVALID_REQUEST', r.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; '))
  return r.data
}

Deno.serve(async (req) => {
  const siteUrl = env.get('SITE_URL') ?? 'http://localhost:5173'
  const cors = corsFor(req, siteUrl, env.get('ALLOWED_ORIGINS'))
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  try {
    if (req.method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED')
    const url = env.get('SUPABASE_URL') as string
    const userClient = createClient(url, env.get('SUPABASE_ANON_KEY') as string, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } }, auth: { persistSession: false } })
    const { data: { user } } = await userClient.auth.getUser()
    if (!user) throw new HttpError(401, 'AUTH_REQUIRED')
    const adm = await userClient.rpc('is_admin')
    if (adm.error || adm.data !== true) throw new HttpError(403, 'FORBIDDEN', 'You do not have permission to do that.')

    const service = createClient(url, env.get('SUPABASE_SERVICE_ROLE_KEY') as string, { auth: { persistSession: false } })
    const store: AdminStore = {
      async getRefund(id) { const r = await service.from('refunds').select('id,order_id,payment_id,amount,currency,status,method,provider_refund_id,reason').eq('id', id).maybeSingle(); return r.data as RefundRow | null },
      async getPayment(id) { const r = await service.from('payments').select('id,order_id,provider,provider_reference,provider_transaction_id,status,amount,currency').eq('id', id).maybeSingle(); return r.data as PaymentRow | null },
      async setRefundProcessing(id, pid) { const r = await service.from('refunds').update({ status: 'processing', provider_refund_id: pid }).eq('id', id); if (r.error) throw dbError(r.error) },
      async recordRefundResult(id, ok, pid, failure, actor) {
        const r = await service.rpc('record_refund_result', { p_refund: id, p_success: ok, p_provider_refund_id: pid, p_failure: failure, p_actor: actor })
        if (r.error) throw dbError(r.error)
      },
    }
    const body = await req.json().catch(() => ({})) as Record<string, unknown>
    const refundEmail = async (refundId: string) => {
      const rf = await store.getRefund(refundId)
      if (rf) await sendOrderEmail(service, env, fetch, siteUrl, rf.order_id, 'refund_completed', { refundAmount: Number(rf.amount) })
    }

    switch (body.action) {
      case 'payment_status': {
        const cfg = (a: { configured(e: Env): boolean }, modeVar: string) => ({ configured: a.configured(env), mode: env.get(modeVar) === 'live' ? 'live' : 'sandbox' })
        return json({
          paypal: { ...cfg(paypal, 'PAYPAL_ENV'), webhook: Boolean(env.get('PAYPAL_WEBHOOK_ID')) },
          esewa: cfg(esewa, 'ESEWA_ENV'), khalti: cfg(khalti, 'KHALTI_ENV'),
          email: { configured: Boolean(env.get('RESEND_API_KEY') && env.get('EMAIL_FROM')) },
        }, 200, cors)
      }
      case 'update_order': {
        const b = parse(S.update_order, body)
        const r = await userClient.rpc('admin_update_order', { p_order: b.order_id, p_status: b.status ?? null, p_note: b.note ?? null, p_carrier: b.carrier ?? null, p_tracking_number: b.tracking_number ?? null, p_tracking_url: b.tracking_url ?? null })
        if (r.error) throw dbError(r.error)
        if (b.status === 'shipped') await sendOrderEmail(service, env, fetch, siteUrl, b.order_id, 'order_shipped')
        if (b.status === 'delivered') await sendOrderEmail(service, env, fetch, siteUrl, b.order_id, 'order_delivered')
        return json(r.data, 200, cors)
      }
      case 'decide_request': {
        const b = parse(S.decide_request, body)
        const r = await userClient.rpc('admin_decide_request', { p_request: b.request_id, p_approve: b.approve, p_note: b.note, p_refund_amount: b.refund_amount ?? null })
        if (r.error) throw dbError(r.error)
        const rq = await service.from('order_requests').select('order_id,type,refund_amount').eq('id', b.request_id).maybeSingle()
        if (rq.data) await sendOrderEmail(service, env, fetch, siteUrl, rq.data.order_id, 'request_decided', { approved: b.approve, note: b.note, requestType: rq.data.type, refundAmount: Number(rq.data.refund_amount) })
        return json(r.data, 200, cors)
      }
      case 'create_refund': {
        const b = parse(S.create_refund, body)
        const r = await userClient.rpc('admin_create_refund', { p_order: b.order_id, p_amount: b.amount, p_reason: b.reason, p_payment: b.payment_id ?? null })
        if (r.error) throw dbError(r.error)
        return json({ refund_id: r.data }, 200, cors)
      }
      case 'execute_refund': {
        const b = parse(S.execute_refund, body)
        const outcome = await executeProviderRefund(store, env, fetch, b.refund_id, user.id)
        if (outcome === 'completed') await refundEmail(b.refund_id)
        return json({ outcome }, 200, cors)
      }
      case 'mark_cod_collected': {
        const b = parse(S.mark_cod_collected, body)
        const r = await userClient.rpc('admin_mark_cod_collected', { p_order: b.order_id, p_note: b.note ?? null })
        if (r.error) throw dbError(r.error)
        return json(r.data, 200, cors)
      }
      case 'cancel_cod_order': {
        const b = parse(S.cancel_cod_order, body)
        const r = await userClient.rpc('admin_cancel_cod_order', { p_order: b.order_id, p_note: b.note })
        if (r.error) throw dbError(r.error)
        return json(r.data, 200, cors)
      }
      case 'confirm_refund': {
        const b = parse(S.confirm_refund, body)
        await confirmManualRefund(store, b.refund_id, b.reference, user.id)
        await refundEmail(b.refund_id)
        return json({ outcome: 'completed' }, 200, cors)
      }
      default: throw new HttpError(400, 'UNKNOWN_ACTION')
    }
  } catch (e) { return errorResponse(e, cors) }
})
