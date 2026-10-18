import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useToast } from '@/context/ToastContext'
import { deleteReview, fetchAdminReviews, fetchCustomers, fetchRequests, fetchTransactions, moderateReview, toCsv } from '@/lib/adminApi'
import { formatDate, formatDateTime, formatMoney } from '@/lib/format'
import { friendlyError } from '@/lib/supabase'
import { useAsync } from '@/lib/useAsync'
import { Badge, EmptyState, ErrorState, Spinner, Stars } from '@/components/ui'
import { AdminHeading } from './AdminLayout'

export function Requests() {
  const [status, setStatus] = useState('pending')
  const { data, loading, error, reload } = useAsync(() => fetchRequests(status), [status])
  return (
    <>
      <AdminHeading title="Cancellation & exchange requests" />
      <select className="input mb-5 max-w-xs" aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="pending">Pending review</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="completed">Completed</option><option value="">All</option>
      </select>
      {loading ? <Spinner label="Loading requests" /> : error ? <ErrorState message={error} onRetry={reload} /> : !data?.length ? <EmptyState title="Nothing here" text="No requests match this filter." /> : (
        <ul className="space-y-3">
          {data.map((r) => (
            <li key={r.id}><Link to={`/admin/orders/${r.order_id}`} className="card flex flex-wrap items-center justify-between gap-3 p-4 text-sm hover:border-burgundy-600">
              <div><p className="font-medium capitalize">{r.type} · order {r.order?.order_number}</p><p className="max-w-xl truncate text-earth-700">{r.reason}</p><p className="text-xs text-earth-500">{r.order?.email} · {formatDate(r.created_at)}</p></div>
              <div className="flex items-center gap-3">{r.type === 'cancellation' && <span>{formatMoney(r.refund_amount)}</span>}<Badge tone={r.status === 'pending' ? 'warn' : r.status === 'rejected' ? 'bad' : 'good'}>{r.status}</Badge></div>
            </Link></li>
          ))}
        </ul>
      )}
    </>
  )
}

export function Customers() {
  const [q, setQ] = useState(''); const [applied, setApplied] = useState('')
  const { data, loading, error, reload } = useAsync(() => fetchCustomers(applied), [applied])
  return (
    <>
      <AdminHeading title="Customers" />
      <form className="mb-5 flex gap-3" role="search" onSubmit={(e) => { e.preventDefault(); setApplied(q) }}>
        <input className="input max-w-xs" aria-label="Search customers" placeholder="Name or email" value={q} onChange={(e) => setQ(e.target.value)} /><button className="btn-secondary">Search</button>
      </form>
      {loading ? <Spinner label="Loading customers" /> : error ? <ErrorState message={error} onRetry={reload} /> : !data?.length ? <EmptyState title="No customers found" /> : (
        <div className="card overflow-x-auto"><table className="w-full text-left text-sm">
          <thead className="border-b border-earth-100 text-xs uppercase tracking-wider text-earth-500"><tr><th className="p-3">Name</th><th className="p-3">Contact</th><th className="p-3">Joined</th><th className="p-3 text-right">Paid orders</th><th className="p-3 text-right">Total spent</th></tr></thead>
          <tbody>{data.map((c) => <tr key={c.id} className="border-b border-earth-100 last:border-0"><td className="p-3">{c.full_name || '—'}</td><td className="p-3">{c.email}<br /><span className="text-earth-500">{c.phone}</span></td><td className="p-3">{formatDate(c.created_at)}</td><td className="p-3 text-right">{c.order_count}</td><td className="p-3 text-right">{formatMoney(c.total_spent)}</td></tr>)}</tbody>
        </table></div>
      )}
    </>
  )
}

export function Reviews() {
  const toast = useToast(); const [filter, setFilter] = useState<'pending' | 'all'>('pending')
  const { data, loading, error, reload } = useAsync(() => fetchAdminReviews(filter), [filter])
  async function act(fn: () => Promise<void>, ok: string) { try { await fn(); toast.show(ok, 'success'); reload() } catch (e) { toast.show(friendlyError(e), 'error') } }
  return (
    <>
      <AdminHeading title="Reviews" />
      <select className="input mb-5 max-w-xs" aria-label="Filter" value={filter} onChange={(e) => setFilter(e.target.value as 'pending' | 'all')}><option value="pending">Awaiting moderation</option><option value="all">All reviews</option></select>
      {loading ? <Spinner label="Loading reviews" /> : error ? <ErrorState message={error} onRetry={reload} /> : !data?.length ? <EmptyState title="No reviews to show" /> : (
        <ul className="space-y-3">{data.map((r) => (
          <li key={r.id} className="card space-y-2 p-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{r.product?.name} <span className="font-normal text-earth-500">by {r.author_name}</span></p><Stars value={r.rating} /></div>
            {r.title && <p className="font-medium">{r.title}</p>}<p className="text-earth-700">{r.body}</p>
            <p className="text-xs text-earth-500">{formatDate(r.created_at)} {r.verified_purchase && '· verified purchase'} {r.is_sample && '· sample'}</p>
            <div className="flex gap-4">
              {r.is_approved ? <button className="underline" onClick={() => void act(() => moderateReview(r.id, false), 'Review hidden')}>Hide</button> : <button className="underline" onClick={() => void act(() => moderateReview(r.id, true), 'Review approved')}>Approve</button>}
              <button className="underline text-burgundy-600" onClick={() => { if (window.confirm('Delete this review permanently?')) void act(() => deleteReview(r.id), 'Review deleted') }}>Delete</button>
            </div>
          </li>))}</ul>
      )}
    </>
  )
}

export function Transactions() {
  const [from, setFrom] = useState(''); const [to, setTo] = useState('')
  const { data, loading, error, reload } = useAsync(() => fetchTransactions(from, to), [from, to])
  const paid = (data ?? []).filter((t) => t.status === 'paid' && !t.is_duplicate)
  const byProvider = paid.reduce<Record<string, number>>((m, t) => { const k = `${t.provider} (${t.currency})`; m[k] = (m[k] ?? 0) + Number(t.amount); return m }, {})
  function exportCsv() {
    const rows = [['Date', 'Order', 'Customer', 'Provider', 'Status', 'Amount', 'Currency', 'Reference', 'Transaction', 'Duplicate'],
      ...(data ?? []).map((t) => [t.created_at, t.order?.order_number ?? '', t.order?.email ?? '', t.provider, t.status, t.amount, t.currency, t.provider_reference, t.provider_transaction_id, t.is_duplicate])]
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv' })); a.download = `transactions-${from || 'all'}-${to || 'now'}.csv`; a.click(); URL.revokeObjectURL(a.href)
  }
  return (
    <>
      <AdminHeading title="Transactions & reports"><button className="btn-secondary" onClick={exportCsv} disabled={!data?.length}>Export CSV</button></AdminHeading>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <label className="text-sm">From<input type="date" className="input mt-1" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-sm">To<input type="date" className="input mt-1" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {Object.keys(byProvider).length > 0 && <div className="mb-5 flex flex-wrap gap-4">{Object.entries(byProvider).map(([k, v]) => <div key={k} className="card px-5 py-3"><p className="text-xs uppercase tracking-wider text-earth-500">{k}</p><p className="font-serif text-2xl">{v.toLocaleString('en-US', { minimumFractionDigits: 2 })}</p></div>)}</div>}
      {loading ? <Spinner label="Loading transactions" /> : error ? <ErrorState message={error} onRetry={reload} /> : !data?.length ? <EmptyState title="No transactions in this range" /> : (
        <div className="card overflow-x-auto"><table className="w-full text-left text-sm">
          <thead className="border-b border-earth-100 text-xs uppercase tracking-wider text-earth-500"><tr><th className="p-3">Date</th><th className="p-3">Order</th><th className="p-3">Provider</th><th className="p-3">Status</th><th className="p-3 text-right">Amount</th><th className="p-3">Reference</th></tr></thead>
          <tbody>{data.map((t) => <tr key={t.id} className="border-b border-earth-100 last:border-0"><td className="p-3 whitespace-nowrap">{formatDateTime(t.created_at)}</td><td className="p-3"><Link className="underline" to={`/admin/orders/${t.order_id}`}>{t.order?.order_number}</Link></td><td className="p-3 capitalize">{t.provider}</td><td className="p-3">{t.status}{t.is_duplicate && ' · duplicate'}</td><td className="p-3 text-right">{Number(t.amount).toFixed(2)} {t.currency}</td><td className="max-w-48 break-all p-3 text-xs text-earth-500">{t.provider_reference}</td></tr>)}</tbody>
        </table></div>
      )}
    </>
  )
}
