import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { Spinner } from '@/components/ui'

/** UX-level route guard. Real authorisation is enforced by RLS and server functions. */
export function RequireAuth() {
  const { user, loading } = useAuth()
  const loc = useLocation()
  if (loading) return <Spinner />
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname + loc.search }} />
  return <Outlet />
}
export function RequireAdmin() {
  const { user, isAdmin, loading } = useAuth()
  if (loading) return <Spinner />
  if (!user || !isAdmin) return <Navigate to="/admin/login" replace />
  return <Outlet />
}
