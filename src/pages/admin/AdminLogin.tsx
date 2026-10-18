import { useState, type FormEvent } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'
import { loginSchema, fieldErrors } from '@/lib/schemas'
import { friendlyError, supabase } from '@/lib/supabase'
import { Alert, Field } from '@/components/ui'

/** Separate admin entry point. The role is verified by the database (is_admin()), never by this page. */
export default function AdminLogin() {
  const { signIn, signOut, isAdmin, user, loading } = useAuth(); const nav = useNavigate()
  const [f, setF] = useState({ identifier: '', password: '' })
  const [errs, setErrs] = useState<Record<string, string>>({}); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  if (!loading && user && isAdmin) return <Navigate to="/admin" replace />
  async function submit(e: FormEvent) {
    e.preventDefault(); setMsg(null)
    const p = loginSchema.safeParse(f)
    if (!p.success) return setErrs(fieldErrors(p.error))
    setErrs({}); setBusy(true)
    try {
      await signIn(p.data.identifier, p.data.password)
      const { data, error } = await supabase.rpc('is_admin')
      if (error || data !== true) { await signOut(); throw new Error('This account does not have administrator access.') }
      nav('/admin', { replace: true })
    } catch (err) { setMsg(friendlyError(err)) } finally { setBusy(false) }
  }
  return (
    <div className="flex min-h-screen items-center justify-center bg-burgundy-900 px-4">
      <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-8" noValidate>
        <h1 className="text-center text-3xl">Admin sign in</h1>
        <p className="text-center text-xs uppercase tracking-[0.2em] text-earth-500">Nepali HartBazaar</p>
        <Field label="Email or phone" autoComplete="username" value={f.identifier} onChange={(e) => setF({ ...f, identifier: e.target.value })} error={errs.identifier} />
        <Field label="Password" type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} error={errs.password} />
        {msg && <Alert>{msg}</Alert>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </div>
  )
}
