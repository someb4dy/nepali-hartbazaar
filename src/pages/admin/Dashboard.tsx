import { Link } from 'react-router-dom'
import { fetchStats, type DashboardStats } from '@/lib/adminApi'
import { useAsync } from '@/lib/useAsync'
import { formatMoney, statusLabel } from '@/lib/format'
import { ErrorState, Spinner } from '@/components/ui'
import { AdminHeading } from './AdminLayout'

function Stat({ label, value, to, warn }: { label: string; value: string | number; to?: string; warn?: boolean }) {
  const body = <><p className="text-xs uppercase tracking-wider text-earth-500">{label}</p><p className={`mt-1 font-serif text-3xl ${warn ? 'text-burgundy-700' : ''}`}>{value}</p></>
  return to ? <Link to={to} className="card block p-5 hover:border-burgundy-600">{body}</Link> : <div className="card p-5">{body}</div>
}

function RevenueChart({ data }: { data: DashboardStats['daily_revenue'] }) {
  const max = Math.max(1, ...data.map((d) => Number(d.revenue)))
  const total = data.reduce((s, d) => s + Number(d.revenue), 0)
  const w = 600; const h = 140; const bw = w / Math.max(data.length, 1)
  return (
    <figure className="card p-5">
      <figcaption className="mb-3 flex items-baseline justify-between"><span className="font-serif text-2xl text-burgundy-800">Revenue, last 30 days</span><span className="text-sm text-earth-700">{formatMoney(total)}</span></figcaption>
      <svg viewBox={`0 0 ${w} ${h + 20}`} className="w-full" role="img" aria-label={`Daily revenue for the last 30 days, total ${formatMoney(total)}`}>
        {data.map((d, i) => { const bh = (Number(d.revenue) / max) * h; return (
          <rect key={d.day} x={i * bw + 2} y={h - bh} width={Math.max(bw - 4, 1)} height={Math.max(bh, Number(d.revenue) > 0 ? 2 : 0)} fill="#641c2a" rx="1"><title>{`${d.day}: ${formatMoney(Number(d.revenue))}`}</title></rect>) })}
        <line x1="0" x2={w} y1={h} y2={h} stroke="#b79d82" />
        <text x="0" y={h + 14} fontSize="10" fill="#5e4630">{data[0]?.day}</text>
        <text x={w} y={h + 14} fontSize="10" textAnchor="end" fill="#5e4630">{data[data.length - 1]?.day}</text>
      </svg>
    </figure>
  )
}

export default function Dashboard() {
  const { data: s, loading, error, reload } = useAsync(fetchStats, [])
  if (loading) return <Spinner label="Loading dashboard" />
  if (error || !s) return <ErrorState message={error ?? 'No data'} onRetry={reload} />
  const net = Number(s.gross_revenue) - Number(s.refunded_total)
  return (
    <>
      <AdminHeading title="Dashboard" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Gross sales" value={formatMoney(s.gross_revenue)} />
        <Stat label="Refunded" value={formatMoney(s.refunded_total)} />
        <Stat label="Net sales" value={formatMoney(net)} />
        <Stat label="Orders" value={s.orders_total} to="/admin/orders" />
        <Stat label="Customers" value={s.customers_total} to="/admin/customers" />
        <Stat label="Pending requests" value={s.pending_requests} to="/admin/requests" warn={s.pending_requests > 0} />
        <Stat label="Refunds to finish" value={s.pending_refunds} to="/admin/orders?status=refund_pending" warn={s.pending_refunds > 0} />
        <Stat label="Reviews to moderate" value={s.pending_reviews} to="/admin/reviews" warn={s.pending_reviews > 0} />
        <Stat label="Low stock variants" value={s.low_stock_variants} to="/admin/products" warn={s.low_stock_variants > 0} />
        <Stat label="Out of stock variants" value={s.out_of_stock_variants} to="/admin/products" warn={s.out_of_stock_variants > 0} />
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-[2fr,1fr]">
        <RevenueChart data={s.daily_revenue} />
        <section className="card p-5" aria-labelledby="bs-h">
          <h2 id="bs-h" className="mb-3 text-2xl">Orders by status</h2>
          <ul className="space-y-1.5 text-sm">
            {Object.entries(s.orders_by_status).sort((a, b) => b[1] - a[1]).map(([k, n]) => (
              <li key={k} className="flex justify-between"><Link className="underline" to={`/admin/orders?status=${k}`}>{statusLabel(k)}</Link><span>{n}</span></li>
            ))}
            {!Object.keys(s.orders_by_status).length && <li className="text-earth-500">No orders yet.</li>}
          </ul>
        </section>
      </div>
    </>
  )
}
