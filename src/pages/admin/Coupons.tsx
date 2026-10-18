import { useState, type FormEvent } from 'react'
import { useToast } from '@/context/ToastContext'
import { deleteCoupon, fetchAllCoupons, saveCoupon } from '@/lib/adminApi'
import { couponRow, couponSchema, toLocalInput } from '@/lib/adminSchemas'
import { formatMoney } from '@/lib/format'
import { fieldErrors } from '@/lib/schemas'
import { friendlyError } from '@/lib/supabase'
import { useAsync } from '@/lib/useAsync'
import type { Coupon } from '@/lib/types'
import { Badge, ErrorState, Field, SelectField, Spinner } from '@/components/ui'
import { AdminHeading } from './AdminLayout'

const describeOffer = (c: Coupon) =>
  c.percent_off != null ? `${Number(c.percent_off)}% off` : `${formatMoney(Number(c.amount_off ?? 0))} off`

function status(c: Coupon, now = Date.now()): { label: string; tone?: 'good' | 'warn' | 'bad' } {
  if (!c.is_active) return { label: 'off' }
  if (c.ends_at && Date.parse(c.ends_at) <= now) return { label: 'expired', tone: 'bad' }
  if (c.starts_at && Date.parse(c.starts_at) > now) return { label: 'scheduled', tone: 'warn' }
  if (c.max_uses !== null && c.used_count >= c.max_uses) return { label: 'used up', tone: 'warn' }
  return { label: 'active', tone: 'good' }
}

export default function Coupons() {
  const list = useAsync(fetchAllCoupons, [])
  const [editing, setEditing] = useState<Coupon | null>(null)
  const [formKey, setFormKey] = useState(0)

  return (
    <>
      <AdminHeading title="Coupons" />
      <p className="mb-6 text-sm text-earth-600">
        Customers type a code at checkout. The server checks it and applies the discount, so a code cannot be changed from the browser.
        Flash sales are set per product in the product editor.
      </p>

      {list.loading ? <Spinner label="Loading coupons" /> : list.error ? <ErrorState message={list.error} onRetry={list.reload} /> : (
        <div className="card mb-8 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-earth-100 text-xs uppercase tracking-wider text-earth-500">
              <tr><th className="p-3">Code</th><th className="p-3">Offer</th><th className="p-3 text-right">Min spend</th><th className="p-3 text-right">Used</th><th className="p-3">Ends</th><th className="p-3">Status</th><th className="p-3"><span className="sr-only">Edit</span></th></tr>
            </thead>
            <tbody>
              {!list.data?.length && <tr><td className="p-3 text-earth-500" colSpan={7}>No coupons yet. Create one below.</td></tr>}
              {list.data?.map((c) => {
                const s = status(c)
                return (
                  <tr key={c.id} className={`border-b border-earth-100 last:border-0 ${editing?.id === c.id ? 'bg-ivory-200' : ''}`}>
                    <td className="p-3 font-mono font-medium">{c.code}</td>
                    <td className="p-3">{describeOffer(c)}</td>
                    <td className="p-3 text-right">{c.min_subtotal > 0 ? formatMoney(Number(c.min_subtotal)) : '—'}</td>
                    <td className="p-3 text-right">{c.used_count}{c.max_uses !== null ? ` / ${c.max_uses}` : ''}</td>
                    <td className="p-3">{c.ends_at ? new Date(c.ends_at).toLocaleDateString() : 'No end'}</td>
                    <td className="p-3">{s.tone ? <Badge tone={s.tone}>{s.label}</Badge> : <Badge>{s.label}</Badge>}</td>
                    <td className="p-3 text-right"><button className="underline" onClick={() => { setEditing(c); setFormKey((k) => k + 1) }}>Edit</button></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-2xl">{editing ? `Edit ${editing.code}` : 'New coupon'}</h2>
        {editing && <button className="btn-secondary" onClick={() => { setEditing(null); setFormKey((k) => k + 1) }}>New coupon</button>}
      </div>
      <CouponEditor key={`${editing?.id ?? 'new'}-${formKey}`} coupon={editing} onSaved={() => { setEditing(null); setFormKey((k) => k + 1); list.reload() }} />
    </>
  )
}

function CouponEditor({ coupon, onSaved }: { coupon: Coupon | null; onSaved: () => void }) {
  const toast = useToast()
  const [f, setF] = useState({
    code: coupon?.code ?? '',
    kind: (coupon?.amount_off != null ? 'amount' : 'percent') as 'percent' | 'amount',
    value: String(coupon?.percent_off ?? coupon?.amount_off ?? ''),
    min_subtotal: String(coupon?.min_subtotal ?? 0),
    max_uses: coupon?.max_uses == null ? '' : String(coupon.max_uses),
    starts_at: toLocalInput(coupon?.starts_at),
    ends_at: toLocalInput(coupon?.ends_at),
    is_active: coupon?.is_active ?? true,
  })
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    const parsed = couponSchema.safeParse(f)
    if (!parsed.success) { setErrs(fieldErrors(parsed.error)); return }
    setErrs({}); setBusy(true)
    try {
      await saveCoupon(couponRow(parsed.data), coupon?.id)
      toast.show('Coupon saved', 'success')
      onSaved()
    } catch (err) { toast.show(friendlyError(err), 'error') } finally { setBusy(false) }
  }

  async function remove() {
    if (!coupon || !window.confirm(`Delete the code ${coupon.code}? Customers will no longer be able to use it.`)) return
    try { await deleteCoupon(coupon.id); toast.show('Coupon deleted', 'success'); onSaved() } catch (err) { toast.show(friendlyError(err), 'error') }
  }

  return (
    <form onSubmit={submit} className="card grid gap-4 p-5 sm:grid-cols-2" noValidate aria-label={coupon ? `Edit coupon ${coupon.code}` : 'New coupon'}>
      <Field label="Code" value={f.code} error={errs.code} hint="Shoppers type this. Letters and numbers, 3 to 32 characters." onChange={(e) => set('code', e.target.value.toUpperCase())} />
      <div className="grid grid-cols-2 gap-4">
        <SelectField label="Type" value={f.kind} onChange={(e) => set('kind', e.target.value as 'percent' | 'amount')}>
          <option value="percent">Percent off</option>
          <option value="amount">Fixed amount off (USD)</option>
        </SelectField>
        <Field label={f.kind === 'percent' ? 'Percent' : 'Amount (USD)'} type="number" step="0.01" min="0" inputMode="decimal" value={f.value} error={errs.value} onChange={(e) => set('value', e.target.value)} />
      </div>
      <Field label="Minimum spend (USD)" type="number" step="0.01" min="0" inputMode="decimal" value={f.min_subtotal} error={errs.min_subtotal} hint="0 for no minimum. Checked before the discount." onChange={(e) => set('min_subtotal', e.target.value)} />
      <Field label="Total uses allowed" type="number" step="1" min="1" inputMode="numeric" placeholder="Unlimited" value={f.max_uses} error={errs.max_uses} hint="Each order that uses the code counts once." onChange={(e) => set('max_uses', e.target.value)} />
      <Field label="Starts" type="datetime-local" value={f.starts_at} error={errs.starts_at} hint="Local time. Empty = starts now." onChange={(e) => set('starts_at', e.target.value)} />
      <Field label="Ends" type="datetime-local" value={f.ends_at} error={errs.ends_at} hint="Local time. Empty = never ends." onChange={(e) => set('ends_at', e.target.value)} />
      <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.is_active} onChange={(e) => set('is_active', e.target.checked)} /> Active</label>
      <div className="flex flex-wrap gap-3 sm:col-span-2">
        <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : coupon ? 'Save coupon' : 'Create coupon'}</button>
        {coupon && <button type="button" className="btn-secondary text-burgundy-700" onClick={() => void remove()}>Delete</button>}
      </div>
    </form>
  )
}
