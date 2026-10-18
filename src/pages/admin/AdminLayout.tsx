import { useEffect } from 'react'
import { NavLink, Outlet, Link } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import type { ReactNode } from 'react'

const NAV: [string, string][] = [
  ['/admin', 'Dashboard'], ['/admin/orders', 'Orders'], ['/admin/requests', 'Requests'], ['/admin/products', 'Products'],
  ['/admin/customers', 'Customers'], ['/admin/reviews', 'Reviews'], ['/admin/coupons', 'Coupons'], ['/admin/transactions', 'Transactions'], ['/admin/settings', 'Settings'],
]

export function AdminLayout() {
  const { signOut, user } = useAuth()
  useEffect(() => { // keep the admin area out of search indexes
    const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex,nofollow'; document.head.appendChild(m)
    return () => { m.remove() }
  }, [])
  return (
    <div className="min-h-screen bg-ivory-100 lg:flex">
      <aside className="border-b border-earth-100 bg-burgundy-900 text-ivory-50 lg:min-h-screen lg:w-60 lg:border-b-0">
        <div className="flex items-center justify-between px-5 py-4 lg:block">
          <Link to="/admin" className="font-serif text-2xl text-gold-300">HartBazaar <span className="block text-xs font-sans uppercase tracking-[0.2em] text-ivory-200">Admin</span></Link>
        </div>
        <nav aria-label="Admin" className="flex gap-1 overflow-x-auto px-3 pb-3 lg:block lg:space-y-1 lg:pb-0">
          {NAV.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/admin'} className={({ isActive }) => `block whitespace-nowrap rounded-sm px-3 py-2 text-sm ${isActive ? 'bg-burgundy-700 text-white' : 'text-ivory-200 hover:bg-burgundy-800'}`}>{label}</NavLink>
          ))}
        </nav>
        <div className="hidden px-5 py-6 text-xs text-ivory-200 lg:block">
          <p className="truncate">{user?.email ?? user?.phone}</p>
          <Link className="mt-2 block underline" to="/">View storefront</Link>
          <button className="mt-2 underline" onClick={() => void signOut()}>Sign out</button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 p-4 sm:p-8"><Outlet /></main>
    </div>
  )
}

export function AdminHeading({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-center justify-between gap-3"><h1 className="text-4xl">{title}</h1><div className="flex gap-2">{children}</div></div>
}
