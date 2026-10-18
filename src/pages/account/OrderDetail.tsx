import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { cancelUnpaidOrder, fetchOrderBundle, fetchPublicSettings, submitOrderRequest, uploadEvidence, validateEvidenceFile, type OrderBundle } from '@/lib/api'
import { followNext, getPaymentConfig, retryPayment } from '@/lib/payments'
import { exchangeEligibility, previewCancellation } from '@/lib/pricing'
import { requestSchema, fieldErrors } from '@/lib/schemas'
import { countryName, formatDate, formatDateTime, formatMoney, statusLabel } from '@/lib/format'
import { friendlyError } from '@/lib/supabase'
import { useAsync } from '@/lib/useAsync'
import { Alert, Badge, ErrorState, SelectField, Spinner, TextArea } from '@/components/ui'
import { statusTone } from './Orders'
import type { OrderStatus, PaymentProvider, RefundPolicy } from '@/lib/types'

const STAGES: OrderStatus[] = ['order_placed', 'processing', 'shipped', 'out_for_delivery', 'delivered']
const safeUrl = (u: string | null) => (u && /^https?:\/\//i.test(u) ? u : null)

function Progress({ status }: { status: OrderStatus }) {
  const idx = STAGES.indexOf(status)
  if (idx < 0) return null
  return (
    <ol className="grid grid-cols-5 gap-1 text-center text-[11px] sm:text-xs" aria-label="Delivery progress">
      {STAGES.map((s, i) => (
        <li key={s} aria-current={i === idx ? 'step' : undefined}>
          <div className={`mx-auto mb-2 h-1.5 w-full rounded-full ${i <= idx ? 'bg-burgundy-700' : 'bg-earth-100'}`} />
          <span className={i <= idx ? 'font-medium text-burgundy-800' : 'text-earth-500'}>{statusLabel(s)}</span>
        </li>
      ))}
    </ol>
  )
}

/** What is paid online, what is paid in cash on delivery, and what is still owed. */
function PaymentSummary({ o }: { o: OrderBundle['order'] }) {
  if (o.payment_provider !== 'cod' && o.cod_balance <= 0) return null
  const cash = o.cod_balance > 0
  return (
    <section className="card space-y-2 p-6" aria-labelledby="pm-h">
      <h2 id="pm-h" className="text-2xl">Payment</h2>
      {o.amount_paid > 0 && <p className="text-sm">Paid online: <strong>{formatMoney(o.amount_paid)}</strong></p>}
      {cash && !o.cod_collected_at && o.status !== 'canceled' && <p className="text-sm">Pay the courier in cash on delivery: <strong>{formatMoney(o.cod_balance)}</strong>. Please have the exact amount ready.</p>}
      {o.cod_collected_at && <p className="text-sm text-earth-700">Cash on delivery received on {formatDate(o.cod_collected_at)}. Thank you.</p>}
    </section>
  )
}

function PayNow({ b, onDone }: { b: OrderBundle; onDone: () => void }) {
  const cfg = useAsync(getPaymentConfig, [])
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const fx = cfg.data?.usd_to_npr ?? 0
  async function pay(p: PaymentProvider) {
    setBusy(p)
    try { followNext((await retryPayment(b.order.id, p)).next) } catch (e) { toast.show(friendlyError(e), 'error'); setBusy(null) }
  }
  async function cancel() {
    if (!window.confirm('Cancel this unpaid order and release the reserved items?')) return
    setBusy('cancel')
    try { await cancelUnpaidOrder(b.order.id); toast.show('Order canceled', 'success'); onDone() } catch (e) { toast.show(friendlyError(e), 'error') } finally { setBusy(null) }
  }
  const opts: { id: PaymentProvider; label: string; npr: boolean }[] = [{ id: 'paypal', label: 'PayPal (USD)', npr: false }, { id: 'esewa', label: 'eSewa (NPR)', npr: true }, { id: 'khalti', label: 'Khalti (NPR)', npr: true }]
  return (
    <section className="card space-y-3 p-6" aria-labelledby="pay-h">
      <h2 id="pay-h" className="text-2xl">Complete your payment</h2>
      <p className="text-sm text-earth-700">Your items are reserved until {formatDateTime(b.order.payment_expires_at)}. Nothing is confirmed until your provider confirms the payment to our server.</p>
      {b.order.online_due < b.order.total && <Alert kind="info">Deposit due now: <strong>{formatMoney(b.order.online_due)}</strong>. The remaining <strong>{formatMoney(b.order.cod_balance)}</strong> is paid in cash on delivery.</Alert>}
      {cfg.loading ? <Spinner label="Checking payment methods" /> : (
        <div className="flex flex-wrap gap-3">
          {opts.map((o) => {
            const ok = Boolean(cfg.data?.[o.id]) && (!o.npr || fx > 0)
            return <button key={o.id} className="btn-primary" disabled={!ok || busy !== null} onClick={() => pay(o.id)} title={ok ? undefined : 'Not available right now'}>{busy === o.id ? 'Redirecting…' : `Pay with ${o.label}`}</button>
          })}
        </div>
      )}
      {fx > 0 && <p className="text-xs text-earth-500">eSewa and Khalti charge in NPR: {formatMoney(b.order.online_due)} × {fx} = NPR {(b.order.online_due * fx).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.</p>}
      <button className="underline text-sm text-burgundy-600" disabled={busy !== null} onClick={cancel}>Cancel this order</button>
    </section>
  )
}

const REASONS: Record<string, string> = { changed_mind: 'I changed my mind', incorrect_item: 'I received the wrong item', damaged: 'Item arrived damaged', other: 'Other' }

function RequestForm({ b, policy, onDone }: { b: OrderBundle; policy: RefundPolicy; onDone: () => void }) {
  const { user } = useAuth(); const toast = useToast()
  const o = b.order
  const cancelOk = ['order_placed', 'processing', 'shipped', 'out_for_delivery'].includes(o.status) && (o.payment_status === 'paid' || o.payment_status === 'partially_paid')
  const exch = exchangeEligibility(o.status, o.delivered_at, new Date(), policy)
  const [type, setType] = useState<'cancellation' | 'exchange'>(cancelOk ? 'cancellation' : 'exchange')
  const [code, setCode] = useState<string>(cancelOk ? 'changed_mind' : 'incorrect_item')
  const [reason, setReason] = useState(''); const [used, setUsed] = useState(false); const [files, setFiles] = useState<File[]>([])
  const [errs, setErrs] = useState<Record<string, string>>({}); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  if (!cancelOk && !exch.ok) return <p className="text-sm text-earth-700">{exch.reason}</p>
  const preview = type === 'cancellation' ? previewCancellation(o.status, o.payment_status, o.amount_paid, used, policy) : null

  function pickFiles(list: FileList | null) {
    const arr = Array.from(list ?? []); setMsg(null)
    if (arr.length > 5) return setMsg('You can attach up to 5 files.')
    const bad = arr.map((f) => validateEvidenceFile(f) && `${f.name}: ${validateEvidenceFile(f)}`).find(Boolean)
    if (bad) return setMsg(bad)
    setFiles(arr)
  }
  async function submit(e: FormEvent) {
    e.preventDefault(); setMsg(null)
    const p = requestSchema.safeParse({ type, reason_code: code, reason, item_used: used })
    if (!p.success) return setErrs(fieldErrors(p.error))
    if (preview && !preview.ok) return setMsg(preview.reason)
    setErrs({}); setBusy(true)
    try {
      const evidence = files.length && user ? await uploadEvidence(user.id, files) : []
      await submitOrderRequest({ order: o.id, type: p.data.type, reasonCode: p.data.reason_code, reason: p.data.reason, itemUsed: p.data.item_used, evidence })
      toast.show('Request submitted. We will review it shortly.', 'success'); onDone()
    } catch (err) { setMsg(friendlyError(err)) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Request type" value={type} onChange={(e) => { const t = e.target.value as 'cancellation' | 'exchange'; setType(t); setCode(t === 'exchange' ? 'incorrect_item' : 'changed_mind') }}>
          {cancelOk && <option value="cancellation">Cancel order & refund</option>}
          {exch.ok && <option value="exchange">Exchange an item</option>}
        </SelectField>
        <SelectField label="Reason" value={code} onChange={(e) => setCode(e.target.value)} error={errs.reason_code}>
          {Object.entries(REASONS).filter(([k]) => type === 'cancellation' || k === 'incorrect_item' || k === 'damaged').map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </SelectField>
      </div>
      <TextArea label="Tell us what happened" value={reason} onChange={(e) => setReason(e.target.value)} error={errs.reason} />
      {type === 'cancellation' && ['shipped', 'out_for_delivery'].includes(o.status) && (
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={used} onChange={(e) => setUsed(e.target.checked)} /> The item has been used</label>
      )}
      <div>
        <label className="label" htmlFor="evidence">Photos or PDF (optional, up to 5 files, 5 MB each)</label>
        <input id="evidence" type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={(e) => pickFiles(e.target.files)} className="block w-full text-sm" />
      </div>
      {preview && (preview.ok
        ? <Alert kind="info">If approved: refund of <strong>{formatMoney(preview.refund)}</strong>{preview.fee > 0 && <> after a {policy.post_shipping_fee_pct}% fee of {formatMoney(preview.fee)}</>}. Refunds are marked complete only after your payment provider confirms them. This does not limit any consumer rights you have by law.</Alert>
        : <Alert>{preview.reason}</Alert>)}
      {type === 'exchange' && <Alert kind="info">Exchanges can be requested within {policy.exchange_window_days} days of delivery for incorrect or damaged items.</Alert>}
      {msg && <Alert>{msg}</Alert>}
      <button className="btn-primary" disabled={busy || (preview !== null && !preview.ok)}>{busy ? 'Submitting…' : 'Submit request'}</button>
    </form>
  )
}

export default function OrderDetail() {
  const { id = '' } = useParams()
  const bundle = useAsync(() => fetchOrderBundle(id), [id])
  const settings = useAsync(fetchPublicSettings, [])
  if (bundle.loading) return <Spinner label="Loading order" />
  if (bundle.error) return <div className="container-page py-16"><ErrorState message={bundle.error} onRetry={bundle.reload} /></div>
  const b = bundle.data
  if (!b) return <div className="container-page py-20 text-center"><h1 className="text-3xl">Order not found</h1><Link className="btn-primary mt-6" to="/orders">Back to orders</Link></div>
  const o = b.order; const a = o.shipping_address
  const trackUrl = safeUrl(o.tracking_url)
  const hasOpen = b.requests.some((r) => r.status === 'pending' || r.status === 'approved')
  const canRequest = !hasOpen && settings.data && ['order_placed', 'processing', 'shipped', 'out_for_delivery', 'delivered'].includes(o.status)
  return (
    <div className="container-page py-12">
      <Link to="/orders" className="text-sm underline">← All orders</Link>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
        <div><h1 className="text-4xl">Order {o.order_number}</h1><p className="text-sm text-earth-700">Placed {formatDateTime(o.created_at)}</p></div>
        <div className="flex gap-2"><Badge tone={statusTone(o.status)}>{statusLabel(o.status)}</Badge><Badge tone={o.payment_status === 'paid' ? 'good' : o.payment_status === 'pending' ? 'warn' : 'neutral'}>Payment: {o.payment_status.replace('_', ' ')}</Badge></div>
      </div>
      <div className="mt-8"><Progress status={o.status} /></div>
      <div className="mt-10 grid gap-10 lg:grid-cols-[1fr,22rem]">
        <div className="space-y-8">
          {o.status === 'pending_payment' && <PayNow b={b} onDone={bundle.reload} />}
          <PaymentSummary o={o} />
          <section aria-labelledby="items-h">
            <h2 id="items-h" className="text-2xl">Items</h2>
            <ul className="mt-3 divide-y divide-earth-100 border-y border-earth-100">
              {b.items.map((i) => (
                <li key={i.id} className="flex gap-4 py-4">
                  <div className="h-20 w-20 shrink-0 overflow-hidden rounded-sm bg-ivory-200">{i.image_url && <img src={i.image_url} alt="" className="h-full w-full object-cover" />}</div>
                  <div className="flex-1 text-sm"><p className="font-medium">{i.product_name}</p><p className="text-earth-700">{i.variant_label} · SKU {i.sku}</p><p className="text-earth-700">{i.quantity} × {formatMoney(i.unit_price)}</p></div>
                  <p className="text-sm font-medium">{formatMoney(i.line_total)}</p>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="tl-h">
            <h2 id="tl-h" className="text-2xl">Order timeline</h2>
            <ol className="mt-4 space-y-5 border-l border-gold-400 pl-6">
              {[...b.events].reverse().map((ev) => (
                <li key={ev.id} className="relative">
                  <span className="absolute -left-[1.85rem] top-1.5 h-2.5 w-2.5 rounded-full bg-burgundy-700" aria-hidden />
                  <p className="text-sm font-medium">{ev.title}</p>
                  {ev.note && <p className="text-sm text-earth-700">{ev.note}</p>}
                  <p className="text-xs text-earth-500">{formatDateTime(ev.created_at)}</p>
                </li>
              ))}
            </ol>
          </section>
          {(b.requests.length > 0 || b.refunds.length > 0) && (
            <section aria-labelledby="rq-h" className="space-y-3">
              <h2 id="rq-h" className="text-2xl">Requests & refunds</h2>
              {b.requests.map((r) => (
                <div key={r.id} className="card p-4 text-sm">
                  <p className="font-medium capitalize">{r.type} request <Badge tone={r.status === 'rejected' ? 'bad' : r.status === 'pending' ? 'warn' : 'good'}>{r.status}</Badge></p>
                  <p className="mt-1 text-earth-700">{r.reason}</p>
                  {r.type === 'cancellation' && <p className="mt-1 text-earth-700">Refund {formatMoney(r.refund_amount)}{r.fee_amount > 0 && ` (fee ${formatMoney(r.fee_amount)})`}</p>}
                  {r.admin_note && <p className="mt-1"><strong>Our decision:</strong> {r.admin_note}</p>}
                  <p className="mt-1 text-xs text-earth-500">{formatDate(r.created_at)}</p>
                </div>
              ))}
              {b.refunds.map((r) => (
                <div key={r.id} className="card p-4 text-sm">
                  <p className="font-medium">Refund {formatMoney(r.amount)} <Badge tone={r.status === 'completed' ? 'good' : r.status === 'failed' ? 'bad' : 'warn'}>{r.status}</Badge></p>
                  <p className="text-earth-700">{r.status === 'completed' ? `Confirmed by the payment provider on ${formatDate(r.completed_at)}.` : 'Not complete until your payment provider confirms it.'}</p>
                </div>
              ))}
            </section>
          )}
          {canRequest && (
            <section aria-labelledby="req-h" className="space-y-3">
              <h2 id="req-h" className="text-2xl">Cancel or exchange</h2>
              <RequestForm b={b} policy={settings.data!.refundPolicy} onDone={bundle.reload} />
            </section>
          )}
        </div>
        <aside className="space-y-6">
          <section className="card p-5 text-sm" aria-labelledby="sum-h">
            <h2 id="sum-h" className="mb-3 text-xl">Summary</h2>
            <dl className="space-y-1.5">
              <div className="flex justify-between"><dt>Subtotal</dt><dd>{formatMoney(o.subtotal)}</dd></div>
              {Number(o.discount_total ?? 0) > 0 && (
                <div className="flex justify-between text-burgundy-700"><dt>Discount{o.coupon_code ? ` (${o.coupon_code})` : ''}</dt><dd>−{formatMoney(Number(o.discount_total))}</dd></div>
              )}
              <div className="flex justify-between"><dt>Shipping</dt><dd>{o.shipping_cost === 0 ? 'Free' : formatMoney(o.shipping_cost)}</dd></div>
              <div className="flex justify-between"><dt>Tax</dt><dd>{formatMoney(o.tax_amount)}</dd></div>
              <div className="flex justify-between border-t border-earth-100 pt-2 text-base font-medium"><dt>Total ({o.currency})</dt><dd>{formatMoney(o.total)}</dd></div>
            </dl>
            {o.payment_provider && <p className="mt-3 text-xs text-earth-500">Paid with {o.payment_provider}</p>}
          </section>
          <section className="card p-5 text-sm" aria-labelledby="ship-h">
            <h2 id="ship-h" className="mb-3 text-xl">Delivery</h2>
            <p className="text-earth-700">{a.full_name}<br />{a.line1}{a.line2 ? `, ${a.line2}` : ''}<br />{a.city}{a.state ? `, ${a.state}` : ''} {a.postal_code}<br />{countryName(a.country_code)}</p>
            <div className="mt-4 border-t border-earth-100 pt-3">
              {o.tracking_number
                ? <p><strong>{o.carrier}</strong> · {trackUrl ? <a className="underline" href={trackUrl} target="_blank" rel="noopener noreferrer">{o.tracking_number}</a> : o.tracking_number}</p>
                : <p className="text-earth-500">Tracking number will appear once your order ships.</p>}
            </div>
          </section>
        </aside>
      </div>
    </div>
  )
}
