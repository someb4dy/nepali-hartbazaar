import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { fetchAdminOrders } from '@/lib/adminApi'
import { useAsync } from '@/lib/useAsync'
import { formatDateTime, formatMoney, STATUS_LABEL, statusLabel } from '@/lib/format'
import { Badge, EmptyState, ErrorState, Spinner } from '@/components/ui'
import { statusTone } from '../account/Orders'
import { AdminHeading } from './AdminLayout'

export default function AdminOrders() {
  const [sp, setSp] = useSearchParams()
  const status = sp.get('status') ?? ''
  const [search, setSearch] = useState(sp.get('q') ?? ''); const [applied, setApplied] = useState(search)
  const { data, loading, error, reload } = useAsync(() => fetchAdminOrders({ search: applied, status }), [applied, status])
  return (
    <>
      <AdminHeading title="Orders" />
      <form className="mb-5 flex flex-wrap gap-3" onSubmit={(e) => { e.preventDefault(); setApplied(search) }} role="search">
        <input className="input max-w-xs" aria-label="Search by order number or email" placeholder="Order # or email" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="input max-w-xs" aria-label="Filter by status" value={status} onChange={(e) => { const n = new URLSearchParams(sp); if (e.target.value) n.set('status', e.target.value); else n.delete('status'); setSp(n) }}>
          <option value="">All statuses</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className="btn-secondary">Search</button>
      </form>
      {loading ? <Spinner label="Loading orders" /> : error ? <ErrorState message={error} onRetry={reload} /> : !data?.length ? <EmptyState title="No orders found" /> : (
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-earth-100 text-xs uppercase tracking-wider text-earth-500"><tr><th className="p-3">Order</th><th className="p-3">Date</th><th className="p-3">Customer</th><th className="p-3">Status</th><th className="p-3">Payment</th><th className="p-3 text-right">Total</th></tr></thead>
            <tbody>{data.map((o) => (
              <tr key={o.id} className="border-b border-earth-100 last:border-0 hover:bg-ivory-50">
                <td className="p-3"><Link className="font-medium text-burgundy-700 underline" to={`/admin/orders/${o.id}`}>{o.order_number}</Link></td>
                <td className="p-3 whitespace-nowrap">{formatDateTime(o.created_at)}</td><td className="p-3">{o.email}</td>
                <td className="p-3"><Badge tone={statusTone(o.status)}>{statusLabel(o.status)}</Badge></td>
                <td className="p-3">{o.payment_status.replace('_', ' ')}</td><td className="p-3 text-right">{formatMoney(o.total)}</td>
              </tr>))}</tbody>
          </table>
        </div>
      )}
    </>
  )
}
