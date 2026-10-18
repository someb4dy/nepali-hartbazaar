import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { useCart } from '@/context/CartContext'
import { fetchAddresses, fetchCartDetails, fetchPublicSettings, fetchShippingAndTax, previewCoupon } from '@/lib/api'
import { useAsync } from '@/lib/useAsync'
import { Alert, EmptyState, ErrorState, Field, SelectField, Spinner } from '@/components/ui'
import { COUNTRY_CODES } from '@/lib/countries'
import { addressSchema, fieldErrors, phoneSchema } from '@/lib/schemas'
import { countryName, formatMoney } from '@/lib/format'
import { estimateTotals, toNpr } from '@/lib/pricing'
import { checkoutSignature, clearIdempotencyKey, getIdempotencyKey } from '@/lib/checkout'
import { codPlan } from '@/lib/cod'
import { followNext, getPaymentConfig, placeOrder } from '@/lib/payments'
import { friendlyError } from '@/lib/supabase'
import { resolveLines } from './Cart'
import type { AddressInput, PaymentProvider, PlaceProvider } from '@/lib/types'

const BLANK: AddressInput = { label: null, full_name: '', phone: '', line1: '', line2: null, city: '', state: null, postal_code: '', country_code: 'US' }
const PROVIDERS: { id: PaymentProvider; name: string; blurb: string; npr: boolean }[] = [
  { id: 'paypal', name: 'PayPal', blurb: 'Pay in USD with PayPal or a card. Best for international orders.', npr: false },
  { id: 'esewa', name: 'eSewa', blurb: 'Nepali wallet. Charged in NPR at the rate shown below.', npr: true },
  { id: 'khalti', name: 'Khalti', blurb: 'Nepali wallet. Charged in NPR at the rate shown below.', npr: true },
]

export default function Checkout() {
  const { user } = useAuth(); const cart = useCart(); const nav = useNavigate()
  const ids = cart.lines.map((l) => l.variant_id).sort().join(',')
  const details = useAsync(() => fetchCartDetails(cart.lines.map((l) => l.variant_id)), [ids])
  const ship = useAsync(fetchShippingAndTax, [])
  const saved = useAsync(fetchAddresses, [])
  const cfg = useAsync(getPaymentConfig, [])
  const settings = useAsync(fetchPublicSettings, [])

  const [addr, setAddr] = useState<AddressInput>(BLANK)
  const [email, setEmail] = useState(user?.email ?? '')
  const [phone, setPhone] = useState(user?.phone ? `+${user.phone.replace(/^\+/, '')}` : '')
  const [provider, setProvider] = useState<PlaceProvider | null>(null)
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [agree, setAgree] = useState(false)
  const [couponInput, setCouponInput] = useState('')
  const [applied, setApplied] = useState<{ code: string; discount: number; subtotal: number } | null>(null)
  const [couponMsg, setCouponMsg] = useState<string | null>(null)
  const [couponBusy, setCouponBusy] = useState(false)

  useEffect(() => { const d = saved.data?.find((a) => a.is_default) ?? saved.data?.[0]; if (d && !addr.line1) { const { id: _id, is_default: _d, ...rest } = d; void _id; void _d; setAddr(rest); if (!phone) setPhone(d.phone) } }, [saved.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const lines = useMemo(() => resolveLines(cart.lines, details.data ?? {}), [cart.lines, details.data])
  const subtotal = lines.reduce((s, l) => s + (l.detail ? l.detail.unit_price * l.quantity : 0), 0)
  const itemCount = lines.reduce((n, l) => n + l.quantity, 0)
  // a coupon's saving is only trusted for the subtotal it was checked against; it is re-checked when the cart changes
  const sameSubtotal = (a: number) => Math.abs(a - subtotal) < 0.005
  const discountNow = applied && sameSubtotal(applied.subtotal) ? applied.discount : 0
  const couponCode = applied?.code ?? null
  const est = estimateTotals(subtotal, itemCount, addr.country_code, ship.data?.rates ?? [], ship.data?.taxes ?? [], discountNow)
  const fx = settings.data?.usdToNpr ?? cfg.data?.usd_to_npr ?? 0
  const blocking = lines.some((l) => l.problem)
  const available = (id: PaymentProvider) => Boolean(cfg.data?.[id]) && (id === 'paypal' || fx > 0)
  const plan = codPlan(est.total, est.shipping, fx, {
    enabled: Boolean(cfg.data?.cod), cod_limit_usd: cfg.data?.cod_limit_usd ?? 50, cod_limit_npr: cfg.data?.cod_limit_npr ?? 6000, deposit_pct: cfg.data?.deposit_pct ?? 10,
  })
  const codOk = Boolean(cfg.data?.cod) && plan.eligible && est.shippable
  // over-limit orders pay a deposit online (only while COD is on); everything else is paid in full
  const depositMode = Boolean(cfg.data?.cod) && !plan.eligible
  // what is charged online right now
  const onlineNow = provider && provider !== 'cod' && depositMode ? plan.deposit : est.total
  const dueNprTotal = fx > 0 ? toNpr(onlineNow, fx) : 0
  useEffect(() => { if (provider === 'cod' && !codOk) setProvider(null) }, [provider, codOk])
  useEffect(() => {
    if (!applied || sameSubtotal(applied.subtotal)) return
    let cancelled = false
    previewCoupon(applied.code, subtotal)
      .then((r) => { if (!cancelled) setApplied({ code: r.code, discount: Number(r.discount), subtotal }) })
      .catch((e: unknown) => { if (!cancelled) { setApplied(null); setCouponMsg(e instanceof Error ? e.message : String(e)) } })
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied, subtotal])

  async function applyCoupon() {
    const code = couponInput.trim()
    setCouponMsg(null)
    if (!code) return
    setCouponBusy(true)
    try {
      const r = await previewCoupon(code, subtotal)
      setApplied({ code: r.code, discount: Number(r.discount), subtotal })
      setCouponInput('')
    } catch (e) {
      setApplied(null); setCouponMsg(e instanceof Error ? e.message : String(e))
    } finally { setCouponBusy(false) }
  }

  if (!cart.lines.length) return <EmptyState title="Your cart is empty" action={<Link to="/shop" className="btn-primary">Browse crafts</Link>} />
  if (details.loading || ship.loading || cfg.loading) return <Spinner label="Preparing checkout" />
  if (details.error || ship.error) return <div className="container-page py-16"><ErrorState message={details.error ?? ship.error ?? ''} onRetry={() => { details.reload(); ship.reload() }} /></div>

  async function submit(e: FormEvent) {
    e.preventDefault(); setMsg(null)
    const a = addressSchema.safeParse(addr)
    const ph = phoneSchema.safeParse(phone)
    const next: Record<string, string> = a.success ? {} : fieldErrors(a.error)
    if (!ph.success) next.contact_phone = ph.error.issues[0].message
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) next.email = 'Enter a valid email address'
    if (!provider) next.provider = 'Choose a payment method'
    if (!agree) next.agree = 'Please confirm the totals and policies'
    setErrs(next)
    if (Object.keys(next).length || !a.success || !provider) return
    if (!est.shippable) return setMsg('We do not currently ship to that country.')
    if (couponInput.trim()) return setMsg('Tap "Apply" to use your coupon code, or clear the box to continue.')
    setBusy(true)
    try {
      // the provider and coupon are part of the key so switching either never reuses an old order
      const key = getIdempotencyKey(`${checkoutSignature(cart.lines, a.data)}|${provider}|${couponCode ?? ''}`)
      const res = await placeOrder({
        items: cart.lines, address: a.data, email: email.trim().toLowerCase(), phone, idempotency_key: key, provider,
        coupon: couponCode ?? undefined,
      })
      if (provider === 'cod') { clearIdempotencyKey(); cart.clear() }
      followNext(res.next)
    } catch (err) {
      setMsg(friendlyError(err)); setBusy(false)
      if (String(err).includes('INSUFFICIENT_STOCK') || String(err).includes('ITEM_UNAVAILABLE')) nav('/cart')
    }
  }
  const set = (k: keyof AddressInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setAddr({ ...addr, [k]: e.target.value })

  return (
    <form onSubmit={submit} className="container-page grid gap-10 py-12 lg:grid-cols-[1fr,24rem]" noValidate>
      <div className="space-y-10">
        <h1 className="text-4xl">Checkout</h1>
        <section aria-labelledby="c1" className="space-y-4">
          <h2 id="c1" className="text-2xl">1. Contact</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} error={errs.email} />
            <Field label="Mobile phone" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} error={errs.contact_phone} hint="International format, e.g. +14155550123" />
          </div>
        </section>
        <section aria-labelledby="c2" className="space-y-4">
          <h2 id="c2" className="text-2xl">2. Delivery address</h2>
          {!!saved.data?.length && (
            <SelectField label="Saved addresses" value="" onChange={(e) => { const s = saved.data?.find((a) => a.id === e.target.value); if (s) { const { id: _i, is_default: _d, ...rest } = s; void _i; void _d; setAddr(rest) } }}>
              <option value="">Choose a saved address…</option>
              {saved.data.map((a) => <option key={a.id} value={a.id}>{a.label ? `${a.label} – ` : ''}{a.line1}, {a.city}</option>)}
            </SelectField>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Recipient name" autoComplete="name" value={addr.full_name} onChange={set('full_name')} error={errs.full_name} />
            <Field label="Recipient phone" autoComplete="tel" value={addr.phone} onChange={set('phone')} error={errs.phone} />
            <div className="sm:col-span-2"><Field label="Address line 1" autoComplete="address-line1" value={addr.line1} onChange={set('line1')} error={errs.line1} /></div>
            <div className="sm:col-span-2"><Field label="Address line 2 (optional)" autoComplete="address-line2" value={addr.line2 ?? ''} onChange={set('line2')} /></div>
            <Field label="City" autoComplete="address-level2" value={addr.city} onChange={set('city')} error={errs.city} />
            <Field label="State / province" autoComplete="address-level1" value={addr.state ?? ''} onChange={set('state')} />
            <Field label="Postal code" autoComplete="postal-code" value={addr.postal_code} onChange={set('postal_code')} error={errs.postal_code} />
            <SelectField label="Country" autoComplete="country" value={addr.country_code} onChange={set('country_code')} error={errs.country_code}>
              {COUNTRY_CODES.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
            </SelectField>
          </div>
          {!est.shippable && <Alert>We do not currently ship to {countryName(addr.country_code)}. <Link className="underline" to="/contact">Contact us</Link> and we will see what we can do.</Alert>}
        </section>
        <section aria-labelledby="c3" className="space-y-4">
          <h2 id="c3" className="text-2xl">3. Payment method</h2>
          <fieldset className="space-y-3">
            <legend className="sr-only">Payment method</legend>
            {cfg.data?.cod && (
              <label className={`flex gap-3 rounded-sm border p-4 ${provider === 'cod' ? 'border-burgundy-700 bg-burgundy-50' : 'border-earth-300'} ${!codOk ? 'opacity-60' : 'cursor-pointer'}`}>
                <input type="radio" name="provider" className="mt-1" disabled={!codOk} checked={provider === 'cod'} onChange={() => setProvider('cod')} />
                <span className="text-sm">
                  <span className="block font-medium">Cash on delivery{!codOk && <span className="ml-2 text-xs font-normal text-earth-500">{plan.eligible || !est.shippable ? 'Not available for this order' : `Only for orders under $${cfg.data.cod_limit_usd} / NPR ${cfg.data.cod_limit_npr.toLocaleString('en-US')}`}</span>}</span>
                  <span className="text-earth-700">Pay the courier in cash when your order arrives. Nothing is charged online.</span>
                </span>
              </label>
            )}
            {depositMode && est.shippable && (
              <Alert kind="info">
                This order is above the cash-on-delivery limit. Pay <strong>{formatMoney(plan.deposit)}</strong> online now (shipping plus {cfg.data?.deposit_pct ?? 10}% of the total). The remaining <strong>{formatMoney(plan.balanceAfterDeposit)}</strong> is paid in cash on delivery.
              </Alert>
            )}
            {PROVIDERS.map((p) => {
              const ok = available(p.id)
              return (
                <label key={p.id} className={`flex cursor-pointer gap-3 rounded-sm border p-4 ${provider === p.id ? 'border-burgundy-700 bg-burgundy-50' : 'border-earth-300'} ${!ok ? 'cursor-not-allowed opacity-60' : ''}`}>
                  <input type="radio" name="provider" className="mt-1" disabled={!ok} checked={provider === p.id} onChange={() => setProvider(p.id)} />
                  <span className="text-sm">
                    <span className="block font-medium">{p.name}{!ok && <span className="ml-2 text-xs font-normal text-earth-500">Currently unavailable</span>}</span>
                    <span className="text-earth-700">{p.blurb}</span>
                    {p.npr && ok && provider === p.id && <span className="mt-2 block rounded-sm bg-ivory-200 p-2 text-xs text-earth-900">Currency conversion: {formatMoney(onlineNow)} USD × {fx} = <strong>NPR {dueNprTotal.toLocaleString('en-US', { minimumFractionDigits: 2 })}</strong> will be charged. Your bank or wallet may add its own fees.</span>}
                  </span>
                </label>
              )
            })}
          </fieldset>
          {errs.provider && <p className="text-xs text-burgundy-600">{errs.provider}</p>}
          {cfg.data && !cfg.data.paypal && !cfg.data.esewa && !cfg.data.khalti && <Alert kind="info">Online payments are not enabled on this store yet.</Alert>}
        </section>
      </div>

      <aside className="card h-fit space-y-4 p-6 lg:sticky lg:top-28" aria-label="Order summary">
        <h2 className="text-2xl">Order summary</h2>
        <ul className="space-y-3 text-sm">
          {lines.map((l) => (
            <li key={l.variant_id} className="flex justify-between gap-3">
              <span>{l.detail?.product.name ?? 'Unavailable'} <span className="text-earth-500">× {l.quantity}</span>{l.problem && <span className="block text-xs text-burgundy-600">{l.problem}</span>}</span>
              <span>{l.detail ? formatMoney(l.detail.unit_price * l.quantity) : ''}</span>
            </li>
          ))}
        </ul>
        <div className="space-y-2 border-t border-earth-100 pt-4 text-sm">
          <label htmlFor="coupon" className="block font-medium">Coupon code</label>
          {applied ? (
            <div className="flex items-center justify-between rounded-sm bg-ivory-200 p-3">
              <span>Code <strong>{applied.code}</strong> applied</span>
              <button type="button" className="underline" onClick={() => { setApplied(null); setCouponMsg(null) }}>Remove</button>
            </div>
          ) : (
            <div className="flex gap-2">
              <input
                id="coupon" value={couponInput} onChange={(e) => setCouponInput(e.target.value)} maxLength={40} autoComplete="off"
                className="min-w-0 flex-1 rounded-sm border border-earth-300 px-3 py-2"
                placeholder="Enter code"
              />
              <button type="button" onClick={applyCoupon} disabled={couponBusy || !couponInput.trim()} className="rounded-sm border border-earth-300 px-4 py-2 disabled:opacity-50">
                {couponBusy ? 'Checking…' : 'Apply'}
              </button>
            </div>
          )}
          {couponMsg && <p className="text-xs text-burgundy-600" role="alert">{couponMsg}</p>}
        </div>
        <dl className="space-y-2 border-t border-earth-100 pt-4 text-sm">
          <div className="flex justify-between"><dt>Subtotal</dt><dd>{formatMoney(est.subtotal)}</dd></div>
          {est.discount > 0 && <div className="flex justify-between text-burgundy-700"><dt>Discount{applied ? ` (${applied.code})` : ''}</dt><dd>−{formatMoney(est.discount)}</dd></div>}
          <div className="flex justify-between"><dt>Shipping{est.rate && <span className="block text-xs text-earth-500">{est.rate.name}{est.rate.est_days_min ? `, ${est.rate.est_days_min}–${est.rate.est_days_max} days` : ''}</span>}</dt><dd>{est.shippable ? (est.shipping === 0 ? 'Free' : formatMoney(est.shipping)) : '—'}</dd></div>
          <div className="flex justify-between"><dt>Tax{est.taxLabel ? ` (${est.taxLabel})` : ''}</dt><dd>{formatMoney(est.tax)}</dd></div>
          <div className="flex justify-between border-t border-earth-100 pt-3 font-serif text-xl"><dt>Total (USD)</dt><dd>{formatMoney(est.total)}</dd></div>
        </dl>
        <p className="text-xs text-earth-500">Final amounts are confirmed by our server when you place the order. Import duties or local taxes in your country may apply on delivery.</p>
        <label className="flex items-start gap-2 text-xs"><input type="checkbox" className="mt-0.5" checked={agree} onChange={(e) => setAgree(e.target.checked)} /> <span>I have reviewed the totals above and accept the <Link className="underline" to="/terms">Terms</Link>, <Link className="underline" to="/shipping-policy">Shipping</Link> and <Link className="underline" to="/refund-policy">Refund</Link> policies.</span></label>
        {errs.agree && <p className="text-xs text-burgundy-600">{errs.agree}</p>}
        {msg && <Alert>{msg}</Alert>}
        <button className="btn-primary w-full" disabled={busy || blocking || !est.shippable}>
          {busy ? (provider === 'cod' ? 'Placing order…' : 'Redirecting to payment…')
            : provider === 'cod' ? 'Place order (pay on delivery)'
            : provider && depositMode ? `Pay deposit ${formatMoney(plan.deposit)} now`
            : `Pay ${formatMoney(est.total)}`}
        </button>
        {blocking && <p className="text-xs text-burgundy-600">Some items need attention. <Link className="underline" to="/cart">Review cart</Link></p>}
      </aside>
    </form>
  )
}
