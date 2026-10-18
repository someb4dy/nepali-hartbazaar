import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { identifierKind } from '@/lib/schemas'

interface AuthState {
  session: Session | null; user: User | null; isAdmin: boolean; loading: boolean
  signIn: (identifier: string, password: string) => Promise<void>
  signUp: (identifier: string, password: string, fullName: string) => Promise<void>
  verifyOtp: (identifier: string, token: string, purpose: 'signup' | 'recovery') => Promise<void>
  resendOtp: (identifier: string) => Promise<void>
  requestPasswordReset: (email: string) => Promise<void>
  updatePassword: (password: string) => Promise<void>
  signOut: () => Promise<void>
}
const Ctx = createContext<AuthState | null>(null)
export function useAuth(): AuthState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>')
  return v
}

async function loadIsAdmin(userId: string): Promise<boolean> {
  // The UI flag is only a convenience. Every admin action is re-authorised by the database (is_admin()).
  const { data } = await supabase.from('user_roles').select('role').eq('user_id', userId).eq('role', 'admin').maybeSingle()
  return Boolean(data)
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [isAdmin, setIsAdmin] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let alive = true
    supabase.auth.getSession().then(async ({ data }) => {
      if (!alive) return
      setSession(data.session)
      setIsAdmin(data.session ? await loadIsAdmin(data.session.user.id) : false)
      setLoading(false)
    }).catch(() => alive && setLoading(false))
    const { data: sub } = supabase.auth.onAuthStateChange((_evt, s) => {
      setSession(s)
      // never call supabase inside this callback synchronously (deadlock risk): defer
      setTimeout(async () => { if (alive) setIsAdmin(s ? await loadIsAdmin(s.user.id) : false) }, 0)
    })
    return () => { alive = false; sub.subscription.unsubscribe() }
  }, [])

  const signIn = useCallback(async (identifier: string, password: string) => {
    const id = identifier.trim()
    const { error } = identifierKind(id) === 'phone'
      ? await supabase.auth.signInWithPassword({ phone: id, password })
      : await supabase.auth.signInWithPassword({ email: id.toLowerCase(), password })
    if (error) throw new Error(error.message.toLowerCase().includes('confirm') ? 'Please verify your email or phone first.' : 'Incorrect email/phone or password.')
  }, [])

  const signUp = useCallback(async (identifier: string, password: string, fullName: string) => {
    const id = identifier.trim()
    const options = { data: { full_name: fullName } }
    const { error } = identifierKind(id) === 'phone'
      ? await supabase.auth.signUp({ phone: id, password, options })
      : await supabase.auth.signUp({ email: id.toLowerCase(), password, options: { ...options, emailRedirectTo: `${window.location.origin}/account` } })
    if (error) throw new Error(error.message)
  }, [])

  const verifyOtp = useCallback(async (identifier: string, token: string, purpose: 'signup' | 'recovery') => {
    const id = identifier.trim()
    const res = identifierKind(id) === 'phone'
      ? await supabase.auth.verifyOtp({ phone: id, token, type: 'sms' })
      : await supabase.auth.verifyOtp({ email: id.toLowerCase(), token, type: purpose === 'recovery' ? 'recovery' : 'signup' })
    if (res.error) throw new Error('That code is invalid or has expired.')
  }, [])

  const resendOtp = useCallback(async (identifier: string) => {
    const id = identifier.trim()
    const { error } = identifierKind(id) === 'phone'
      ? await supabase.auth.resend({ type: 'sms', phone: id })
      : await supabase.auth.resend({ type: 'signup', email: id.toLowerCase() })
    if (error) throw new Error(error.message)
  }, [])

  const requestPasswordReset = useCallback(async (email: string) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), { redirectTo: `${window.location.origin}/reset-password` })
    if (error) throw new Error(error.message)
  }, [])

  const updatePassword = useCallback(async (password: string) => {
    const { error } = await supabase.auth.updateUser({ password })
    if (error) throw new Error(error.message)
  }, [])

  const signOut = useCallback(async () => { await supabase.auth.signOut(); setIsAdmin(false) }, [])

  const value = useMemo<AuthState>(() => ({
    session, user: session?.user ?? null, isAdmin, loading, signIn, signUp, verifyOtp, resendOtp, requestPasswordReset, updatePassword, signOut,
  }), [session, isAdmin, loading, signIn, signUp, verifyOtp, resendOtp, requestPasswordReset, updatePassword, signOut])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
