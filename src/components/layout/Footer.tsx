import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Logo } from './Header'
import { newsletterSchema } from '@/lib/schemas'
import { subscribeNewsletter } from '@/lib/api'

export function NewsletterForm({ dark = false }: { dark?: boolean }) {
  const [email, setEmail] = useState('')
  const [state, setState] = useState<{ kind: 'idle' | 'busy' | 'ok' | 'err'; msg?: string }>({ kind: 'idle' })
  async function submit(e: FormEvent) {
    e.preventDefault()
    const parsed = newsletterSchema.safeParse({ email })
    if (!parsed.success) return setState({ kind: 'err', msg: parsed.error.issues[0].message })
    setState({ kind: 'busy' })
    try { await subscribeNewsletter(parsed.data.email); setEmail(''); setState({ kind: 'ok', msg: 'Thank you! You are subscribed.' }) }
    catch (err) { setState({ kind: 'err', msg: err instanceof Error ? err.message : 'Please try again.' }) }
  }
  return (
    <form onSubmit={submit} noValidate>
      <label htmlFor={dark ? 'nl-d' : 'nl'} className="sr-only">Email address</label>
      <div className="flex gap-2">
        <input id={dark ? 'nl-d' : 'nl'} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Your email address" className="input" autoComplete="email" />
        <button className="btn-gold shrink-0" disabled={state.kind === 'busy'}>{state.kind === 'busy' ? 'Joining…' : 'Subscribe'}</button>
      </div>
      <p role="status" className={`mt-2 text-xs ${state.kind === 'err' ? 'text-gold-300' : 'text-ivory-200'}`}>{state.msg}</p>
    </form>
  )
}

export function Footer() {
  const col = 'space-y-2 text-sm text-ivory-200'
  const a = 'hover:text-gold-300'
  return (
    <footer className="mt-24 bg-burgundy-900 text-ivory-100">
      <div className="container-page grid gap-10 py-14 md:grid-cols-4">
        <div className="space-y-4 md:col-span-1">
          <Logo light />
          <p className="text-sm text-ivory-200">Authentic handmade crafts from Nepal's artisans, shipped worldwide.</p>
        </div>
        <div><h3 className="mb-3 font-serif text-lg text-gold-300">Shop</h3><ul className={col}>
          <li><Link className={a} to="/shop">All products</Link></li><li><Link className={a} to="/category/pashmina-textiles">Pashmina & Textiles</Link></li>
          <li><Link className={a} to="/category/jewelry">Jewelry</Link></li><li><Link className={a} to="/category/pottery-ceramics">Pottery</Link></li></ul></div>
        <div><h3 className="mb-3 font-serif text-lg text-gold-300">Help</h3><ul className={col}>
          <li><Link className={a} to="/contact">Contact</Link></li><li><Link className={a} to="/shipping-policy">Shipping policy</Link></li>
          <li><Link className={a} to="/refund-policy">Refunds & exchanges</Link></li><li><Link className={a} to="/orders">Track an order</Link></li></ul></div>
        <div><h3 className="mb-3 font-serif text-lg text-gold-300">Stay in touch</h3><p className="mb-3 text-sm text-ivory-200">New arrivals and artisan stories, a few times a year.</p><NewsletterForm dark /></div>
      </div>
      <div className="border-t border-burgundy-800 py-5">
        <div className="container-page flex flex-col items-center justify-between gap-2 text-xs text-ivory-200 sm:flex-row">
          <p>© {new Date().getFullYear()} Nepali HartBazaar. All prices in USD.</p>
          <p className="flex gap-4"><Link className={a} to="/privacy">Privacy</Link><Link className={a} to="/terms">Terms</Link><Link className={a} to="/about">About</Link></p>
        </div>
      </div>
    </footer>
  )
}
