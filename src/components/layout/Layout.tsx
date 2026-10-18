import { Outlet, ScrollRestoration } from 'react-router-dom'
import { Header } from './Header'
import { Footer } from './Footer'
import { isSupabaseConfigured } from '@/lib/env'

export function Layout() {
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-white focus:p-2">Skip to content</a>
      <Header />
      {!isSupabaseConfigured && (
        <div role="alert" className="bg-gold-300/40 px-4 py-2 text-center text-xs text-earth-900">
          Backend not configured: set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> (see README). Product data will not load.
        </div>
      )}
      <main id="main"><Outlet /></main>
      <Footer />
      <ScrollRestoration />
    </>
  )
}
