import { createBrowserRouter } from 'react-router-dom'
import { Layout } from './components/layout/Layout'
import { RequireAdmin, RequireAuth } from './components/layout/Guards'
import Home from './pages/Home'
import Shop from './pages/Shop'
import Product from './pages/Product'
import Cart from './pages/Cart'
import Checkout from './pages/Checkout'
import PaymentReturn from './pages/PaymentReturn'
import { ForgotPassword, Login, Register, ResetPassword, VerifyOtp } from './pages/Auth'
import { About, Contact, Privacy, RefundPolicy, ShippingPolicy, Terms } from './pages/Static'
import Account from './pages/account/Account'
import Orders from './pages/account/Orders'
import OrderDetail from './pages/account/OrderDetail'
import Wishlist from './pages/account/Wishlist'
import { AdminLayout } from './pages/admin/AdminLayout'
import AdminLogin from './pages/admin/AdminLogin'
import Dashboard from './pages/admin/Dashboard'
import AdminOrders from './pages/admin/Orders'
import OrderAdmin from './pages/admin/OrderAdmin'
import { Customers, Requests, Reviews, Transactions } from './pages/admin/Lists'
import Settings from './pages/admin/Settings'
import { ProductEditor, ProductList } from './pages/admin/Products'
import Coupons from './pages/admin/Coupons'
import { NotFound } from './pages/NotFound'

export const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <Home /> },
      { path: '/shop', element: <Shop /> },
      { path: '/category/:slug', element: <Shop mode="category" /> },
      { path: '/search', element: <Shop mode="search" /> },
      { path: '/product/:slug', element: <Product /> },
      { path: '/cart', element: <Cart /> },
      { path: '/login', element: <Login /> },
      { path: '/register', element: <Register /> },
      { path: '/verify', element: <VerifyOtp /> },
      { path: '/forgot-password', element: <ForgotPassword /> },
      { path: '/reset-password', element: <ResetPassword /> },
      { path: '/about', element: <About /> },
      { path: '/contact', element: <Contact /> },
      { path: '/shipping-policy', element: <ShippingPolicy /> },
      { path: '/refund-policy', element: <RefundPolicy /> },
      { path: '/privacy', element: <Privacy /> },
      { path: '/terms', element: <Terms /> },
      // Provider redirects land here; the page re-verifies with the server and never trusts the URL.
      { path: '/payment/return/:provider/:orderId', element: <PaymentReturn /> },
      { path: '/payment/return/:provider/:orderId/cancelled', element: <PaymentReturn cancelled /> },
      {
        element: <RequireAuth />,
        children: [
          { path: '/checkout', element: <Checkout /> },
          { path: '/account', element: <Account /> },
          { path: '/orders', element: <Orders /> },
          { path: '/orders/:id', element: <OrderDetail /> },
          { path: '/wishlist', element: <Wishlist /> },
        ],
      },
      { path: '*', element: <NotFound /> },
    ],
  },
  // Admin lives outside the storefront layout. The guard is UX only; RLS and server functions enforce access.
  { path: '/admin/login', element: <AdminLogin /> },
  {
    element: <RequireAdmin />,
    children: [
      {
        element: <AdminLayout />,
        children: [
          { path: '/admin', element: <Dashboard /> },
          { path: '/admin/orders', element: <AdminOrders /> },
          { path: '/admin/orders/:id', element: <OrderAdmin /> },
          { path: '/admin/requests', element: <Requests /> },
          { path: '/admin/products', element: <ProductList /> },
          { path: '/admin/products/new', element: <ProductEditor /> },
          { path: '/admin/products/:id', element: <ProductEditor /> },
          { path: '/admin/customers', element: <Customers /> },
          { path: '/admin/reviews', element: <Reviews /> },
          { path: '/admin/coupons', element: <Coupons /> },
          { path: '/admin/transactions', element: <Transactions /> },
          { path: '/admin/settings', element: <Settings /> },
        ],
      },
    ],
  },
])
