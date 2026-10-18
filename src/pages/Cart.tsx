import { Link, useNavigate } from 'react-router-dom'
import { useCart } from '@/context/CartContext'
import { fetchCartDetails, type CartDetail } from '@/lib/api'
import { useAsync } from '@/lib/useAsync'
import { Alert, EmptyState, ErrorState, Price, SampleBadge, Spinner } from '@/components/ui'
import { formatMoney } from '@/lib/format'
import type { CartLine } from '@/lib/types'

export interface ResolvedLine extends CartLine { detail: CartDetail | null; problem: string | null }

export function resolveLines(lines: CartLine[], details: Record<string, CartDetail>): ResolvedLine[] {
  return lines.map((l) => {
    const d = details[l.variant_id] ?? null
    let problem: string | null = null
    if (!d || !d.variant.is_active || !d.product.is_published) problem = 'No longer available'
    else if (d.variant.stock_quantity <= 0) problem = 'Out of stock'
    else if (l.quantity > d.variant.stock_quantity) problem = `Only ${d.variant.stock_quantity} in stock`
    return { ...l, detail: d, problem }
  })
}

export default function Cart() {
  const cart = useCart(); const nav = useNavigate()
  const ids = cart.lines.map((l) => l.variant_id).sort().join(',')
  const { data, loading, error, reload } = useAsync(() => fetchCartDetails(cart.lines.map((l) => l.variant_id)), [ids])
  if (!cart.lines.length) return <EmptyState title="Your cart is empty" text="Discover something made by hand." action={<Link className="btn-primary" to="/shop">Start shopping</Link>} />
  if (loading) return <Spinner label="Loading your cart" />
  if (error) return <div className="container-page py-16"><ErrorState message={error} onRetry={reload} /></div>
  const lines = resolveLines(cart.lines, data ?? {})
  const blocking = lines.some((l) => l.problem)
  const subtotal = lines.reduce((s, l) => s + (l.detail && !l.problem ? l.detail.unit_price * l.quantity : 0), 0)
  return (
    <div className="container-page py-12">
      <h1 className="text-4xl">Your cart</h1>
      <div className="mt-8 grid gap-10 lg:grid-cols-[1fr,22rem]">
        <ul className="divide-y divide-earth-100 border-y border-earth-100">
          {lines.map((l) => (
            <li key={l.variant_id} className="flex gap-4 py-5">
              <div className="h-24 w-24 shrink-0 overflow-hidden rounded-sm bg-ivory-200">{l.detail?.image_url && <img src={l.detail.image_url} alt="" className="h-full w-full object-cover" />}</div>
              <div className="flex flex-1 flex-col justify-between gap-2 sm:flex-row">
                <div>
                  {l.detail ? <Link to={`/product/${l.detail.product.slug}`} className="font-serif text-xl hover:text-burgundy-700">{l.detail.product.name}</Link> : <span className="font-serif text-xl">Unavailable item</span>}
                  {l.detail && <p className="text-sm text-earth-700">{[l.detail.variant.color, l.detail.variant.size, l.detail.variant.material].filter(Boolean).join(' · ')}</p>}
                  {l.detail?.product.is_sample && <SampleBadge />}
                  {l.problem && <p role="alert" className="mt-1 text-xs font-medium text-burgundy-600">{l.problem}</p>}
                </div>
                <div className="flex items-center gap-4 sm:flex-col sm:items-end">
                  {l.detail && <Price amount={l.detail.unit_price * l.quantity} className="font-medium" />}
                  <div className="flex items-center rounded-sm border border-earth-300 text-sm">
                    <button className="px-2.5 py-1.5" aria-label="Decrease quantity" onClick={() => cart.setQty(l.variant_id, l.quantity - 1, l.detail?.variant.stock_quantity)}>−</button>
                    <span className="w-7 text-center" aria-label={`Quantity ${l.quantity}`}>{l.quantity}</span>
                    <button className="px-2.5 py-1.5" aria-label="Increase quantity" onClick={() => cart.setQty(l.variant_id, l.quantity + 1, l.detail?.variant.stock_quantity)}>+</button>
                  </div>
                  <button className="text-xs text-earth-500 underline hover:text-burgundy-700" onClick={() => cart.remove(l.variant_id)}>Remove</button>
                </div>
              </div>
            </li>
          ))}
        </ul>
        <aside className="card h-fit space-y-4 p-6">
          <h2 className="text-2xl">Summary</h2>
          <div className="flex justify-between text-sm"><span>Subtotal</span><span>{formatMoney(subtotal)}</span></div>
          <p className="text-xs text-earth-500">Shipping and any taxes are calculated at checkout once you enter your address.</p>
          {blocking && <Alert>Please remove or adjust the highlighted items to continue.</Alert>}
          <button className="btn-primary w-full" disabled={blocking} onClick={() => nav('/checkout')}>Checkout</button>
          <Link to="/shop" className="block text-center text-sm text-earth-700 underline">Continue shopping</Link>
        </aside>
      </div>
    </div>
  )
}
