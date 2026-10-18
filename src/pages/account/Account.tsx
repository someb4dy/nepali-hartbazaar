import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { deleteAddress, fetchAddresses, fetchProfile, saveAddress, updateProfile } from '@/lib/api'
import { useAsync } from '@/lib/useAsync'
import { addressSchema, fieldErrors, phoneSchema } from '@/lib/schemas'
import { COUNTRY_CODES } from '@/lib/countries'
import { countryName } from '@/lib/format'
import { friendlyError } from '@/lib/supabase'
import { Alert, ErrorState, Field, SelectField, Spinner } from '@/components/ui'
import type { Address, AddressInput } from '@/lib/types'

const BLANK: AddressInput = { label: null, full_name: '', phone: '', line1: '', line2: null, city: '', state: null, postal_code: '', country_code: 'US' }

function ProfileCard({ userId }: { userId: string }) {
  const toast = useToast()
  const profile = useAsync(() => fetchProfile(userId), [userId])
  const [name, setName] = useState(''); const [phone, setPhone] = useState(''); const [marketing, setMarketing] = useState(false)
  const [errs, setErrs] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false)
  useEffect(() => { if (profile.data) { setName(profile.data.full_name ?? ''); setPhone(profile.data.phone ?? ''); setMarketing(profile.data.marketing_opt_in) } }, [profile.data])
  if (profile.loading) return <Spinner label="Loading profile" />
  if (profile.error) return <ErrorState message={profile.error} onRetry={profile.reload} />
  async function submit(e: FormEvent) {
    e.preventDefault()
    const next: Record<string, string> = {}
    if (name.trim().length < 2) next.name = 'Enter your full name'
    const ph = phone.trim() ? phoneSchema.safeParse(phone) : null
    if (ph && !ph.success) next.phone = ph.error.issues[0].message
    setErrs(next); if (Object.keys(next).length) return
    setBusy(true)
    try { await updateProfile(userId, { full_name: name.trim(), phone: ph?.success ? ph.data : null, marketing_opt_in: marketing }); toast.show('Profile saved', 'success') }
    catch (err) { toast.show(friendlyError(err), 'error') } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} className="card space-y-4 p-6" noValidate>
      <h2 className="text-2xl">Profile</h2>
      <Field label="Full name" value={name} onChange={(e) => setName(e.target.value)} error={errs.name} autoComplete="name" />
      <Field label="Email" value={profile.data?.email ?? ''} disabled hint="Your sign-in email cannot be changed here." readOnly />
      <Field label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} error={errs.phone} autoComplete="tel" hint="International format, e.g. +14155550123" />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} /> Send me news about new crafts and artisans</label>
      <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
    </form>
  )
}

function AddressForm({ initial, onCancel, onSave }: { initial: AddressInput & { is_default?: boolean }; onCancel: () => void; onSave: (a: AddressInput, makeDefault: boolean) => Promise<void> }) {
  const [a, setA] = useState<AddressInput>(initial); const [def, setDef] = useState(Boolean(initial.is_default))
  const [errs, setErrs] = useState<Record<string, string>>({}); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  const set = (k: keyof AddressInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setA({ ...a, [k]: e.target.value })
  async function submit(e: FormEvent) {
    e.preventDefault(); setMsg(null)
    const p = addressSchema.safeParse(a)
    if (!p.success) return setErrs(fieldErrors(p.error))
    setErrs({}); setBusy(true)
    try { await onSave(p.data, def) } catch (err) { setMsg(friendlyError(err)); setBusy(false) }
  }
  return (
    <form onSubmit={submit} className="card space-y-4 p-6" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Label (optional)" value={a.label ?? ''} onChange={set('label')} placeholder="Home, Office…" />
        <Field label="Full name" value={a.full_name} onChange={set('full_name')} error={errs.full_name} autoComplete="name" />
        <Field label="Phone" value={a.phone} onChange={set('phone')} error={errs.phone} autoComplete="tel" hint="e.g. +14155550123" />
        <SelectField label="Country" value={a.country_code} onChange={set('country_code')} error={errs.country_code}>
          {COUNTRY_CODES.map((c) => <option key={c} value={c}>{countryName(c)}</option>)}
        </SelectField>
        <div className="sm:col-span-2"><Field label="Address line 1" value={a.line1} onChange={set('line1')} error={errs.line1} autoComplete="address-line1" /></div>
        <div className="sm:col-span-2"><Field label="Address line 2 (optional)" value={a.line2 ?? ''} onChange={set('line2')} autoComplete="address-line2" /></div>
        <Field label="City" value={a.city} onChange={set('city')} error={errs.city} autoComplete="address-level2" />
        <Field label="State / province (optional)" value={a.state ?? ''} onChange={set('state')} autoComplete="address-level1" />
        <Field label="Postal code" value={a.postal_code} onChange={set('postal_code')} error={errs.postal_code} autoComplete="postal-code" />
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={def} onChange={(e) => setDef(e.target.checked)} /> Make this my default address</label>
      {msg && <Alert>{msg}</Alert>}
      <div className="flex gap-3"><button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save address'}</button><button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button></div>
    </form>
  )
}

function Addresses({ userId }: { userId: string }) {
  const toast = useToast()
  const list = useAsync(fetchAddresses, [])
  const [editing, setEditing] = useState<Address | 'new' | null>(null)
  async function save(a: AddressInput, makeDefault: boolean) {
    await saveAddress(userId, a, editing && editing !== 'new' ? editing.id : undefined, makeDefault)
    toast.show('Address saved', 'success'); setEditing(null); list.reload()
  }
  async function remove(id: string) {
    if (!window.confirm('Delete this address?')) return
    try { await deleteAddress(id); toast.show('Address deleted', 'success'); list.reload() } catch (err) { toast.show(friendlyError(err), 'error') }
  }
  return (
    <section aria-labelledby="addr-h" className="space-y-4">
      <div className="flex items-center justify-between"><h2 id="addr-h" className="text-2xl">Saved addresses</h2>{!editing && <button className="btn-secondary" onClick={() => setEditing('new')}>Add address</button>}</div>
      {editing && <AddressForm initial={editing === 'new' ? { ...BLANK, is_default: !list.data?.length } : { ...editing }} onCancel={() => setEditing(null)} onSave={save} />}
      {list.loading ? <Spinner label="Loading addresses" /> : list.error ? <ErrorState message={list.error} onRetry={list.reload} /> : !list.data?.length && !editing ? (
        <p className="text-sm text-earth-700">No saved addresses yet.</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          {list.data?.map((a) => (
            <li key={a.id} className="card p-5 text-sm">
              <p className="font-medium">{a.label || 'Address'}{a.is_default && <span className="ml-2 rounded-full bg-gold-300/50 px-2 py-0.5 text-xs">Default</span>}</p>
              <p className="mt-2 text-earth-700">{a.full_name}<br />{a.line1}{a.line2 ? `, ${a.line2}` : ''}<br />{a.city}{a.state ? `, ${a.state}` : ''} {a.postal_code}<br />{countryName(a.country_code)}<br />{a.phone}</p>
              <div className="mt-4 flex gap-4"><button className="underline" onClick={() => setEditing(a)}>Edit</button><button className="underline text-burgundy-600" onClick={() => remove(a.id)}>Delete</button></div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export default function Account() {
  const { user, signOut } = useAuth()
  if (!user) return null
  return (
    <div className="container-page py-12">
      <div className="flex flex-wrap items-end justify-between gap-4"><h1 className="text-4xl">My account</h1><button className="btn-secondary" onClick={() => void signOut()}>Sign out</button></div>
      <div className="mt-8 grid gap-10 lg:grid-cols-[22rem,1fr]"><ProfileCard userId={user.id} /><Addresses userId={user.id} /></div>
    </div>
  )
}
