import { useEffect, useState, type FormEvent } from 'react'
import type { ZodTypeAny } from 'zod'
import { useToast } from '@/context/ToastContext'
import { deleteRow, fetchAllBanners, fetchAllCategories, fetchAllShipping, fetchAllTax, fetchPaymentStatus, fetchSetting, saveSetting, upsertRow } from '@/lib/adminApi'
import { bannerSchema, categorySchema, fxSchema, refundPolicySchema, shippingRateSchema, slugify, taxRateSchema } from '@/lib/adminSchemas'
import { fieldErrors } from '@/lib/schemas'
import { friendlyError } from '@/lib/supabase'
import { useAsync } from '@/lib/useAsync'
import { Alert, Badge, ErrorState, Field, Spinner } from '@/components/ui'
import { DEFAULT_POLICY } from '@/lib/pricing'
import { AdminHeading } from './AdminLayout'
import type { RefundPolicy } from '@/lib/types'

type Vals = Record<string, string | boolean>
interface Spec { key: string; label: string; type?: 'text' | 'number' | 'checkbox'; hint?: string; step?: string }

function SimpleForm({ title, intro, specs, initial, schema, onSave, submitLabel = 'Save' }: {
  title: string; intro?: string; specs: Spec[]; initial: Vals; schema: ZodTypeAny; submitLabel?: string
  onSave: (data: Record<string, unknown>) => Promise<void>
}) {
  const toast = useToast(); const [v, setV] = useState<Vals>(initial); const [errs, setErrs] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false)
  useEffect(() => setV(initial), [JSON.stringify(initial)]) // eslint-disable-line react-hooks/exhaustive-deps
  async function submit(e: FormEvent) {
    e.preventDefault()
    const raw = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' && specs.find((s) => s.key === k)?.type === 'number' ? undefined : x]))
    const p = schema.safeParse(raw)
    if (!p.success) return setErrs(fieldErrors(p.error))
    setErrs({}); setBusy(true)
    try { await onSave(Object.fromEntries(Object.entries(p.data as Record<string, unknown>).map(([k, x]) => [k, x ?? null]))); toast.show(`${title} saved`, 'success') }
    catch (err) { toast.show(friendlyError(err), 'error') } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} className="card space-y-4 p-5" noValidate>
      <h3 className="text-2xl">{title}</h3>{intro && <p className="text-sm text-earth-700">{intro}</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        {specs.map((s) => s.type === 'checkbox'
          ? <label key={s.key} className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={Boolean(v[s.key])} onChange={(e) => setV({ ...v, [s.key]: e.target.checked })} /> {s.label}</label>
          : <Field key={s.key} label={s.label} type={s.type ?? 'text'} step={s.step} hint={s.hint} value={String(v[s.key] ?? '')} onChange={(e) => setV({ ...v, [s.key]: e.target.value })} error={errs[s.key]} />)}
      </div>
      <button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : submitLabel}</button>
    </form>
  )
}

function Policy() {
  const s = useAsync(() => fetchSetting<RefundPolicy>('refund_policy'), [])
  if (s.loading) return <Spinner />
  const p = { ...DEFAULT_POLICY, ...(s.data ?? {}) }
  return <SimpleForm title="Refund & exchange policy" intro="Defaults shown to customers and applied when they submit requests. They never override mandatory consumer rights."
    specs={[{ key: 'pre_shipping_refund_pct', label: 'Refund before shipping (%)', type: 'number' }, { key: 'post_shipping_fee_pct', label: 'Fee after shipping (%)', type: 'number', hint: '30 means a 70% refund' },
      { key: 'exchange_window_days', label: 'Exchange window (days after delivery)', type: 'number' }, { key: 'notes', label: 'Notes' }, { key: 'exclude_used_products', label: 'Exclude used products from refunds', type: 'checkbox' }]}
    initial={{ pre_shipping_refund_pct: String(p.pre_shipping_refund_pct), post_shipping_fee_pct: String(p.post_shipping_fee_pct), exchange_window_days: String(p.exchange_window_days), exclude_used_products: p.exclude_used_products, notes: p.notes ?? '' }}
    schema={refundPolicySchema} onSave={(d) => saveSetting('refund_policy', d, true)} />
}

function Fx() {
  const s = useAsync(() => fetchSetting<{ usd_to_npr: number; note?: string }>('fx'), [])
  if (s.loading) return <Spinner />
  return <SimpleForm title="Currency conversion (USD → NPR)" intro="eSewa and Khalti charge in NPR. This rate is shown to customers before they pay. eSewa and Khalti stay unavailable while it is 0."
    specs={[{ key: 'usd_to_npr', label: '1 USD in NPR', type: 'number', step: '0.01' }, { key: 'note', label: 'Note' }]}
    initial={{ usd_to_npr: String(s.data?.usd_to_npr ?? 0), note: s.data?.note ?? '' }} schema={fxSchema} onSave={(d) => saveSetting('fx', d, true)} />
}

function PaymentStatusPanel() {
  const { data, loading, error, reload } = useAsync(fetchPaymentStatus, [])
  if (loading) return <Spinner label="Checking integrations" />
  if (error || !data) return <ErrorState message={error ?? 'Unavailable'} onRetry={reload} />
  const row = (name: string, ok: boolean, extra?: string) => <li className="flex items-center justify-between py-2"><span>{name}{extra && <span className="ml-2 text-xs text-earth-500">{extra}</span>}</span><Badge tone={ok ? 'good' : 'warn'}>{ok ? 'Configured' : 'Not configured'}</Badge></li>
  return (
    <section className="card p-5"><h3 className="text-2xl">Integration status</h3>
      <p className="mb-2 text-sm text-earth-700">Shows whether each provider’s secrets are set on the server. “Configured” does not mean “tested”: run a sandbox payment end to end before going live.</p>
      <ul className="divide-y divide-earth-100 text-sm">
        {row('PayPal', data.paypal.configured, data.paypal.mode)}{row('PayPal webhook', data.paypal.webhook)}{row('eSewa', data.esewa.configured, data.esewa.mode)}{row('Khalti', data.khalti.configured, data.khalti.mode)}{row('Email notifications', data.email.configured)}
      </ul>
    </section>
  )
}

function Crud<T extends Record<string, unknown>>({ title, intro, specs, load, schema, toForm, blank, idOf, summary, table, toRow, idColumn }: {
  title: string; intro?: string; specs: Spec[]; load: () => Promise<T[]>; schema: ZodTypeAny; toForm: (r: T) => Vals; blank: Vals
  idOf: (r: T) => string; summary: (r: T) => string; table: 'categories' | 'banners' | 'shipping_rates' | 'tax_rates'; toRow?: (d: Record<string, unknown>) => Record<string, unknown>; idColumn?: string
}) {
  const toast = useToast(); const list = useAsync(load, []); const [editing, setEditing] = useState<{ id?: string; vals: Vals } | null>(null)
  async function remove(r: T) {
    if (!window.confirm(`Delete “${summary(r)}”?`)) return
    try { await deleteRow(table, idOf(r), idColumn); toast.show('Deleted', 'success'); list.reload() } catch (e) { toast.show(friendlyError(e), 'error') }
  }
  return (
    <section className="space-y-4">
      <div className="flex items-center justify-between"><h3 className="text-2xl">{title}</h3>{!editing && <button className="btn-secondary" onClick={() => setEditing({ vals: blank })}>Add</button>}</div>
      {intro && <p className="text-sm text-earth-700">{intro}</p>}
      {editing && <SimpleForm key={editing.id ?? 'new'} title={editing.id ? 'Edit' : 'Add'} specs={specs} initial={editing.vals} schema={schema}
        onSave={async (d) => { await upsertRow(table, toRow ? toRow(d) : d, editing.id, idColumn); setEditing(null); list.reload() }} />}
      {editing && <button className="underline text-sm" onClick={() => setEditing(null)}>Cancel</button>}
      {list.loading ? <Spinner /> : list.error ? <ErrorState message={list.error} onRetry={list.reload} /> : !list.data?.length ? <p className="text-sm text-earth-500">Nothing configured yet.</p> : (
        <ul className="card divide-y divide-earth-100 text-sm">{list.data.map((r) => (
          <li key={idOf(r)} className="flex flex-wrap items-center justify-between gap-3 p-3"><span>{summary(r)}</span>
            <span className="flex gap-4"><button className="underline" onClick={() => setEditing({ id: idOf(r), vals: toForm(r) })}>Edit</button><button className="underline text-burgundy-600" onClick={() => void remove(r)}>Delete</button></span></li>))}</ul>
      )}
    </section>
  )
}

const TABS = ['Policies & currency', 'Shipping & tax', 'Categories', 'Homepage banners', 'Payments'] as const

export default function Settings() {
  const [tab, setTab] = useState<(typeof TABS)[number]>(TABS[0])
  return (
    <>
      <AdminHeading title="Settings" />
      <div role="tablist" aria-label="Settings sections" className="mb-6 flex flex-wrap gap-2">
        {TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'btn-primary' : 'btn-secondary'} onClick={() => setTab(t)}>{t}</button>)}
      </div>
      <div className="space-y-8" role="tabpanel">
        {tab === 'Policies & currency' && <><Policy /><Fx /></>}
        {tab === 'Shipping & tax' && <>
          <Crud title="Shipping rates" intro="Country-specific rates win over the “everywhere else” rate (leave countries empty). The database recomputes shipping on every order." table="shipping_rates"
            load={fetchAllShipping as unknown as () => Promise<Record<string, unknown>[]>} schema={shippingRateSchema} idOf={(r) => String(r.id)}
            summary={(r) => `${r.name} · ${(r.country_codes as string[]).join(', ') || 'everywhere else'} · $${r.base_price} + $${r.per_additional_item}/extra${r.is_active ? '' : ' (off)'}`}
            specs={[{ key: 'name', label: 'Name' }, { key: 'country_codes', label: 'Countries (codes)', hint: 'US, GB, NP — empty = everywhere else' }, { key: 'base_price', label: 'First item (USD)', type: 'number', step: '0.01' },
              { key: 'per_additional_item', label: 'Each extra item (USD)', type: 'number', step: '0.01' }, { key: 'free_over', label: 'Free shipping over (USD)', type: 'number', step: '0.01' },
              { key: 'est_days_min', label: 'Estimated days (min)', type: 'number' }, { key: 'est_days_max', label: 'Estimated days (max)', type: 'number' }, { key: 'is_active', label: 'Active', type: 'checkbox' }]}
            blank={{ name: '', country_codes: '', base_price: '', per_additional_item: '0', free_over: '', est_days_min: '', est_days_max: '', is_active: true }}
            toForm={(r) => ({ name: String(r.name), country_codes: (r.country_codes as string[]).join(', '), base_price: String(r.base_price), per_additional_item: String(r.per_additional_item), free_over: r.free_over == null ? '' : String(r.free_over), est_days_min: r.est_days_min == null ? '' : String(r.est_days_min), est_days_max: r.est_days_max == null ? '' : String(r.est_days_max), is_active: Boolean(r.is_active) })} />
          <Crud title="Tax rates" intro="Charged on the merchandise subtotal for the delivery country. Catalogue prices are tax-exclusive." table="tax_rates" idColumn="country_code"
            load={fetchAllTax as unknown as () => Promise<Record<string, unknown>[]>} schema={taxRateSchema} idOf={(r) => String(r.country_code)}
            summary={(r) => `${r.country_code} · ${r.label} · ${(Number(r.rate) * 100).toFixed(2)}%${r.is_active ? '' : ' (off)'}`}
            toRow={(d) => ({ country_code: d.country_code, label: d.label, rate: Math.round(Number(d.percent) * 100) / 10000, is_active: d.is_active })}
            specs={[{ key: 'country_code', label: 'Country code' }, { key: 'label', label: 'Label (e.g. VAT)' }, { key: 'percent', label: 'Rate (%)', type: 'number', step: '0.01' }, { key: 'is_active', label: 'Active', type: 'checkbox' }]}
            blank={{ country_code: '', label: 'VAT', percent: '', is_active: true }}
            toForm={(r) => ({ country_code: String(r.country_code), label: String(r.label), percent: String(Math.round(Number(r.rate) * 10000) / 100), is_active: Boolean(r.is_active) })} />
        </>}
        {tab === 'Categories' && <Crud title="Categories" table="categories" load={fetchAllCategories as unknown as () => Promise<Record<string, unknown>[]>} schema={categorySchema} idOf={(r) => String(r.id)}
          summary={(r) => `${r.name} (/${r.slug})${r.is_active ? '' : ' · hidden'}`}
          specs={[{ key: 'name', label: 'Name' }, { key: 'slug', label: 'Slug' }, { key: 'description', label: 'Description' }, { key: 'image_url', label: 'Image URL' }, { key: 'sort_order', label: 'Sort order', type: 'number' }, { key: 'is_active', label: 'Visible', type: 'checkbox' }]}
          blank={{ name: '', slug: '', description: '', image_url: '', sort_order: '0', is_active: true }}
          toForm={(r) => ({ name: String(r.name), slug: String(r.slug), description: String(r.description ?? ''), image_url: String(r.image_url ?? ''), sort_order: String(r.sort_order), is_active: Boolean(r.is_active) })} />}
        {tab === 'Homepage banners' && <Crud title="Homepage banners" table="banners" load={fetchAllBanners as unknown as () => Promise<Record<string, unknown>[]>} schema={bannerSchema} idOf={(r) => String(r.id)}
          summary={(r) => `${r.title}${r.is_active ? '' : ' · hidden'}`}
          specs={[{ key: 'title', label: 'Title' }, { key: 'subtitle', label: 'Subtitle' }, { key: 'image_url', label: 'Image URL' }, { key: 'link_url', label: 'Link (e.g. /shop)' }, { key: 'cta_label', label: 'Button label' }, { key: 'sort_order', label: 'Sort order', type: 'number' }, { key: 'is_active', label: 'Visible', type: 'checkbox' }]}
          blank={{ title: '', subtitle: '', image_url: '', link_url: '/shop', cta_label: 'Shop now', sort_order: '0', is_active: true }}
          toForm={(r) => ({ title: String(r.title), subtitle: String(r.subtitle ?? ''), image_url: String(r.image_url ?? ''), link_url: String(r.link_url ?? ''), cta_label: String(r.cta_label ?? ''), sort_order: String(r.sort_order), is_active: Boolean(r.is_active) })} />}
        {tab === 'Payments' && <><PaymentStatusPanel /><Alert kind="info">Secrets are set as Edge Function secrets (see the README), never in the browser or in this panel.</Alert></>}
      </div>
    </>
  )
}
export { slugify }
