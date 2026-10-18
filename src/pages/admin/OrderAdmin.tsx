import { useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useToast } from '@/context/ToastContext'
import { adminAction, fetchOrderPayments, fetchOrderRefunds, signedEvidenceUrl, type AdminRefund } from '@/lib/adminApi'
import { trackingSchema } from '@/lib/adminSchemas'
import { fetchOrderBundle, type OrderBundle } from '@/lib/api'
import { countryName, formatDate, formatDateTime, formatMoney, statusLabel } from '@/lib/format'
import { fieldErrors } from '@/lib/schemas'
import { friendlyError } from '@/lib/supabase'
import { useAsync } from '@/lib/useAsync'
import { Alert, Badge, ErrorState, Field, Spinner, TextArea } from '@/components/ui'
import { statusTone } from '../account/Orders'
import { AdminHeading } from './AdminLayout'
import type { OrderRequest, OrderStatus } from '@/lib/types'

// Mirrors admin_update_order (SQL), which is the real gate; this only decides which buttons to show.
const NEXT: Partial<Record<OrderStatus, OrderStatus[]>> = {
  order_placed: ['processing'], processing: ['shipped'], shipped: ['out_for_delivery', 'delivered'],
  out_for_delivery: ['delivered'], exchange_in_progress: ['exchange_completed'],
}

function useAct(reload: () => void) {
  const toast = useToast(); const [busy, setBusy] = useState<string | null>(null)
  const run = async (key: string, fn: () => Promise<unknown>, ok: string) => {
    setBusy(key)
    try { await fn(); toast.show(ok, 'success'); reload() } catch (e) { toast.show(friendlyError(e), 'error') } finally { setBusy(null) }
  }
  return { busy, run }
}

function Tracking({ b, reload }: { b: OrderBundle; reload: () => void }) {
  const o = b.order; const { busy, run } = useAct(reload)
  const [f, setF] = useState({ carrier: o.carrier ?? '', tracking_number: o.tracking_number ?? '', tracking_url: o.tracking_url ?? '' })
  const [errs, setErrs] = useState<Record<string, string>>({})
  function submit(e: FormEvent) {
    e.preventDefault()
    const p = trackingSchema.safeParse(f)
    if (!p.success) return setErrs(fieldErrors(p.error))
    setErrs({}); void run('tracking', () => adminAction('update_order', { order_id: o.id, ...p.data }), 'Tracking saved')
  }
  return (
    <form onSubmit={submit} className="card space-y-3 p-5" noValidate aria-labelledby="trk-h">
      <h2 id="trk-h" className="text-2xl">Tracking</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Carrier" value={f.carrier} onChange={(e) => setF({ ...f, carrier: e.target.value })} error={errs.carrier} />
        <Field label="Tracking number" value={f.tracking_number} onChange={(e) => setF({ ...f, tracking_number: e.target.value })} error={errs.tracking_number} />
      </div>
      <Field label="Tracking URL (optional)" value={f.tracking_url} onChange={(e) => setF({ ...f, tracking_url: e.target.value })} error={errs.tracking_url} />
      <button className="btn-secondary" disabled={busy !== null}>{busy === 'tracking' ? 'Saving…' : 'Save tracking'}</button>
    </form>
  )
}

/** Cash on delivery: record the courier's cash, or cancel an unpaid COD order (stock goes back on the shelf). */
function CodPanel({ b, reload }: { b: OrderBundle; reload: () => void }) {
  const o = b.order; const { busy, run } = useAct(reload); const [note, setNote] = useState('')
  if (o.payment_provider !== 'cod' && o.cod_balance <= 0) return null
  const canCollect = o.cod_balance > 0 && !o.cod_collected_at && ['shipped', 'out_for_delivery', 'delivered'].includes(o.status)
  const canCancel = o.payment_provider === 'cod' && o.amount_paid === 0 && ['order_placed', 'processing'].includes(o.status)
  return (
    <section className="card space-y-3 p-5" aria-labelledby="cod-h">
      <h2 id="cod-h" className="text-2xl">Cash on delivery</h2>
      {o.cod_collected_at
        ? <p className="text-sm text-earth-700">Cash collected on {formatDate(o.cod_collected_at)}.</p>
        : o.cod_balance > 0 ? <p className="text-sm">Collect <strong>{formatMoney(o.cod_balance)}</strong> in cash from the customer. Mark it here only after the courier hands you the money.</p> : null}
      {canCollect && <button className="btn-primary" disabled={busy !== null} onClick={() => void run('cash', () => adminAction('mark_cod_collected', { order_id: o.id, note: note || null }), 'Cash collection recorded')}>{busy === 'cash' ? 'Saving…' : `Mark ${formatMoney(o.cod_balance)} collected`}</button>}
      {canCancel && (
        <div className="space-y-2 border-t border-earth-100 pt-3">
          <TextArea label="Reason for canceling (required)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn-secondary" disabled={busy !== null || !note.trim()} onClick={() => { if (window.confirm('Cancel this cash-on-delivery order and release its items?')) void run('cancel', () => adminAction('cancel_cod_order', { order_id: o.id, note: note.trim() }), 'Order canceled') }}>{busy === 'cancel' ? 'Canceling…' : 'Cancel this COD order'}</button>
        </div>
      )}
    </section>
  )
}

function StatusPanel({ b, reload }: { b: OrderBundle; reload: () => void }) {
  const o = b.order; const { busy, run } = useAct(reload); const [note, setNote] = useState('')
  const next = NEXT[o.status] ?? []
  if (!next.length) return <section className="card p-5"><h2 className="text-2xl">Status</h2><p className="mt-2 text-sm text-earth-700">No manual status change is available from “{statusLabel(o.status)}”. Refund and request outcomes update the status automatically.</p></section>
  return (
    <section className="card space-y-3 p-5" aria-labelledby="st-h">
      <h2 id="st-h" className="text-2xl">Update status</h2>
      {next.includes('shipped') && !(o.carrier && o.tracking_number) && <Alert kind="info">Save a carrier and tracking number before marking this order as shipped.</Alert>}
      <TextArea label="Note shown on the customer's timeline (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="flex flex-wrap gap-3">
        {next.map((s) => <button key={s} className="btn-primary" disabled={busy !== null} onClick={() => void run(s, () => adminAction('update_order', { order_id: o.id, status: s, note: note || null }), `Marked ${statusLabel(s)}`)}>{busy === s ? 'Saving…' : `Mark ${statusLabel(s)}`}</button>)}
      </div>
    </section>
  )
}

function RequestCard({ r, reload }: { r: OrderRequest; reload: () => void }) {
  const { busy, run } = useAct(reload); const toast = useToast()
  const [note, setNote] = useState(''); const [amount, setAmount] = useState(String(r.refund_amount))
  async function open(path: string) { try { window.open(await signedEvidenceUrl(path), '_blank', 'noopener,noreferrer') } catch (e) { toast.show(friendlyError(e), 'error') } }
  const decide = (approve: boolean) => {
    if (!note.trim()) return toast.show('Please record a note explaining your decision.', 'error')
    const amt = Number(amount)
    if (approve && r.type === 'cancellation' && !(amt > 0)) return toast.show('Enter a refund amount greater than zero.', 'error')
    void run(approve ? 'approve' : 'reject', () => adminAction('decide_request', { request_id: r.id, approve, note: note.trim(), ...(approve && r.type === 'cancellation' ? { refund_amount: amt } : {}) }), approve ? 'Request approved' : 'Request rejected')
  }
  return (
    <div className="card space-y-3 p-5 text-sm">
      <p className="font-medium capitalize">{r.type} request <Badge tone={r.status === 'pending' ? 'warn' : r.status === 'rejected' ? 'bad' : 'good'}>{r.status}</Badge></p>
      <p><strong>Reason ({r.reason_code.replace('_', ' ')}):</strong> {r.reason}</p>
      {r.item_used && <p className="text-burgundy-700">Customer says the item has been used.</p>}
      {r.type === 'cancellation' && <p>Policy result: refund {formatMoney(r.refund_amount)}, fee {formatMoney(r.fee_amount)}.</p>}
      {r.evidence_paths.length > 0 && <p>Evidence: {r.evidence_paths.map((p, i) => <button key={p} className="mr-3 underline" onClick={() => void open(p)}>File {i + 1}</button>)}</p>}
      {r.admin_note && <p><strong>Decision note:</strong> {r.admin_note}</p>}
      {r.status === 'pending' && (
        <div className="space-y-3 border-t border-earth-100 pt-3">
          <TextArea label="Decision note (required, recorded and shown to the customer)" value={note} onChange={(e) => setNote(e.target.value)} />
          {r.type === 'cancellation' && <Field label="Refund amount (USD)" type="number" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} hint="Defaults to the amount calculated by the store policy." />}
          <div className="flex gap-3"><button className="btn-primary" disabled={busy !== null} onClick={() => decide(true)}>Approve</button><button className="btn-secondary" disabled={busy !== null} onClick={() => decide(false)}>Reject</button></div>
        </div>
      )}
    </div>
  )
}

function RefundRow({ rf, reload }: { rf: AdminRefund; reload: () => void }) {
  const { busy, run } = useAct(reload); const [ref, setRef] = useState('')
  const manual = rf.method === 'manual'
  return (
    <li className="card space-y-2 p-4 text-sm">
      <p className="font-medium">{formatMoney(rf.amount)} {rf.currency} <Badge tone={rf.status === 'completed' ? 'good' : rf.status === 'failed' ? 'bad' : 'warn'}>{rf.status}</Badge> <span className="text-earth-500">via {manual ? 'manual payout' : 'provider API'}</span></p>
      {rf.reason && <p className="text-earth-700">{rf.reason}</p>}
      {rf.failure_reason && <p className="text-burgundy-700">{rf.failure_reason}</p>}
      {rf.status !== 'completed' && !manual && <button className="btn-primary" disabled={busy !== null} onClick={() => void run('exec', () => adminAction('execute_refund', { refund_id: rf.id }), 'Refund submitted to provider')}>{busy === 'exec' ? 'Sending…' : rf.status === 'processing' ? 'Re-check with provider' : 'Send refund via provider'}</button>}
      {rf.status !== 'completed' && manual && (
        <div className="space-y-2"><Alert kind="info">Issue this refund in the provider’s own portal first, then enter the provider’s refund reference. It is marked complete only with that reference.</Alert>
          <div className="flex flex-wrap items-end gap-3"><div className="min-w-60 flex-1"><Field label="Provider refund reference" value={ref} onChange={(e) => setRef(e.target.value)} /></div>
            <button className="btn-primary" disabled={busy !== null || ref.trim().length < 4} onClick={() => void run('confirm', () => adminAction('confirm_refund', { refund_id: rf.id, reference: ref.trim() }), 'Refund confirmed')}>Confirm refund issued</button></div></div>
      )}
    </li>
  )
}

function ManualRefund({ b, reload }: { b: OrderBundle; reload: () => void }) {
  const { busy, run } = useAct(reload); const [amount, setAmount] = useState(''); const [reason, setReason] = useState('')
  if (b.order.payment_status === 'pending' || b.order.payment_status === 'failed' || b.order.payment_status === 'canceled') return null
  return (
    <div className="card space-y-3 p-5"><h3 className="text-xl">Create a refund</h3>
      <div className="grid gap-3 sm:grid-cols-2"><Field label="Amount (USD)" type="number" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} /><Field label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      <button className="btn-secondary" disabled={busy !== null || !(Number(amount) > 0) || !reason.trim()} onClick={() => void run('mk', () => adminAction('create_refund', { order_id: b.order.id, amount: Number(amount), reason: reason.trim() }), 'Refund created (pending provider confirmation)')}>Create refund</button></div>
  )
}

export default function OrderAdmin() {
  const { id = '' } = useParams()
  const state = useAsync(async () => {
    const [bundle, payments, refunds] = await Promise.all([fetchOrderBundle(id), fetchOrderPayments(id), fetchOrderRefunds(id)])
    return { bundle, payments, refunds }
  }, [id])
  if (state.loading) return <Spinner label="Loading order" />
  if (state.error) return <ErrorState message={state.error} onRetry={state.reload} />
  const b = state.data?.bundle
  if (!b) return <><AdminHeading title="Order not found" /><Link className="underline" to="/admin/orders">Back to orders</Link></>
  const { payments, refunds } = state.data!; const o = b.order; const a = o.shipping_address
  return (
    <>
      <Link to="/admin/orders" className="text-sm underline">← All orders</Link>
      <div className="mt-2"><AdminHeading title={`Order ${o.order_number}`}><Badge tone={statusTone(o.status)}>{statusLabel(o.status)}</Badge><Badge>{`payment: ${o.payment_status.replace('_', ' ')}`}</Badge></AdminHeading></div>
      <div className="grid gap-6 xl:grid-cols-[2fr,1fr]">
        <div className="space-y-6">
          <StatusPanel b={b} reload={state.reload} />
          <CodPanel b={b} reload={state.reload} />
          <Tracking b={b} reload={state.reload} />
          {b.requests.length > 0 && <section className="space-y-3" aria-labelledby="rq-h"><h2 id="rq-h" className="text-2xl">Customer requests</h2>{b.requests.map((r) => <RequestCard key={r.id} r={r} reload={state.reload} />)}</section>}
          <section className="space-y-3" aria-labelledby="rf-h"><h2 id="rf-h" className="text-2xl">Refunds</h2>
            {refunds.length ? <ul className="space-y-3">{refunds.map((r) => <RefundRow key={r.id} rf={r} reload={state.reload} />)}</ul> : <p className="text-sm text-earth-700">No refunds on this order.</p>}
            <ManualRefund b={b} reload={state.reload} /></section>
          <section aria-labelledby="it-h"><h2 id="it-h" className="mb-2 text-2xl">Items (snapshot at purchase)</h2>
            <div className="card overflow-x-auto"><table className="w-full text-left text-sm"><tbody>{b.items.map((i) => <tr key={i.id} className="border-b border-earth-100 last:border-0"><td className="p-3"><p className="font-medium">{i.product_name}</p><p className="text-earth-700">{i.variant_label} · {i.sku}</p></td><td className="p-3">{i.quantity} × {formatMoney(i.unit_price)}</td><td className="p-3 text-right">{formatMoney(i.line_total)}</td></tr>)}</tbody></table></div></section>
        </div>
        <aside className="space-y-6 text-sm">
          <section className="card p-5"><h2 className="mb-2 text-xl">Totals</h2><dl className="space-y-1"><div className="flex justify-between"><dt>Subtotal</dt><dd>{formatMoney(o.subtotal)}</dd></div><div className="flex justify-between"><dt>Shipping</dt><dd>{formatMoney(o.shipping_cost)}</dd></div><div className="flex justify-between"><dt>Tax</dt><dd>{formatMoney(o.tax_amount)}</dd></div><div className="flex justify-between border-t border-earth-100 pt-1 font-medium"><dt>Total</dt><dd>{formatMoney(o.total)}</dd></div></dl></section>
          <section className="card p-5"><h2 className="mb-2 text-xl">Customer & delivery</h2><p>{o.email}<br />{o.phone}</p><p className="mt-2 text-earth-700">{a.full_name}<br />{a.line1}{a.line2 ? `, ${a.line2}` : ''}<br />{a.city}{a.state ? `, ${a.state}` : ''} {a.postal_code}<br />{countryName(a.country_code)}<br />{a.phone}</p></section>
          <section className="card p-5"><h2 className="mb-2 text-xl">Payments</h2>{payments.length ? <ul className="space-y-2">{payments.map((p) => <li key={p.id}><p className="font-medium capitalize">{p.provider} · {p.status}{p.is_duplicate && <span className="ml-1 text-burgundy-700"> (duplicate charge, refund it)</span>}</p><p className="break-all text-xs text-earth-500">{p.provider_reference}{p.provider_transaction_id ? ` · ${p.provider_transaction_id}` : ''}</p><p className="text-earth-700">{p.amount} {p.currency}</p></li>)}</ul> : <p className="text-earth-500">No payment attempts.</p>}</section>
          <section className="card p-5"><h2 className="mb-2 text-xl">Timeline</h2><ol className="space-y-2">{[...b.events].reverse().map((ev) => <li key={ev.id}><p className="font-medium">{ev.title}</p>{ev.note && <p className="text-earth-700">{ev.note}</p>}<p className="text-xs text-earth-500">{formatDateTime(ev.created_at)}</p></li>)}</ol></section>
        </aside>
      </div>
    </>
  )
}
