import { matchRoutes } from 'react-router-dom'
import { router } from './router'

const resolve = (path: string) => matchRoutes(router.routes, path)
const lastPath = (path: string) => resolve(path)?.at(-1)?.route.path

describe('router', () => {
  // Every in-app link target used across the UI must map to a page, never to the 404 catch-all.
  const linked = [
    '/', '/shop', '/category/jewelry', '/search', '/product/some-slug', '/cart', '/checkout', '/login', '/register',
    '/verify', '/forgot-password', '/reset-password', '/about', '/contact', '/shipping-policy', '/refund-policy',
    '/privacy', '/terms', '/account', '/orders', '/orders/abc', '/wishlist',
    '/payment/return/paypal/abc', '/payment/return/khalti/abc/cancelled',
    '/admin/login', '/admin', '/admin/orders', '/admin/orders/abc', '/admin/requests', '/admin/products',
    '/admin/products/new', '/admin/products/abc', '/admin/customers', '/admin/reviews', '/admin/coupons', '/admin/transactions', '/admin/settings',
  ]
  it.each(linked)('%s resolves to a page', (p) => {
    expect(resolve(p), p).not.toBeNull()
    expect(lastPath(p), p).not.toBe('*')
  })

  it('unknown paths fall through to the 404 route', () => {
    expect(lastPath('/definitely-not-a-page')).toBe('*')
  })

  it('customer-only pages are nested under the auth guard, admin pages under the admin guard', () => {
    for (const p of ['/checkout', '/account', '/orders', '/orders/x', '/wishlist']) {
      expect(resolve(p)!.length, p).toBeGreaterThanOrEqual(3) // layout > guard > page
    }
    for (const p of ['/admin', '/admin/orders', '/admin/products/new', '/admin/settings']) {
      expect(resolve(p)!.length, p).toBeGreaterThanOrEqual(3) // guard > admin layout > page
    }
    expect(resolve('/admin/login')!.length).toBe(1) // login itself is not guarded
  })
})
