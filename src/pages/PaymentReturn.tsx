import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { clearIdempotencyKey } from '@/lib/checkout'
import { verifyPayment, type VerifyResult } from '@/lib/payments'
import { useCart } from '@/context/CartContext'
import { Alert, Spinner } from '@/components/ui'
import { friendlyError } from '@/lib/supabase'
import type { PaymentProvider } from '@/lib/types'

/**
 * Landing page for provider redirects. The URL parameters are only *hints*:
 * we send them to the server, which verifies the payment with the provider's API before anything is marked paid.
 */
export default function PaymentReturn({ cancelled = false }: { cancelled?: boolean }) {
  const [sp] = useSearchParams(); const route = useParams(); const cart = useCart()
  const [result, setResult] = useState<VerifyResult | null>(null); const [error, setError] = useState<string | null>(null)
  const ran = useRef(false)
  // Providers redirect to /payment/return/:provider/:orderId[/cancelled]; both come from the path, never from the query.
  const provider = (['paypal', 'esewa', 'khalti'] as const).find((p) => p === route.provider) ?? null as PaymentProvider | null
  const orderId = route.orderId ?? null

  useEffect(() => {
    if (ran.current) return; ran.current = true
    if (!provider || !orderId) { setError('This payment link is incomplete.'); return }
    const params: Record<string, string> = {}
    sp.forEach((v, k) => { params[k] = v })
    if (cancelled) params.cancelled = '1'
    verifyPayment({ provider, order_id: orderId, params })
      .then((r) => { setResult(r); if (r.status === 'paid') { cart.clear(); clearIdempotencyKey() } })
      .catch((e) => setError(friendlyError(e)))
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <Box title="We could not confirm your payment"><Alert>{error}</Alert><p className="mt-4 text-sm">If you were charged, do not pay again. Check <Link className="underline" to="/orders">your orders</Link> in a few minutes or contact support.</p></Box>
  if (!result) return <Spinner label={cancelled ? 'Updating your order' : 'Confirming your payment with the provider'} />
  if (result.status === 'paid') return (
    <Box title="Thank you! Your order is confirmed">
      <p className="text-sm text-earth-700">Order number</p>
      <p className="my-2 font-serif text-4xl text-burgundy-700" data-testid="order-number">{result.order_number}</p>
      <p className="text-sm text-earth-700">A confirmation email is on its way. You can follow every step on your order page.</p>
      <Link className="btn-primary mt-6" to={`/orders/${result.order_id}`}>View order & tracking</Link>
    </Box>
  )
  if (result.status === 'refund_pending') return <Box title="Payment received, but items sold out"><p className="text-sm text-earth-700">Your payment arrived after the reservation expired and the items are no longer in stock. A full refund has been queued for order {result.order_number}.</p><Link className="btn-primary mt-6" to={`/orders/${result.order_id}`}>View order</Link></Box>
  if (result.status === 'pending') return <Box title="Payment is still processing"><p className="text-sm text-earth-700">Your provider has not confirmed the payment yet. This page does not mark anything as paid on its own. Check <Link className="underline" to={`/orders/${result.order_id}`}>your order</Link> shortly.</p></Box>
  return (
    <Box title={result.status === 'canceled' ? 'Payment canceled' : 'Payment failed'}>
      <p className="text-sm text-earth-700">No payment was taken for order {result.order_number}. Your items stay reserved for a short time so you can try again.</p>
      <Link className="btn-primary mt-6" to={`/orders/${result.order_id}`}>Try another payment method</Link>
    </Box>
  )
}
function Box({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="container-page flex justify-center py-20"><div className="card max-w-lg p-10 text-center"><h1 className="mb-4 text-3xl">{title}</h1>{children}</div></div>
}
