import { useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { fetchPublicSettings, fetchShippingAndTax, sendContactMessage } from '@/lib/api'
import { contactSchema, fieldErrors } from '@/lib/schemas'
import { countryName, formatMoney } from '@/lib/format'
import { friendlyError } from '@/lib/supabase'
import { useAsync } from '@/lib/useAsync'
import { Alert, ErrorState, Field, Spinner, TextArea } from '@/components/ui'

function Page({ title, eyebrow, children, draft = false }: { title: string; eyebrow?: string; children: ReactNode; draft?: boolean }) {
  return (
    <div className="container-page max-w-3xl py-16">
      {eyebrow && <p className="eyebrow text-center">{eyebrow}</p>}
      <h1 className="mt-2 text-center text-5xl">{title}</h1>
      <div className="ornament my-6" />
      {draft && <div className="mb-8"><Alert kind="info">This is template text provided with the starter store. Have it reviewed by a qualified lawyer and adapt it to your business and the countries you sell to before launch.</Alert></div>}
      <div className="space-y-5 text-earth-900 [&_h2]:mt-8 [&_h2]:text-2xl [&_li]:ml-5 [&_li]:list-disc [&_p]:leading-relaxed [&_a]:underline">{children}</div>
    </div>
  )
}

export function About() {
  return (
    <Page title="Our story" eyebrow="About Nepali HartBazaar">
      <p>Nepali HartBazaar brings handmade crafts from Nepal to homes around the world. Each piece begins with an artisan: a weaver in Palpa, a potter in Bhaktapur, a metalsmith in Patan, a carver in the Kathmandu Valley.</p>
      <h2>Crafted in Nepal. Cherished Worldwide.</h2>
      <p>We work with makers directly so that the story, the skill and the fair share of every sale stay with the people who made it. Because everything is handmade, small variations in colour, texture and size are part of each piece's character.</p>
      <h2>What we promise</h2>
      <ul><li>Honest descriptions and photographs of what you will receive.</li><li>Clear prices in US dollars, with shipping and taxes shown before you pay.</li><li>Careful packing and tracked delivery.</li><li>A fair, clearly written <Link to="/refund-policy">refund and exchange policy</Link>.</li></ul>
      <p className="pt-4"><Link className="btn-primary no-underline" to="/shop">Explore the collection</Link></p>
    </Page>
  )
}

export function Contact() {
  const settings = useAsync(fetchPublicSettings, [])
  const [f, setF] = useState({ name: '', email: '', subject: '', message: '' })
  const [errs, setErrs] = useState<Record<string, string>>({}); const [msg, setMsg] = useState<string | null>(null); const [done, setDone] = useState(false); const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault(); setMsg(null)
    const p = contactSchema.safeParse(f)
    if (!p.success) return setErrs(fieldErrors(p.error))
    setErrs({}); setBusy(true)
    try { await sendContactMessage(p.data); setDone(true) } catch (err) { setMsg(friendlyError(err)) } finally { setBusy(false) }
  }
  return (
    <Page title="Contact us" eyebrow="We are here to help">
      <p>Questions about an order, a product or shipping? Send us a message{settings.data?.supportEmail ? <> or write to <a href={`mailto:${settings.data.supportEmail}`}>{settings.data.supportEmail}</a></> : null}. Please include your order number if you have one.</p>
      {done ? <Alert kind="success">Thank you. Your message has been sent and we will reply by email.</Alert> : (
        <form onSubmit={submit} className="card space-y-4 p-6" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} error={errs.name} autoComplete="name" />
            <Field label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} error={errs.email} autoComplete="email" />
          </div>
          <Field label="Subject (optional)" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} error={errs.subject} />
          <TextArea label="Message" value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} error={errs.message} />
          {msg && <Alert>{msg}</Alert>}
          <button className="btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Send message'}</button>
        </form>
      )}
    </Page>
  )
}

export function ShippingPolicy() {
  const { data, loading, error, reload } = useAsync(fetchShippingAndTax, [])
  return (
    <Page title="Shipping policy" eyebrow="Delivery">
      <p>We ship worldwide with tracked delivery. Shipping is calculated from your delivery country and the number of items, and is always shown at checkout before you pay. All prices are in US dollars.</p>
      <h2>Current shipping rates</h2>
      {loading ? <Spinner label="Loading rates" /> : error ? <ErrorState message={error} onRetry={reload} /> : !data?.rates.length ? <p>Shipping rates have not been configured yet.</p> : (
        <div className="overflow-x-auto"><table className="w-full border-collapse text-left text-sm">
          <thead><tr className="border-b border-earth-300"><th className="py-2 pr-4">Service</th><th className="pr-4">Where</th><th className="pr-4">First item</th><th className="pr-4">Each extra</th><th className="pr-4">Free over</th><th>Est. days</th></tr></thead>
          <tbody>{data.rates.map((r) => (
            <tr key={r.id} className="border-b border-earth-100 align-top">
              <td className="py-2 pr-4">{r.name}</td>
              <td className="pr-4">{r.country_codes.length ? r.country_codes.map(countryName).join(', ') : 'Everywhere else'}</td>
              <td className="pr-4">{formatMoney(r.base_price)}</td><td className="pr-4">{formatMoney(r.per_additional_item)}</td>
              <td className="pr-4">{r.free_over !== null ? formatMoney(r.free_over) : '—'}</td><td>{r.est_days_min ? `${r.est_days_min}–${r.est_days_max}` : '—'}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      <h2>Taxes and duties</h2>
      <p>Where we are required to collect sales tax or VAT it is shown separately at checkout. Import duties and local taxes charged by your country on arrival are not included and are the buyer's responsibility.</p>
      <h2>Processing and tracking</h2>
      <p>Orders are prepared after payment is confirmed. When your order ships you will receive an email with the carrier and tracking number, and the same details appear on your <Link to="/orders">order page</Link>.</p>
    </Page>
  )
}

export function RefundPolicy() {
  const { data, loading, error, reload } = useAsync(fetchPublicSettings, [])
  const p = data?.refundPolicy
  return (
    <Page title="Refund & exchange policy" eyebrow="Fair and clear">
      {loading ? <Spinner label="Loading policy" /> : error || !p ? <ErrorState message={error ?? 'Policy unavailable'} onRetry={reload} /> : (
        <>
          <h2>Before your order ships</h2>
          <p>Eligible cancellations receive a refund of <strong>{p.pre_shipping_refund_pct}%</strong> of the order total.</p>
          <h2>After your order ships</h2>
          <p>If you cancel after shipping, a fee of <strong>{p.post_shipping_fee_pct}%</strong> of the order total is deducted and the remaining <strong>{100 - p.post_shipping_fee_pct}%</strong> is refunded, subject to review.</p>
          <h2>Incorrect or damaged items</h2>
          <p>If you received the wrong item or it arrived damaged, request an exchange within <strong>{p.exchange_window_days} days</strong> of delivery. Photos help us resolve it quickly.</p>
          {p.exclude_used_products && <><h2>Used products</h2><p>Products that have been used are not eligible for a refund.</p></>}
          <h2>How refunds are paid</h2>
          <p>Refunds go back to the original payment method through the payment provider. A refund is shown as complete only after the provider confirms it. Timing depends on your bank or wallet.</p>
          <h2>Your legal rights</h2>
          <p>These are our store rules. They do not limit any mandatory consumer rights you have under the law of your country, and where the law gives you stronger rights, those apply.</p>
          <p>Ready to start a request? Open the order in <Link to="/orders">your orders</Link>.</p>
        </>
      )}
    </Page>
  )
}

export function Privacy() {
  return (
    <Page title="Privacy policy" eyebrow="Your data" draft>
      <h2>What we collect</h2>
      <p>Account details (name, email, phone), delivery addresses, order history, wishlist and messages you send us. Payments are processed by PayPal, eSewa or Khalti; we do not store card numbers or wallet credentials.</p>
      <h2>How we use it</h2>
      <ul><li>To process and deliver orders and send order and shipping notifications.</li><li>To verify your account with a one-time code sent by email or SMS.</li><li>To prevent fraud and keep the store secure.</li><li>To send news about new crafts only if you opted in; you can opt out at any time.</li></ul>
      <h2>Who we share it with</h2>
      <p>Service providers who help us run the store (hosting, payments, email and SMS delivery, shipping carriers), only as needed to provide those services, and where required by law.</p>
      <h2>Your choices</h2>
      <p>You can view and edit your details in <Link to="/account">your account</Link>, and ask us to export or delete your data via the <Link to="/contact">contact page</Link>, subject to records we must keep for legal and tax reasons.</p>
    </Page>
  )
}

export function Terms() {
  return (
    <Page title="Terms of service" eyebrow="The small print" draft>
      <h2>Orders and prices</h2>
      <p>Prices are shown in US dollars. An order is confirmed only after your payment is verified with the payment provider. Items are reserved for a short time while you pay.</p>
      <h2>Handmade products</h2>
      <p>Every piece is handmade; slight variations are normal and are not defects. Sample products shown during setup are labelled as samples and are not for sale.</p>
      <h2>Shipping, returns and refunds</h2>
      <p>See our <Link to="/shipping-policy">shipping policy</Link> and <Link to="/refund-policy">refund and exchange policy</Link>. Nothing in these terms limits your statutory rights.</p>
      <h2>Accounts</h2>
      <p>Keep your password confidential. You are responsible for activity on your account. We may suspend accounts used for fraud or abuse.</p>
      <h2>Liability and governing law</h2>
      <p>To the extent permitted by law our liability is limited to the amount you paid for the affected order. The governing law and venue should be completed by the store owner with legal advice.</p>
    </Page>
  )
}
