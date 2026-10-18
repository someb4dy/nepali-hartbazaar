import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { useCart } from '@/context/CartContext'
import { useAsync } from '@/lib/useAsync'
import { fetchCategories, fetchProducts, type ProductCardData } from '@/lib/api'
import { Price } from '@/components/ui'

export function Logo({ light = false }: { light?: boolean }) {
  return (
    <Link to="/" className="flex shrink-0 items-center gap-2.5" aria-label="Nepali HartBazaar home">
      <svg viewBox="0 0 64 64" className="h-9 w-9" aria-hidden><rect width="64" height="64" rx="12" fill={light ? '#d6b36a' : '#641c2a'} /><path d="M32 12 50 46H14Z" fill="none" stroke={light ? '#33261a' : '#d6b36a'} strokeWidth="3" /><circle cx="32" cy="36" r="5" fill={light ? '#33261a' : '#d6b36a'} /></svg>
      <span className={`whitespace-nowrap font-serif text-xl font-semibold sm:text-2xl tracking-tight ${light ? 'text-ivory-50' : 'text-burgundy-800'}`}>Nepali HartBazaar</span>
    </Link>
  )
}

/** Search box with live product suggestions. Used twice (desktop and mobile); only one is visible at a time. */
function SearchBox({ onDone }: { onDone?: () => void }) {
  const nav = useNavigate()
  const uid = useId()
  const boxRef = useRef<HTMLDivElement>(null)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<ProductCardData[]>([])
  const term = q.trim()

  useEffect(() => {
    if (term.length < 2) { setItems([]); return }
    let alive = true
    const t = window.setTimeout(() => {
      fetchProducts({ q: term, pageSize: 6 })
        .then((r) => { if (alive) setItems(r.items) })
        .catch(() => { if (alive) setItems([]) })
    }, 250)
    return () => { alive = false; window.clearTimeout(t) }
  }, [term])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!boxRef.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!term) return
    setOpen(false)
    nav(`/search?q=${encodeURIComponent(term)}`)
    onDone?.()
  }

  const listId = `${uid}-suggest`
  return (
    <div ref={boxRef} className="relative w-full">
      <form role="search" onSubmit={submit} className="flex">
        <label htmlFor={`${uid}-q`} className="sr-only">Search products</label>
        <input
          id={`${uid}-q`}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false) }}
          placeholder="Search pashmina, silver, pottery…"
          autoComplete="off"
          role="combobox"
          aria-expanded={open && term.length >= 2}
          aria-controls={listId}
          aria-autocomplete="list"
          className="min-w-0 flex-1 rounded-l-sm border border-r-0 border-earth-300 bg-white px-4 py-2.5 text-sm placeholder:text-earth-300 focus:border-burgundy-600"
        />
        <button className="shrink-0 rounded-r-sm bg-gold-400 px-5 text-sm font-medium text-earth-900 hover:bg-gold-500">Search</button>
      </form>
      {open && term.length >= 2 && (
        <div id={listId} className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-sm border border-earth-100 bg-white shadow-card">
          {items.length ? (
            <ul className="divide-y divide-earth-100">
              {items.map((p) => (
                <li key={p.id}>
                  <Link
                    to={`/product/${p.slug}`}
                    onClick={() => { setOpen(false); onDone?.() }}
                    className="flex items-center gap-3 px-3 py-2 text-sm hover:bg-ivory-100"
                  >
                    {p.image_url ? <img src={p.image_url} alt="" className="h-10 w-10 shrink-0 rounded-sm object-cover" /> : <span className="h-10 w-10 shrink-0 rounded-sm bg-ivory-200" aria-hidden />}
                    <span className="flex-1 truncate text-earth-900">{p.name}</span>
                    <Price amount={p.min_price} className="shrink-0 text-xs text-earth-700" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-3 py-3 text-sm text-earth-500">No matches yet. Press Search to look again.</p>
          )}
          <Link
            to={`/search?q=${encodeURIComponent(term)}`}
            onClick={() => { setOpen(false); onDone?.() }}
            className="block border-t border-earth-100 px-3 py-2.5 text-sm text-burgundy-700 hover:bg-ivory-100"
          >
            See all results for “{term}”
          </Link>
        </div>
      )}
    </div>
  )
}

/** Account dropdown for signed-in customers; a plain "Sign in" link otherwise. */
function AccountMenu() {
  const { user, signOut } = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => { setOpen(false) }, [loc.pathname])
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  if (!user) {
    return <Link to="/login" className="hidden whitespace-nowrap rounded-sm px-2 py-1 text-sm text-earth-700 hover:text-burgundy-700 md:block">Sign in</Link>
  }
  const firstName = String(user.user_metadata?.full_name ?? '').trim().split(' ')[0]
  const item = 'block w-full px-4 py-2 text-left text-sm text-earth-900 hover:bg-ivory-100'
  return (
    <div ref={ref} className="relative hidden md:block">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="rounded-sm px-2 py-1 text-left text-earth-700 hover:text-burgundy-700"
      >
        <span className="block text-[11px] leading-none text-earth-500">Hello{firstName ? `, ${firstName}` : ''}</span>
        <span className="text-sm font-medium">Account ▾</span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-56 overflow-hidden rounded-sm border border-earth-100 bg-white py-1 shadow-card">
          <Link role="menuitem" to="/account" className={item}>My account</Link>
          <Link role="menuitem" to="/orders" className={item}>My orders</Link>
          <Link role="menuitem" to="/wishlist" className={item}>Wishlist</Link>
          <div className="my-1 border-t border-earth-100" />
          <button role="menuitem" className={item} onClick={() => void signOut().then(() => nav('/'))}>Sign out</button>
        </div>
      )}
    </div>
  )
}

export function Header() {
  const { user, signOut } = useAuth()
  const { count } = useCart()
  const [open, setOpen] = useState(false)
  const cats = useAsync(fetchCategories, [])
  const link = ({ isActive }: { isActive: boolean }) => `shrink-0 text-sm transition hover:text-burgundy-700 ${isActive ? 'text-burgundy-700' : 'text-earth-700'}`

  return (
    <header className="sticky top-0 z-40 border-b border-earth-100 bg-ivory-50/95 backdrop-blur">
      <div className="bg-burgundy-800 py-1.5 text-center text-xs tracking-wider text-ivory-100">Crafted in Nepal. Cherished Worldwide. · Tracked worldwide shipping</div>

      <div className="container-page flex h-16 items-center gap-3 sm:gap-5">
        <button className="shrink-0 lg:hidden" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Toggle menu">
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8"><path d={open ? 'M5 5l14 14M19 5L5 19' : 'M4 7h16M4 12h16M4 17h16'} /></svg>
        </button>
        <Logo />
        <div className="hidden min-w-0 flex-1 md:block"><SearchBox /></div>
        <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-3">
          <AccountMenu />
          {!user && <Link to="/login" className="px-2 text-sm text-earth-700 hover:text-burgundy-700 md:hidden">Sign in</Link>}
          <Link to="/wishlist" aria-label="Wishlist" className="hidden p-2 text-earth-700 hover:text-burgundy-700 sm:block">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M12 21s-7-4.6-9.3-9A5.3 5.3 0 0 1 12 6.5 5.3 5.3 0 0 1 21.3 12C19 16.4 12 21 12 21Z" /></svg>
          </Link>
          <Link to="/cart" aria-label={`Cart, ${count} items`} className="relative p-2 text-earth-700 hover:text-burgundy-700">
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M5 8h14l-1.2 11H6.2L5 8Zm4 0V6a3 3 0 0 1 6 0v2" /></svg>
            {count > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-burgundy-700 px-1 text-[10px] font-semibold text-ivory-50">{count}</span>}
          </Link>
        </div>
      </div>

      <div className="container-page pb-3 md:hidden"><SearchBox onDone={() => setOpen(false)} /></div>

      <nav className="hidden border-t border-earth-100 bg-white lg:block" aria-label="Categories">
        <div className="container-page flex h-11 items-center gap-7 overflow-x-auto whitespace-nowrap">
          <NavLink to="/shop" className={link}>All products</NavLink>
          {(cats.data ?? []).map((c) => <NavLink key={c.id} to={`/category/${c.slug}`} className={link}>{c.name}</NavLink>)}
          <NavLink to="/about" className={link}>Our Story</NavLink>
        </div>
      </nav>

      {open && (
        <nav className="border-t border-earth-100 bg-ivory-50 lg:hidden" aria-label="Mobile">
          <ul className="container-page space-y-1 py-3" onClick={() => setOpen(false)}>
            <li><Link className="block py-2" to="/shop">All products</Link></li>
            {(cats.data ?? []).map((c) => <li key={c.id}><Link className="block py-2 text-earth-700" to={`/category/${c.slug}`}>{c.name}</Link></li>)}
            <li><Link className="block py-2" to="/about">Our Story</Link></li>
            <li><Link className="block py-2" to="/cart">Cart</Link></li>
            <li><Link className="block py-2" to="/wishlist">Wishlist</Link></li>
            {user && <li><Link className="block py-2" to="/orders">My orders</Link></li>}
            {user && <li><Link className="block py-2" to="/account">My account</Link></li>}
            {user && <li><button className="py-2 text-earth-700" onClick={() => void signOut()}>Sign out</button></li>}
          </ul>
        </nav>
      )}
    </header>
  )
}
