import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Alert, Field } from '@/components/ui'
import { useAuth } from '@/context/AuthContext'
import { fieldErrors, identifierKind, loginSchema, otpSchema, passwordSchema, registerSchema, identifierSchema } from '@/lib/schemas'
import { friendlyError } from '@/lib/supabase'

function Shell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="container-page flex justify-center py-16">
      <div className="card w-full max-w-md p-8">
        <h1 className="text-center text-3xl">{title}</h1>
        {subtitle && <p className="mt-2 text-center text-sm text-earth-700">{subtitle}</p>}
        <div className="ornament my-5" />
        {children}
      </div>
    </div>
  )
}
const fromState = (s: unknown): string => (s && typeof s === 'object' && 'from' in s && typeof (s as { from: unknown }).from === 'string' && (s as { from: string }).from.startsWith('/') ? (s as { from: string }).from : '/account')

export function Login() {
  const { signIn } = useAuth(); const nav = useNavigate(); const loc = useLocation()
  const [f, setF] = useState({ identifier: '', password: '' })
  const [errs, setErrs] = useState<Record<string, string>>({}); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault(); setMsg(null)
    const parsed = loginSchema.safeParse(f)
    if (!parsed.success) return setErrs(fieldErrors(parsed.error))
    setErrs({}); setBusy(true)
    try { await signIn(parsed.data.identifier, parsed.data.password); nav(fromState(loc.state), { replace: true }) }
    catch (err) {
      const m = friendlyError(err)
      if (m.includes('verify')) nav('/verify', { state: { identifier: parsed.data.identifier } })
      setMsg(m)
    } finally { setBusy(false) }
  }
  return (
    <Shell title="Welcome back" subtitle="Sign in with your email or phone number.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Email or phone" autoComplete="username" value={f.identifier} onChange={(e) => setF({ ...f, identifier: e.target.value })} error={errs.identifier} placeholder="you@example.com or +9779812345678" />
        <Field label="Password" type="password" autoComplete="current-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} error={errs.password} />
        {msg && <Alert>{msg}</Alert>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <div className="flex justify-between text-sm"><Link className="underline" to="/forgot-password">Forgot password?</Link><Link className="underline" to="/register">Create account</Link></div>
      </form>
    </Shell>
  )
}

export function Register() {
  const { signUp } = useAuth(); const nav = useNavigate()
  const [f, setF] = useState({ full_name: '', identifier: '', password: '', confirm: '', accept_terms: false })
  const [errs, setErrs] = useState<Record<string, string>>({}); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault(); setMsg(null)
    const parsed = registerSchema.safeParse(f)
    if (!parsed.success) return setErrs(fieldErrors(parsed.error))
    setErrs({}); setBusy(true)
    try { await signUp(parsed.data.identifier, parsed.data.password, parsed.data.full_name); nav('/verify', { state: { identifier: parsed.data.identifier } }) }
    catch (err) { setMsg(friendlyError(err)) } finally { setBusy(false) }
  }
  return (
    <Shell title="Create your account" subtitle="We will send a verification code to confirm it is you.">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="Full name" autoComplete="name" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} error={errs.full_name} />
        <Field label="Email or phone" autoComplete="username" value={f.identifier} onChange={(e) => setF({ ...f, identifier: e.target.value })} error={errs.identifier} hint="Phone numbers must include the country code, e.g. +9779812345678" />
        <Field label="Password" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} error={errs.password} hint="At least 10 characters with upper case, lower case and a number" />
        <Field label="Confirm password" type="password" autoComplete="new-password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} error={errs.confirm} />
        <div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={f.accept_terms} onChange={(e) => setF({ ...f, accept_terms: e.target.checked })} /> <span>I agree to the <Link className="underline" to="/terms">Terms</Link> and <Link className="underline" to="/privacy">Privacy Policy</Link>.</span></label>
          {errs.accept_terms && <p className="mt-1 text-xs text-burgundy-600">{errs.accept_terms}</p>}
        </div>
        {msg && <Alert>{msg}</Alert>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
        <p className="text-center text-sm">Already registered? <Link className="underline" to="/login">Sign in</Link></p>
      </form>
    </Shell>
  )
}

/** Verifies the real OTP sent by the configured email/SMS provider. There is no bypass. */
export function VerifyOtp({ purpose = 'signup' }: { purpose?: 'signup' | 'recovery' }) {
  const { verifyOtp, resendOtp } = useAuth(); const nav = useNavigate(); const loc = useLocation()
  const initial = (loc.state as { identifier?: string } | null)?.identifier ?? ''
  const [identifier, setIdentifier] = useState(initial); const [code, setCode] = useState('')
  const [err, setErr] = useState<string | null>(null); const [info, setInfo] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null)
    const id = identifierSchema.safeParse(identifier); const c = otpSchema.safeParse(code)
    if (!id.success) return setErr(id.error.issues[0].message)
    if (!c.success) return setErr(c.error.issues[0].message)
    setBusy(true)
    try { await verifyOtp(id.data, c.data, purpose); nav(purpose === 'recovery' ? '/reset-password' : '/account', { replace: true }) }
    catch (e2) { setErr(friendlyError(e2)) } finally { setBusy(false) }
  }
  async function resend() {
    setErr(null); setInfo(null)
    try { await resendOtp(identifier); setInfo('A new code has been sent.') } catch (e2) { setErr(friendlyError(e2)) }
  }
  return (
    <Shell title="Verify your account" subtitle={`Enter the 6-digit code we sent to your ${identifier && identifierKind(identifier) === 'phone' ? 'phone' : 'email'}.`}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {!initial && <Field label="Email or phone" value={identifier} onChange={(e) => setIdentifier(e.target.value)} />}
        <Field label="Verification code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
        {err && <Alert>{err}</Alert>}{info && <Alert kind="success">{info}</Alert>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Verifying…' : 'Verify'}</button>
        <button type="button" className="w-full text-sm underline" onClick={() => void resend()}>Resend code</button>
      </form>
    </Shell>
  )
}

export function ForgotPassword() {
  const { requestPasswordReset } = useAuth()
  const [email, setEmail] = useState(''); const [done, setDone] = useState(false); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null)
    const p = identifierSchema.safeParse(email)
    if (!p.success || identifierKind(email) !== 'email') return setErr('Enter the email address of your account.')
    setBusy(true)
    try { await requestPasswordReset(email); setDone(true) } catch (e2) { setErr(friendlyError(e2)) } finally { setBusy(false) }
  }
  return (
    <Shell title="Reset your password" subtitle="We will email you a secure link.">
      {done ? <Alert kind="success">If an account exists for that address, a reset link is on its way.</Alert> : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Field label="Email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          {err && <Alert>{err}</Alert>}
          <button className="btn-primary w-full" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
        </form>
      )}
      <p className="mt-4 text-center text-sm"><Link className="underline" to="/login">Back to sign in</Link></p>
    </Shell>
  )
}

export function ResetPassword() {
  const { updatePassword, user } = useAuth(); const nav = useNavigate()
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null)
    const p = passwordSchema.safeParse(pw)
    if (!p.success) return setErr(p.error.issues[0].message)
    if (pw !== pw2) return setErr('Passwords do not match')
    setBusy(true)
    try { await updatePassword(pw); nav('/account', { replace: true }) } catch (e2) { setErr(friendlyError(e2)) } finally { setBusy(false) }
  }
  if (!user) return <Shell title="Link expired"><p className="text-center text-sm">Open the reset link from your email again, or <Link className="underline" to="/forgot-password">request a new one</Link>.</p></Shell>
  return (
    <Shell title="Choose a new password">
      <form onSubmit={submit} className="space-y-4" noValidate>
        <Field label="New password" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        <Field label="Confirm password" type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        {err && <Alert>{err}</Alert>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? 'Saving…' : 'Update password'}</button>
      </form>
    </Shell>
  )
}
