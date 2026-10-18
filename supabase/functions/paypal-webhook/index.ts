// Edge Function: paypal-webhook. Deploy with --no-verify-jwt (PayPal cannot send a Supabase JWT); authenticity is
// established by PayPal's own verify-webhook-signature API. Events are de-duplicated in webhook_events.
import { createClient } from '@supabase/supabase-js'
import { paypalVerifyWebhook } from '../_shared/providers/paypal.ts'
import { handlePaypalEvent, type PayPalEvent, type WebhookStore } from '../_shared/webhook.ts'
import { dbError, sendOrderEmail } from '../_shared/store.ts'
import { json } from '../_shared/http.ts'
import type { Env, PaymentRow } from '../_shared/types.ts'

const env: Env = { get: (n) => Deno.env.get(n) }

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405)
  const raw = await req.text()
  let ok = false
  try { ok = await paypalVerifyWebhook(env, fetch, req.headers, raw) } catch (e) { console.error('webhook verify error', e) }
  if (!ok) return json({ error: 'invalid signature' }, 401)

  const evt = JSON.parse(raw) as PayPalEvent
  const siteUrl = env.get('SITE_URL') ?? 'http://localhost:5173'
  const db = createClient(env.get('SUPABASE_URL') as string, env.get('SUPABASE_SERVICE_ROLE_KEY') as string, { auth: { persistSession: false } })

  // de-duplicate: the primary key (provider, event_id) rejects a replayed event
  const ins = await db.from('webhook_events').insert({ provider: 'paypal', event_id: evt.id, event_type: evt.event_type })
  if (ins.error) {
    if (ins.error.code === '23505') return json({ ok: true, duplicate: true })
    console.error('webhook_events insert failed', ins.error); return json({ error: 'internal' }, 500)
  }

  const store: WebhookStore = {
    async findPaymentByReference(provider, reference) {
      const r = await db.from('payments').select('id,order_id,provider,provider_reference,provider_transaction_id,status,amount,currency').eq('provider', provider).eq('provider_reference', reference).maybeSingle()
      return (r.data as PaymentRow | null) ?? null
    },
    async markPaid(a) {
      const r = await db.rpc('mark_order_paid', { p_order: a.orderId, p_provider: a.provider, p_reference: a.reference, p_txn: a.txn, p_amount: a.amount, p_currency: a.currency, p_raw: a.raw ?? null })
      if (r.error) throw dbError(r.error)
      return r.data
    },
    async markAttempt(orderId, provider, reference, status, rawBody) {
      const r = await db.rpc('mark_payment_attempt', { p_order: orderId, p_provider: provider, p_reference: reference, p_status: status, p_raw: rawBody ?? null })
      if (r.error) throw dbError(r.error)
    },
    async findRefund(providerRefundId, customId) {
      let r = await db.from('refunds').select('id,order_id,amount,status').eq('provider_refund_id', providerRefundId).maybeSingle()
      if (!r.data && customId && /^[0-9a-f-]{36}$/i.test(customId)) r = await db.from('refunds').select('id,order_id,amount,status').eq('id', customId).maybeSingle()
      return (r.data as { id: string; order_id: string; amount: number; status: string } | null) ?? null
    },
    async recordRefundResult(refundId, success, providerRefundId, failure) {
      const r = await db.rpc('record_refund_result', { p_refund: refundId, p_success: success, p_provider_refund_id: providerRefundId, p_failure: failure, p_actor: null })
      if (r.error) throw dbError(r.error)
    },
  }
  try {
    const result = await handlePaypalEvent(store, evt, {
      onPaid: (orderId) => sendOrderEmail(db, env, fetch, siteUrl, orderId, 'order_paid'),
      onRefunded: (orderId, amount) => sendOrderEmail(db, env, fetch, siteUrl, orderId, 'refund_completed', { refundAmount: amount }),
    })
    return json({ ok: true, result })
  } catch (e) {
    // let PayPal retry: forget the event so the retry is processed
    await db.from('webhook_events').delete().eq('provider', 'paypal').eq('event_id', evt.id)
    console.error('webhook processing failed', e)
    return json({ error: 'processing failed' }, 500)
  }
})
