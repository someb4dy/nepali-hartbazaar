import { Link } from 'react-router-dom'
import { fetchOrders } from '@/lib/api'
import { useAsync } from '@/lib/useAsync'
import { formatDate, formatMoney, statusLabel } from '@/lib/format'
import { Badge, EmptyState, ErrorState, Spinner } from '@/components/ui'
import type { OrderStatus } from '@/lib/types'

export const statusTone = (s: OrderStatus): 'neutral' | 'good' | 'warn' | 'bad' =>
  s === 'delivered' || s === 'exchange_completed' || s === 'refunded' ? 'good'
    : s === 'canceled' ? 'bad'
      : s === 'pending_payment' || s.includes('requested') || s === 'refund_pending' ? 'warn' : 'neutral'

export default function Orders() {
  const { data, loading, error, reload } = useAsync(fetchOrders, [])
  return (
    <div className="container-page py-12">
      <h1 className="text-4xl">My orders</h1>
      <div className="mt-8">
        {loading ? <Spinner label="Loading orders" /> : error ? <ErrorState message={error} onRetry={reload} /> : !data?.length
          ? <EmptyState title="No orders yet" text="When you place an order it will appear here with live tracking." action={<Link className="btn-primary" to="/shop">Start shopping</Link>} />
          : (
            <ul className="space-y-4">
              {data.map((o) => (
                <li key={o.id}>
                  <Link to={`/orders/${o.id}`} className="card flex flex-wrap items-center justify-between gap-4 p-5 transition hover:border-burgundy-600">
                    <div><p className="font-serif text-2xl text-burgundy-700">{o.order_number}</p><p className="text-sm text-earth-700">Placed {formatDate(o.created_at)}</p></div>
                    <Badge tone={statusTone(o.status)}>{statusLabel(o.status)}</Badge>
                    <p className="font-medium">{formatMoney(o.total)}</p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
      </div>
    </div>
  )
}
