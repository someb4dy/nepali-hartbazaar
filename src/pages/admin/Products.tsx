import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useToast } from '@/context/ToastContext'
import {
  deleteImage, deleteProduct, deleteVariant, fetchAdminProduct, fetchAdminProducts, fetchAllCategories,
  saveProduct, saveVariant, updateImage, uploadProductImage, type AdminProduct,
} from '@/lib/adminApi'
import { productSchema, saleSchema, slugify, toLocalInput, validateProductImage, variantSchema } from '@/lib/adminSchemas'
import { formatMoney } from '@/lib/format'
import { fieldErrors } from '@/lib/schemas'
import { friendlyError } from '@/lib/supabase'
import { useAsync } from '@/lib/useAsync'
import type { Variant } from '@/lib/types'
import { Alert, Badge, EmptyState, ErrorState, Field, SelectField, Spinner, TextArea } from '@/components/ui'
import { AdminHeading } from './AdminLayout'

/* ------------------------------- list ------------------------------- */
export function ProductList() {
  const [q, setQ] = useState('')
  const [applied, setApplied] = useState('')
  const { data, loading, error, reload } = useAsync(() => fetchAdminProducts(applied), [applied])
  return (
    <>
      <AdminHeading title="Products"><Link to="/admin/products/new" className="btn-primary">Add product</Link></AdminHeading>
      <form className="mb-5 flex gap-3" role="search" onSubmit={(e) => { e.preventDefault(); setApplied(q) }}>
        <input className="input max-w-xs" aria-label="Search products" placeholder="Name or SKU" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn-secondary">Search</button>
      </form>
      {loading ? <Spinner label="Loading products" /> : error ? <ErrorState message={error} onRetry={reload} /> : !data?.length ? (
        <EmptyState title="No products yet" text="Add your first product to start selling." action={<Link to="/admin/products/new" className="btn-primary">Add product</Link>} />
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-earth-100 text-xs uppercase tracking-wider text-earth-500">
              <tr><th className="p-3">Product</th><th className="p-3">Category</th><th className="p-3 text-right">From</th><th className="p-3 text-right">Stock</th><th className="p-3">Status</th></tr>
            </thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.id} className="border-b border-earth-100 last:border-0">
                  <td className="p-3"><Link className="font-medium underline" to={`/admin/products/${p.id}`}>{p.name}</Link><br /><span className="text-xs text-earth-500">{p.sku}</span>{p.is_sample && <> <Badge>sample</Badge></>}</td>
                  <td className="p-3">{p.category?.name ?? '—'}</td>
                  <td className="p-3 text-right">{formatMoney(p.min_price)}</td>
                  <td className="p-3 text-right">{p.total_stock === 0 ? <Badge tone="bad">out</Badge> : p.total_stock <= 5 ? <Badge tone="warn">{p.total_stock}</Badge> : p.total_stock}</td>
                  <td className="p-3">{p.is_published ? <Badge tone="good">published</Badge> : <Badge>draft</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

/* ------------------------------ editor ------------------------------ */
export function ProductEditor() {
  const { id } = useParams()
  if (!id) return <Details product={null} reloadProduct={() => undefined} />
  return <Loaded id={id} />
}

function Loaded({ id }: { id: string }) {
  const { data, loading, error, reload } = useAsync(() => fetchAdminProduct(id), [id])
  if (loading) return <Spinner label="Loading product" />
  if (error) return <ErrorState message={error} onRetry={reload} />
  if (!data) return <EmptyState title="Product not found" action={<Link to="/admin/products" className="btn-secondary">Back to products</Link>} />
  return <Details product={data} reloadProduct={reload} />
}

function Details({ product, reloadProduct }: { product: AdminProduct | null; reloadProduct: () => void }) {
  const toast = useToast()
  const nav = useNavigate()
  const cats = useAsync(fetchAllCategories, [])
  const [f, setF] = useState({
    name: product?.name ?? '', slug: product?.slug ?? '', sku: product?.sku ?? '', category_id: product?.category_id ?? '',
    base_price: product ? String(product.base_price) : '', description: product?.description ?? '', story: product?.story ?? '',
    is_published: product?.is_published ?? false, is_featured: product?.is_featured ?? false,
    sale_percent: product?.sale_percent == null ? '' : String(product.sale_percent), sale_ends_at: toLocalInput(product?.sale_ends_at),
  })
  const [slugTouched, setSlugTouched] = useState(Boolean(product))
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    const parsed = productSchema.safeParse({ ...f, category_id: f.category_id || null })
    const sale = saleSchema.safeParse({ sale_percent: f.sale_percent, sale_ends_at: f.sale_ends_at })
    if (!parsed.success || !sale.success) {
      setErrs({ ...(parsed.success ? {} : fieldErrors(parsed.error)), ...(sale.success ? {} : fieldErrors(sale.error)) })
      return
    }
    setErrs({}); setBusy(true)
    try {
      const savedId = await saveProduct({ ...parsed.data, sale_percent: sale.data.sale_percent, sale_ends_at: sale.data.sale_ends_at }, product?.id)
      toast.show('Product saved', 'success')
      if (!product) nav(`/admin/products/${savedId}`, { replace: true }) // continue with variants and images
      else reloadProduct()
    } catch (err) { toast.show(friendlyError(err), 'error') } finally { setBusy(false) }
  }

  async function remove() {
    if (!product) return
    if (!window.confirm(`Delete “${product.name}” permanently? Past orders keep their own copy of the item details.`)) return
    try { await deleteProduct(product.id); toast.show('Product deleted', 'success'); nav('/admin/products') } catch (err) { toast.show(friendlyError(err), 'error') }
  }

  return (
    <>
      <AdminHeading title={product ? 'Edit product' : 'New product'}>
        <Link to="/admin/products" className="btn-secondary">All products</Link>
        {product && <button className="btn-secondary text-burgundy-700" onClick={() => void remove()}>Delete</button>}
      </AdminHeading>
      {product?.is_sample && <div className="mb-4"><Alert kind="info">This is sample demo data. Delete it before launch.</Alert></div>}
      <form onSubmit={submit} className="card mb-8 grid gap-4 p-5 sm:grid-cols-2" noValidate>
        <Field label="Name" value={f.name} error={errs.name} onChange={(e) => { set('name', e.target.value); if (!slugTouched) set('slug', slugify(e.target.value)) }} />
        <Field label="Slug (URL)" value={f.slug} error={errs.slug} onChange={(e) => { setSlugTouched(true); set('slug', e.target.value) }} />
        <Field label="SKU" value={f.sku} error={errs.sku} onChange={(e) => set('sku', e.target.value)} />
        <Field label="Base price (USD)" type="number" step="0.01" min="0" inputMode="decimal" value={f.base_price} error={errs.base_price} hint="Used when a variant has no price of its own." onChange={(e) => set('base_price', e.target.value)} />
        <Field label="Flash sale discount (%)" type="number" min="1" max="90" step="1" inputMode="numeric" placeholder="No sale" value={f.sale_percent} error={errs.sale_percent} hint="Leave empty for no sale. Applies to every variant of this product." onChange={(e) => set('sale_percent', e.target.value)} />
        <Field label="Sale ends" type="datetime-local" value={f.sale_ends_at} error={errs.sale_ends_at} hint="Local time. The price returns to normal automatically." onChange={(e) => set('sale_ends_at', e.target.value)} />
        <SelectField label="Category" value={f.category_id} onChange={(e) => set('category_id', e.target.value)}>
          <option value="">— none —</option>
          {cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </SelectField>
        <div className="flex flex-wrap items-end gap-6 pb-2">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.is_published} onChange={(e) => set('is_published', e.target.checked)} /> Published</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.is_featured} onChange={(e) => set('is_featured', e.target.checked)} /> Featured on homepage</label>
        </div>
        <div className="sm:col-span-2"><TextArea label="Description" value={f.description} error={errs.description} onChange={(e) => set('description', e.target.value)} /></div>
        <div className="sm:col-span-2"><TextArea label="Artisan story (optional)" value={f.story} error={errs.story} onChange={(e) => set('story', e.target.value)} /></div>
        <div className="sm:col-span-2"><button className="btn-primary" disabled={busy}>{busy ? 'Saving…' : product ? 'Save changes' : 'Create product'}</button></div>
      </form>

      {product ? (
        <>
          <Variants product={product} reload={reloadProduct} />
          <Images product={product} reload={reloadProduct} />
        </>
      ) : <p className="text-sm text-earth-500">Save the product first, then add variants (colour, size, material, price, stock) and images.</p>}
    </>
  )
}

/* ----------------------------- variants ----------------------------- */
const blankVariant = { sku: '', color: '', size: '', material: '', price: '', stock_quantity: '0', is_active: true }

function Variants({ product, reload }: { product: AdminProduct; reload: () => void }) {
  return (
    <section className="mb-10" aria-labelledby="variants-h">
      <h2 id="variants-h" className="mb-1 text-2xl">Variants &amp; stock</h2>
      <p className="mb-4 text-sm text-earth-600">Leave a variant price empty to use the base price ({formatMoney(product.base_price)}). Stock changes apply immediately.</p>
      <div className="space-y-3">
        {product.variants.map((v) => <VariantRow key={`${v.id}-${v.stock_quantity}-${v.price}-${v.is_active}`} productId={product.id} variant={v} reload={reload} />)}
        <VariantRow key="new" productId={product.id} variant={null} reload={reload} />
      </div>
    </section>
  )
}

function VariantRow({ productId, variant, reload }: { productId: string; variant: Variant | null; reload: () => void }) {
  const toast = useToast()
  const [f, setF] = useState(variant ? {
    sku: variant.sku, color: variant.color ?? '', size: variant.size ?? '', material: variant.material ?? '',
    price: variant.price == null ? '' : String(variant.price), stock_quantity: String(variant.stock_quantity), is_active: variant.is_active,
  } : blankVariant)
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }))

  async function save(e: FormEvent) {
    e.preventDefault()
    const parsed = variantSchema.safeParse(f)
    if (!parsed.success) { setErrs(fieldErrors(parsed.error)); return }
    setErrs({}); setBusy(true)
    try {
      await saveVariant(productId, parsed.data, variant?.id)
      toast.show(variant ? 'Variant saved' : 'Variant added', 'success')
      if (!variant) setF(blankVariant)
      reload()
    } catch (err) { toast.show(friendlyError(err), 'error') } finally { setBusy(false) }
  }
  async function remove() {
    if (!variant || !window.confirm(`Delete variant ${variant.sku}? It will be removed from customers' carts.`)) return
    try { await deleteVariant(variant.id); toast.show('Variant deleted', 'success'); reload() } catch (err) { toast.show(friendlyError(err), 'error') }
  }

  return (
    <form onSubmit={save} noValidate className={`card grid gap-3 p-4 sm:grid-cols-3 lg:grid-cols-6 ${variant ? '' : 'border-dashed'}`} aria-label={variant ? `Variant ${variant.sku}` : 'New variant'}>
      <Field label="SKU" value={f.sku} error={errs.sku} onChange={(e) => set('sku', e.target.value)} />
      <Field label="Colour" value={f.color} error={errs.color} onChange={(e) => set('color', e.target.value)} />
      <Field label="Size" value={f.size} error={errs.size} onChange={(e) => set('size', e.target.value)} />
      <Field label="Material" value={f.material} error={errs.material} onChange={(e) => set('material', e.target.value)} />
      <Field label="Price (USD)" type="number" step="0.01" min="0" inputMode="decimal" placeholder="base" value={f.price} error={errs.price} onChange={(e) => set('price', e.target.value)} />
      <Field label="Stock" type="number" min="0" step="1" inputMode="numeric" value={f.stock_quantity} error={errs.stock_quantity} onChange={(e) => set('stock_quantity', e.target.value)} />
      <div className="flex flex-wrap items-center gap-4 sm:col-span-3 lg:col-span-6">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.is_active} onChange={(e) => set('is_active', e.target.checked)} /> Available for sale</label>
        <button className="btn-primary" disabled={busy}>{variant ? 'Save variant' : 'Add variant'}</button>
        {variant && <button type="button" className="btn-secondary text-burgundy-700" onClick={() => void remove()}>Delete</button>}
      </div>
    </form>
  )
}

/* ------------------------------ images ------------------------------ */
function Images({ product, reload }: { product: AdminProduct; reload: () => void }) {
  const toast = useToast()
  const colors = [...new Set(product.variants.map((v) => v.color).filter((c): c is string => Boolean(c)))]
  const [color, setColor] = useState('')
  const [alt, setAlt] = useState('')
  const [busy, setBusy] = useState(false)
  const [fileKey, setFileKey] = useState(0)

  async function upload(files: FileList | null) {
    if (!files?.length) return
    const list = Array.from(files)
    const bad = list.map(validateProductImage).find(Boolean)
    if (bad) { toast.show(bad, 'error'); setFileKey((k) => k + 1); return }
    setBusy(true)
    try {
      let order = product.images.reduce((m, i) => Math.max(m, i.sort_order), -1) + 1
      for (const file of list) await uploadProductImage(product.id, file, color || null, alt || `${product.name}${color ? ` in ${color}` : ''}`, order++)
      toast.show(`${list.length} image${list.length > 1 ? 's' : ''} uploaded`, 'success'); setAlt(''); reload()
    } catch (err) { toast.show(friendlyError(err), 'error') } finally { setBusy(false); setFileKey((k) => k + 1) }
  }
  async function patch(id: string, p: Parameters<typeof updateImage>[1]) {
    try { await updateImage(id, p); reload() } catch (err) { toast.show(friendlyError(err), 'error') }
  }
  async function remove(img: AdminProduct['images'][number]) {
    if (!window.confirm('Delete this image?')) return
    try { await deleteImage(img); toast.show('Image deleted', 'success'); reload() } catch (err) { toast.show(friendlyError(err), 'error') }
  }

  return (
    <section aria-labelledby="images-h" className="mb-10">
      <h2 id="images-h" className="mb-1 text-2xl">Images</h2>
      <p className="mb-4 text-sm text-earth-600">Assign a colour so the gallery switches when a customer picks that colour. “All colours” images show for every variant. JPG, PNG, WebP or AVIF, up to 5 MB.</p>
      <div className="card mb-5 grid gap-3 p-4 sm:grid-cols-3">
        <SelectField label="Show for" value={color} onChange={(e) => setColor(e.target.value)}>
          <option value="">All colours</option>
          {colors.map((c) => <option key={c} value={c}>{c}</option>)}
        </SelectField>
        <Field label="Alt text (optional)" value={alt} onChange={(e) => setAlt(e.target.value)} />
        <div>
          <label htmlFor="img-upload" className="label">Upload</label>
          <input key={fileKey} id="img-upload" type="file" accept="image/jpeg,image/png,image/webp,image/avif" multiple disabled={busy} onChange={(e) => void upload(e.target.files)} className="input" />
          {busy && <p className="mt-1 text-xs text-earth-500" role="status">Uploading…</p>}
        </div>
      </div>
      {!product.images.length ? <EmptyState title="No images yet" text="Upload at least one image before publishing." /> : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {product.images.map((img) => (
            <li key={img.id} className="card overflow-hidden">
              <img src={img.url} alt={img.alt ?? ''} className="aspect-square w-full object-cover" loading="lazy" />
              <div className="space-y-2 p-3 text-sm">
                <select className="input" aria-label="Colour for this image" value={img.variant_color ?? ''} onChange={(e) => void patch(img.id, { variant_color: e.target.value || null })}>
                  <option value="">All colours</option>
                  {colors.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-1 text-xs">Order <input className="input w-16 py-1" type="number" min="0" defaultValue={img.sort_order} onBlur={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n !== img.sort_order) void patch(img.id, { sort_order: n }) }} /></label>
                  <button className="text-burgundy-700 underline" onClick={() => void remove(img)}>Delete</button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
