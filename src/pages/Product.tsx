import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { fetchProductBySlug, fetchRelated, fetchReviews, submitReview } from '@/lib/api'
import { rememberRecent } from '@/lib/recent'
import { RecentlyViewed } from '@/components/home/RecentlyViewed'
import { useAsync } from '@/lib/useAsync'
import { Alert, Badge, EmptyState, ErrorState, SampleBadge, Spinner, Stars, TextArea } from '@/components/ui'
import { SalePrice } from '@/components/product/SalePrice'
import { saleActive } from '@/lib/pricing'
import { ProductGrid } from '@/components/product/ProductCard'
import { WishlistButton } from '@/components/product/WishlistButton'
import { useCart } from '@/context/CartContext'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { friendlyError } from '@/lib/supabase'
import { formatDate } from '@/lib/format'
import { reviewSchema } from '@/lib/schemas'
import { galleryFor, initialSelection, optionAvailability, optionValues, resolveVariant, selectOption, variantPrice, type Selection } from '@/lib/variants'
import type { ProductDetail } from '@/lib/types'

function OptionGroup({ label, values, selected, availability, onPick }: { label: string; values: string[]; selected?: string | null; availability: Record<string, boolean>; onPick: (v: string) => void }) {
  if (values.length === 0) return null
  return (
    <fieldset>
      <legend className="label">{label}: <span className="font-normal normal-case tracking-normal text-earth-900">{selected}</span></legend>
      <div className="flex flex-wrap gap-2">
        {values.map((v) => (
          <button key={v} type="button" onClick={() => onPick(v)} aria-pressed={selected === v}
            className={`rounded-sm border px-3.5 py-2 text-sm transition ${selected === v ? 'border-burgundy-700 bg-burgundy-700 text-ivory-50' : 'border-earth-300 hover:border-burgundy-700'} ${!availability[v] ? 'opacity-50 line-through decoration-earth-300' : ''}`}>
            {v}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

function Buy({ p }: { p: ProductDetail }) {
  const cart = useCart(); const toast = useToast(); const nav = useNavigate()
  const [sel, setSel] = useState<Selection>(() => initialSelection(p.variants))
  const [qty, setQty] = useState(1)
  const [active, setActive] = useState(0)
  const variant = resolveVariant(p.variants, sel)
  const price = variantPrice(variant, p.base_price)
  const stock = variant?.stock_quantity ?? 0
  const gallery = useMemo(() => galleryFor(p.images, sel.color), [p.images, sel.color])
  useEffect(() => { setActive(0) }, [sel.color])
  useEffect(() => { setQty((q) => Math.max(1, Math.min(q, Math.max(stock, 1), 20))) }, [stock])
  const pick = (key: 'color' | 'size' | 'material') => (v: string) => setSel((s) => selectOption(p.variants, s, key, v))
  const main = gallery[Math.min(active, gallery.length - 1)]

  function add(goToCart: boolean) {
    if (!variant || stock <= 0) return
    cart.add(variant.id, qty, stock)
    toast.show(`${p.name} added to your cart`, 'success')
    if (goToCart) nav('/cart')
  }
  return (
    <div className="grid gap-10 lg:grid-cols-2">
      <div>
        <div className="relative aspect-square overflow-hidden rounded-sm bg-ivory-200">
          {main ? <img key={main.id} src={main.url} alt={main.alt ?? p.name} className="h-full w-full animate-fade-up object-cover" /> : <div className="flex h-full items-center justify-center text-earth-300">No image</div>}
          <div className="absolute right-3 top-3"><WishlistButton productId={p.id} /></div>
        </div>
        {gallery.length > 1 && (
          <ul className="mt-3 flex gap-2 overflow-x-auto" aria-label="Product images">
            {gallery.map((g, i) => (
              <li key={g.id}><button onClick={() => setActive(i)} aria-label={`Show image ${i + 1}`} aria-current={i === active}
                className={`h-20 w-20 overflow-hidden rounded-sm border-2 ${i === active ? 'border-burgundy-700' : 'border-transparent'}`}><img src={g.url} alt="" className="h-full w-full object-cover" /></button></li>
            ))}
          </ul>
        )}
      </div>
      <div className="space-y-6">
        <div>
          {p.category && <Link to={`/category/${p.category.slug}`} className="eyebrow">{p.category.name}</Link>}
          <h1 className="mt-2 text-4xl sm:text-5xl">{p.name}</h1>
          <div className="mt-3 flex items-center gap-3">
            {p.review_count > 0 ? <Stars value={p.avg_rating} count={p.review_count} /> : <span className="text-xs text-earth-500">No reviews yet</span>}
            {p.is_sample && <SampleBadge />}
          </div>
        </div>
        <div className="flex items-baseline gap-3">
          <SalePrice amount={price} salePercent={p.sale_percent} saleEndsAt={p.sale_ends_at} className="font-serif text-3xl text-earth-900" />
          {saleActive(p.sale_percent, p.sale_ends_at) && (
            <p className="mt-2 text-sm text-burgundy-700">Flash sale: {p.sale_percent}% off until {new Date(p.sale_ends_at as string).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</p>
          )}
          <span className="text-xs text-earth-500">USD · shipping and taxes calculated at checkout</span>
        </div>
        <p className="text-earth-700">{p.description}</p>
        {p.variants.length > 0 && (
          <div className="space-y-5">
            <OptionGroup label="Colour" values={optionValues(p.variants, 'color')} selected={sel.color} availability={optionAvailability(p.variants, sel, 'color')} onPick={pick('color')} />
            <OptionGroup label="Size" values={optionValues(p.variants, 'size')} selected={sel.size} availability={optionAvailability(p.variants, sel, 'size')} onPick={pick('size')} />
            <OptionGroup label="Material" values={optionValues(p.variants, 'material')} selected={sel.material} availability={optionAvailability(p.variants, sel, 'material')} onPick={pick('material')} />
          </div>
        )}
        <div aria-live="polite">
          {!variant ? <Badge tone="bad">Unavailable</Badge> : stock <= 0 ? <Badge tone="bad">Out of stock</Badge> : stock <= 5 ? <Badge tone="warn">Only {stock} left</Badge> : <Badge tone="good">In stock</Badge>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center rounded-sm border border-earth-300">
            <button className="px-3 py-2.5" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Decrease quantity" disabled={qty <= 1}>−</button>
            <span className="w-8 text-center text-sm" aria-live="polite">{qty}</span>
            <button className="px-3 py-2.5" onClick={() => setQty((q) => Math.min(q + 1, Math.min(stock, 20)))} aria-label="Increase quantity" disabled={qty >= Math.min(stock, 20)}>+</button>
          </div>
          <button className="btn-primary flex-1" disabled={!variant || stock <= 0} onClick={() => add(false)}>Add to cart</button>
          <button className="btn-secondary" disabled={!variant || stock <= 0} onClick={() => add(true)}>Buy now</button>
        </div>
        {variant && <p className="text-xs text-earth-500">SKU {variant.sku}</p>}
        {p.story && <div className="rounded-sm bg-ivory-200 p-5 text-sm text-earth-700"><h2 className="mb-1 font-serif text-xl">The story</h2>{p.story}</div>}
      </div>
    </div>
  )
}

function ReviewForm({ productId, onDone }: { productId: string; onDone: () => void }) {
  const { user } = useAuth(); const toast = useToast()
  const [rating, setRating] = useState(5); const [title, setTitle] = useState(''); const [body, setBody] = useState('')
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false)
  if (!user) return <p className="text-sm text-earth-700"><Link className="underline" to="/login">Sign in</Link> to review products you've received.</p>
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null)
    const parsed = reviewSchema.safeParse({ rating, title, body })
    if (!parsed.success) return setErr(parsed.error.issues[0].message)
    setBusy(true)
    try {
      await submitReview({ product_id: productId, user_id: user!.id, author_name: String(user!.user_metadata?.full_name ?? ''), ...parsed.data })
      toast.show('Thank you! Your review will appear after moderation.', 'success'); setTitle(''); setBody(''); onDone()
    } catch (e2) { setErr(friendlyError(e2)) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={submit} className="card space-y-4 p-5" noValidate>
      <h3 className="text-xl">Write a review</h3>
      <fieldset><legend className="label">Rating</legend>
        <div className="flex gap-1">{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" onClick={() => setRating(n)} aria-label={`${n} star${n > 1 ? 's' : ''}`} aria-pressed={rating === n} className={`text-2xl ${n <= rating ? 'text-gold-500' : 'text-earth-100'}`}>★</button>)}</div>
      </fieldset>
      <div><label className="label" htmlFor="rt">Title (optional)</label><input id="rt" className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} /></div>
      <TextArea label="Your review" value={body} onChange={(e) => setBody(e.target.value)} />
      {err && <Alert>{err}</Alert>}
      <button className="btn-primary" disabled={busy}>{busy ? 'Submitting…' : 'Submit review'}</button>
    </form>
  )
}

export default function Product() {
  const { slug = '' } = useParams()
  const { data: p, loading, error, reload } = useAsync(() => fetchProductBySlug(slug), [slug])
  const related = useAsync(() => (p ? fetchRelated(p) : Promise.resolve([])), [p?.id])
  const reviews = useAsync(() => (p ? fetchReviews(p.id) : Promise.resolve([])), [p?.id])
  useEffect(() => { if (p) rememberRecent(p.slug) }, [p])
  if (loading) return <Spinner />
  if (error) return <div className="container-page py-16"><ErrorState message={error} onRetry={reload} /></div>
  if (!p) return <EmptyState title="Product not found" text="It may have been removed or is no longer available." action={<Link to="/shop" className="btn-primary">Back to shop</Link>} />
  return (
    <div className="container-page py-10">
      <nav aria-label="Breadcrumb" className="mb-6 text-xs text-earth-500"><Link to="/">Home</Link> / <Link to="/shop">Shop</Link>{p.category && <> / <Link to={`/category/${p.category.slug}`}>{p.category.name}</Link></>}</nav>
      <Buy key={p.id} p={p} />
      <section className="mt-20 grid gap-10 lg:grid-cols-[1fr,24rem]" aria-labelledby="rev">
        <div>
          <h2 id="rev" className="text-3xl">Reviews</h2>
          {reviews.loading ? <Spinner /> : !reviews.data?.length ? <p className="mt-4 text-sm text-earth-700">No reviews yet.</p> : (
            <ul className="mt-6 divide-y divide-earth-100">
              {reviews.data.map((r) => (
                <li key={r.id} className="py-5">
                  <div className="flex items-center gap-3"><Stars value={r.rating} />{r.verified_purchase && <Badge tone="good">Verified buyer</Badge>}{r.is_sample && <SampleBadge />}</div>
                  {r.title && <h3 className="mt-2 font-serif text-xl">{r.title}</h3>}
                  <p className="mt-1 text-sm text-earth-700">{r.body}</p>
                  <p className="mt-2 text-xs text-earth-500">{r.author_name} · {formatDate(r.created_at)}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
        <ReviewForm productId={p.id} onDone={reviews.reload} />
      </section>
      {!!related.data?.length && <section className="mt-20"><h2 className="mb-8 text-3xl">You may also love</h2><ProductGrid items={related.data} /></section>}
      <RecentlyViewed exclude={p.slug} title="Recently viewed" bare />
    </div>
  )
}
