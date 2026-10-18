import { supabase } from './supabase'
import type {
  Address, AddressInput, Category, Order, OrderEvent, OrderItem, OrderRequest, Product, ProductDetail, ProductImage,
  Refund, RefundPolicy, Review, ShippingRate, TaxRate, Variant,
} from './types'
import { DEFAULT_POLICY, couponErrorMessage, effectiveUnitPrice } from './pricing'

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data as T
}

/* ------------------------------ catalog ------------------------------ */
export interface ProductCardData extends Product { image_url: string | null; hover_image_url: string | null; category_slug?: string | null }

async function withCardImages(products: Product[]): Promise<ProductCardData[]> {
  if (!products.length) return []
  const imgs = unwrap<ProductImage[]>(await supabase.from('product_images').select('*').in('product_id', products.map((p) => p.id)).order('sort_order'))
  return products.map((p) => {
    const mine = imgs.filter((i) => i.product_id === p.id)
    const sorted = [...mine.filter((i) => i.variant_color === null), ...mine.filter((i) => i.variant_color !== null)]
    return { ...p, image_url: sorted[0]?.url ?? null, hover_image_url: sorted[1]?.url ?? null }
  })
}

export async function fetchCategories(): Promise<Category[]> {
  return unwrap<Category[]>(await supabase.from('categories').select('*').eq('is_active', true).order('sort_order'))
}

export type SortKey = 'featured' | 'newest' | 'price_asc' | 'price_desc' | 'rating' | 'best_selling'
export interface ProductFilters {
  category?: string; q?: string; minPrice?: number; maxPrice?: number; inStock?: boolean
  sort?: SortKey; page?: number; pageSize?: number
}
export const PAGE_SIZE = 12

/** Strip characters that would break PostgREST's `or` filter syntax or act as LIKE wildcards. */
export function sanitizeSearch(q: string): string {
  return q.replace(/[%,()*\\_]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)
}

export async function fetchProducts(f: ProductFilters = {}): Promise<{ items: ProductCardData[]; total: number }> {
  const pageSize = f.pageSize ?? PAGE_SIZE
  const page = Math.max(1, f.page ?? 1)
  let q = supabase.from('products').select('*', { count: 'exact' })
  if (f.category) {
    const cat = unwrap<{ id: string }[]>(await supabase.from('categories').select('id').eq('slug', f.category).limit(1))
    if (!cat.length) return { items: [], total: 0 }
    q = q.eq('category_id', cat[0].id)
  }
  const term = f.q ? sanitizeSearch(f.q) : ''
  if (term) q = q.or(`name.ilike.%${term}%,description.ilike.%${term}%`)
  if (f.minPrice !== undefined) q = q.gte('min_price', f.minPrice)
  if (f.maxPrice !== undefined) q = q.lte('min_price', f.maxPrice)
  if (f.inStock) q = q.gt('total_stock', 0)
  switch (f.sort ?? 'featured') {
    case 'newest': q = q.order('created_at', { ascending: false }); break
    case 'price_asc': q = q.order('min_price', { ascending: true }); break
    case 'price_desc': q = q.order('min_price', { ascending: false }); break
    case 'rating': q = q.order('avg_rating', { ascending: false }).order('review_count', { ascending: false }); break
    case 'best_selling': q = q.order('sales_count', { ascending: false }); break
    default: q = q.order('is_featured', { ascending: false }).order('sales_count', { ascending: false })
  }
  const from = (page - 1) * pageSize
  const res = await q.range(from, from + pageSize - 1)
  if (res.error) throw new Error(res.error.message)
  return { items: await withCardImages((res.data ?? []) as Product[]), total: res.count ?? 0 }
}

export async function fetchHomeSections() {
  const [featured, best, newest] = await Promise.all([
    fetchProducts({ sort: 'featured', pageSize: 4 }),
    fetchProducts({ sort: 'best_selling', pageSize: 4 }),
    fetchProducts({ sort: 'newest', pageSize: 4 }),
  ])
  return { featured: featured.items, best: best.items, newest: newest.items }
}

export async function fetchProductBySlug(slug: string): Promise<ProductDetail | null> {
  const res = await supabase.from('products').select('*, category:categories(*)').eq('slug', slug).maybeSingle()
  if (res.error) throw new Error(res.error.message)
  if (!res.data) return null
  const p = res.data as Product & { category: Category | null }
  const [variants, images] = await Promise.all([
    supabase.from('product_variants').select('*').eq('product_id', p.id).eq('is_active', true).order('created_at'),
    supabase.from('product_images').select('*').eq('product_id', p.id).order('sort_order'),
  ])
  return { ...p, variants: unwrap<Variant[]>(variants), images: unwrap<ProductImage[]>(images) }
}

export async function fetchRelated(product: Pick<Product, 'id' | 'category_id'>, limit = 4): Promise<ProductCardData[]> {
  if (!product.category_id) return []
  const res = await supabase.from('products').select('*').eq('category_id', product.category_id).neq('id', product.id)
    .order('sales_count', { ascending: false }).limit(limit)
  return withCardImages(unwrap<Product[]>(res))
}

/** Loads published products by slug, keeping the order of `slugs` (used for "recently viewed"). */
export async function fetchProductsBySlugs(slugs: string[]): Promise<ProductCardData[]> {
  if (!slugs.length) return []
  const rows = unwrap<Product[]>(await supabase.from('products').select('*').in('slug', slugs).eq('is_published', true))
  const bySlug = new Map(rows.map((r) => [r.slug, r]))
  return withCardImages(slugs.map((s) => bySlug.get(s)).filter((p): p is Product => Boolean(p)))
}

export async function fetchReviews(productId: string): Promise<Review[]> {
  return unwrap<Review[]>(await supabase.from('reviews').select('*').eq('product_id', productId).eq('is_approved', true).order('created_at', { ascending: false }).limit(50))
}
export async function fetchHomeReviews(): Promise<(Review & { product_name: string })[]> {
  const res = await supabase.from('reviews').select('*, product:products(name)').eq('is_approved', true).gte('rating', 4).order('created_at', { ascending: false }).limit(3)
  return unwrap<(Review & { product: { name: string } | null })[]>(res).map((r) => ({ ...r, product_name: r.product?.name ?? '' }))
}
export async function submitReview(input: { product_id: string; user_id: string; author_name: string; rating: number; title?: string; body: string }) {
  const { error } = await supabase.from('reviews').insert({ ...input, title: input.title || null })
  if (error) throw new Error(error.code === '42501' || error.message.includes('row-level') ? 'Only customers with a delivered order for this product can review it.' : error.message)
}

export async function fetchBanners() {
  return unwrap<{ id: string; title: string; subtitle: string | null; image_url: string | null; link_url: string | null; cta_label: string | null }[]>(
    await supabase.from('banners').select('*').eq('is_active', true).order('sort_order'))
}

/* ------------------------------ settings ------------------------------ */
export async function fetchPublicSettings(): Promise<{ refundPolicy: RefundPolicy; usdToNpr: number; supportEmail: string }> {
  const res = await supabase.from('store_settings').select('key,value').in('key', ['refund_policy', 'fx', 'store_info'])
  const rows = unwrap<{ key: string; value: Record<string, unknown> }[]>(res)
  const get = (k: string) => rows.find((r) => r.key === k)?.value ?? {}
  return {
    refundPolicy: { ...DEFAULT_POLICY, ...(get('refund_policy') as Partial<RefundPolicy>) },
    usdToNpr: Number((get('fx') as { usd_to_npr?: number }).usd_to_npr ?? 0),
    supportEmail: String((get('store_info') as { support_email?: string }).support_email ?? ''),
  }
}
export async function fetchShippingAndTax(): Promise<{ rates: ShippingRate[]; taxes: TaxRate[] }> {
  const [r, t] = await Promise.all([supabase.from('shipping_rates').select('*').eq('is_active', true), supabase.from('tax_rates').select('*').eq('is_active', true)])
  return { rates: unwrap<ShippingRate[]>(r), taxes: unwrap<TaxRate[]>(t) }
}

/* ------------------------------ forms ------------------------------ */
export async function subscribeNewsletter(email: string) {
  const { error } = await supabase.from('newsletter_subscribers').insert({ email })
  if (error && error.code !== '23505') throw new Error('Could not subscribe. Please check the address and try again.')
}
export async function sendContactMessage(m: { name: string; email: string; subject?: string; message: string }) {
  const { error } = await supabase.from('contact_messages').insert({ ...m, subject: m.subject || null })
  if (error) throw new Error('Could not send your message. Please try again.')
}

/* ------------------------------ cart hydration ------------------------------ */
export interface CartDetail {
  variant: Variant
  product: Pick<Product, 'id' | 'slug' | 'name' | 'base_price' | 'is_published' | 'is_sample' | 'sale_percent' | 'sale_ends_at'>
  image_url: string | null
  /** price shown to the shopper: variant price (or base price) with any running flash sale applied */
  unit_price: number
}
export async function fetchCartDetails(variantIds: string[]): Promise<Record<string, CartDetail>> {
  if (!variantIds.length) return {}
  const vs = unwrap<(Variant & { product: CartDetail['product'] | null })[]>(
    await supabase.from('product_variants')
      .select('*, product:products(id,slug,name,base_price,is_published,is_sample,sale_percent,sale_ends_at)').in('id', variantIds))
  const productIds = [...new Set(vs.map((v) => v.product_id))]
  const imgs = productIds.length ? unwrap<ProductImage[]>(await supabase.from('product_images').select('*').in('product_id', productIds).order('sort_order')) : []
  const out: Record<string, CartDetail> = {}
  for (const v of vs) {
    if (!v.product) continue
    const mine = imgs.filter((i) => i.product_id === v.product_id)
    const img = mine.find((i) => i.variant_color === v.color) ?? mine.find((i) => i.variant_color === null) ?? mine[0]
    const base = v.price ?? v.product.base_price
    out[v.id] = {
      variant: v, product: v.product, image_url: img?.url ?? null,
      unit_price: effectiveUnitPrice(base, v.product.sale_percent, v.product.sale_ends_at),
    }
  }
  return out
}

/**
 * Asks the database whether a coupon is valid for this subtotal and how much it takes off.
 * The database re-checks everything again at checkout; this is only so the shopper sees the saving first.
 */
export async function previewCoupon(code: string, subtotal: number): Promise<{ code: string; discount: number }> {
  const { data, error } = await supabase.rpc('preview_coupon', { p_code: code.trim(), p_subtotal: subtotal })
  if (error) throw new Error(couponErrorMessage(error.message))
  return data as { code: string; discount: number }
}

/* ------------------------------ wishlist ------------------------------ */
export async function fetchWishlistIds(userId: string): Promise<string[]> {
  return unwrap<{ product_id: string }[]>(await supabase.from('wishlist_items').select('product_id').eq('user_id', userId)).map((r) => r.product_id)
}
export async function fetchWishlistProducts(userId: string): Promise<ProductCardData[]> {
  const res = await supabase.from('wishlist_items').select('product:products(*)').eq('user_id', userId).order('created_at', { ascending: false })
  if (res.error) throw new Error(res.error.message)
  const rows = (res.data ?? []) as unknown as { product: Product | null }[]
  return withCardImages(rows.map((r) => r.product).filter((p): p is Product => Boolean(p)))
}
export async function setWishlisted(userId: string, productId: string, on: boolean) {
  const res = on
    ? await supabase.from('wishlist_items').upsert({ user_id: userId, product_id: productId })
    : await supabase.from('wishlist_items').delete().eq('user_id', userId).eq('product_id', productId)
  if (res.error) throw new Error(res.error.message)
}

/* ------------------------------ profile + addresses ------------------------------ */
export async function fetchProfile(userId: string) {
  return unwrap<{ id: string; full_name: string | null; email: string | null; phone: string | null; marketing_opt_in: boolean }>(
    await supabase.from('profiles').select('*').eq('id', userId).single())
}
export async function updateProfile(userId: string, patch: { full_name?: string; phone?: string | null; marketing_opt_in?: boolean }) {
  const { error } = await supabase.from('profiles').update(patch).eq('id', userId)
  if (error) throw new Error(error.message)
}
export async function fetchAddresses(): Promise<Address[]> {
  return unwrap<Address[]>(await supabase.from('addresses').select('*').order('is_default', { ascending: false }).order('created_at'))
}
export async function saveAddress(userId: string, a: AddressInput, id?: string, makeDefault = false) {
  const row = { ...a, user_id: userId, is_default: makeDefault }
  const res = id ? await supabase.from('addresses').update(row).eq('id', id) : await supabase.from('addresses').insert(row)
  if (res.error) throw new Error(res.error.message)
}
export async function deleteAddress(id: string) {
  const { error } = await supabase.from('addresses').delete().eq('id', id)
  if (error) throw new Error(error.message)
}

/* ------------------------------ orders ------------------------------ */
export async function fetchOrders(): Promise<Order[]> {
  return unwrap<Order[]>(await supabase.from('orders').select('*').order('created_at', { ascending: false }))
}
export interface OrderBundle { order: Order; items: OrderItem[]; events: OrderEvent[]; requests: OrderRequest[]; refunds: Refund[] }
export async function fetchOrderBundle(orderId: string): Promise<OrderBundle | null> {
  const o = await supabase.from('orders').select('*').eq('id', orderId).maybeSingle()
  if (o.error) throw new Error(o.error.message)
  if (!o.data) return null
  const [items, events, requests, refunds] = await Promise.all([
    supabase.from('order_items').select('*').eq('order_id', orderId).order('created_at'),
    supabase.from('order_events').select('*').eq('order_id', orderId).order('created_at'),
    supabase.from('order_requests').select('*').eq('order_id', orderId).order('created_at', { ascending: false }),
    supabase.from('refunds').select('id,order_id,amount,currency,status,method,reason,failure_reason,created_at,completed_at').eq('order_id', orderId).order('created_at'),
  ])
  return { order: o.data as Order, items: unwrap<OrderItem[]>(items), events: unwrap<OrderEvent[]>(events), requests: unwrap<OrderRequest[]>(requests), refunds: unwrap<Refund[]>(refunds) }
}
export async function cancelUnpaidOrder(orderId: string) {
  const { error } = await supabase.rpc('cancel_unpaid_order', { p_order: orderId })
  if (error) throw new Error(error.message)
}
export async function submitOrderRequest(p: { order: string; type: 'cancellation' | 'exchange'; reasonCode: string; reason: string; itemUsed: boolean; evidence: string[] }) {
  const { error } = await supabase.rpc('submit_order_request', {
    p_order: p.order, p_type: p.type, p_reason_code: p.reasonCode, p_reason: p.reason, p_item_used: p.itemUsed, p_evidence: p.evidence,
  })
  if (error) throw new Error(error.message)
}
const ALLOWED_EVIDENCE = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
export function validateEvidenceFile(f: File): string | null {
  if (!ALLOWED_EVIDENCE.includes(f.type)) return 'Only JPG, PNG, WebP or PDF files are allowed.'
  if (f.size > 5 * 1024 * 1024) return 'Each file must be 5 MB or smaller.'
  return null
}
export async function uploadEvidence(userId: string, files: File[]): Promise<string[]> {
  const paths: string[] = []
  for (const f of files) {
    const bad = validateEvidenceFile(f)
    if (bad) throw new Error(`${f.name}: ${bad}`)
    const ext = f.type === 'application/pdf' ? 'pdf' : f.type.split('/')[1]
    const path = `${userId}/${crypto.randomUUID()}.${ext}`
    const { error } = await supabase.storage.from('order-evidence').upload(path, f, { contentType: f.type, upsert: false })
    if (error) throw new Error(`Upload failed: ${error.message}`)
    paths.push(path)
  }
  return paths
}
