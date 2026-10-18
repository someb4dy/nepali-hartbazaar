import { callFunction, supabase } from './supabase'
import { validateProductImage } from './adminSchemas'
import type { Category, Coupon, Order, OrderRequest, Product, ProductImage, Refund, Review, ShippingRate, TaxRate, Variant } from './types'

function unwrap<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message)
  return res.data as T
}

/* ------------------------------ dashboard ------------------------------ */
export interface DashboardStats {
  gross_revenue: number; refunded_total: number; orders_total: number; orders_by_status: Record<string, number>
  customers_total: number; low_stock_variants: number; out_of_stock_variants: number
  pending_requests: number; pending_refunds: number; pending_reviews: number
  daily_revenue: { day: string; revenue: number }[]
}
export async function fetchStats(): Promise<DashboardStats> {
  return unwrap<DashboardStats>(await supabase.rpc('admin_dashboard_stats'))
}
export interface CustomerRow { id: string; full_name: string | null; email: string | null; phone: string | null; created_at: string; order_count: number; total_spent: number }
export async function fetchCustomers(search: string): Promise<CustomerRow[]> {
  const term = search.replace(/[%_\\]/g, ' ').trim().slice(0, 80)
  return unwrap<CustomerRow[]>(await supabase.rpc('admin_customers', { p_search: term || null, p_limit: 200, p_offset: 0 }))
}

/* ------------------------------ catalogue ------------------------------ */
export interface AdminProductRow extends Product { category: { name: string } | null }
export async function fetchAdminProducts(search: string): Promise<AdminProductRow[]> {
  let q = supabase.from('products').select('*, category:categories(name)').order('created_at', { ascending: false }).limit(300)
  const term = search.replace(/[%,()*\\_]/g, ' ').trim().slice(0, 80)
  if (term) q = q.or(`name.ilike.%${term}%,sku.ilike.%${term}%`)
  return unwrap<AdminProductRow[]>(await q)
}
export interface AdminProduct extends Product { variants: Variant[]; images: ProductImage[] }
export async function fetchAdminProduct(id: string): Promise<AdminProduct | null> {
  const p = await supabase.from('products').select('*').eq('id', id).maybeSingle()
  if (p.error) throw new Error(p.error.message)
  if (!p.data) return null
  const [v, i] = await Promise.all([
    supabase.from('product_variants').select('*').eq('product_id', id).order('created_at'),
    supabase.from('product_images').select('*').eq('product_id', id).order('sort_order'),
  ])
  return { ...(p.data as Product), variants: unwrap<Variant[]>(v), images: unwrap<ProductImage[]>(i) }
}
export type ProductInput = Pick<Product, 'name' | 'slug' | 'sku' | 'category_id' | 'base_price' | 'description' | 'story' | 'is_published' | 'is_featured'>
  & { sale_percent?: number | null; sale_ends_at?: string | null }
export async function saveProduct(input: ProductInput, id?: string): Promise<string> {
  if (id) { const { error } = await supabase.from('products').update(input).eq('id', id); if (error) throw new Error(dupMsg(error)); return id }
  const res = await supabase.from('products').insert(input).select('id').single()
  if (res.error) throw new Error(dupMsg(res.error))
  return (res.data as { id: string }).id
}
export async function deleteProduct(id: string) {
  const { error } = await supabase.from('products').delete().eq('id', id)
  if (error) throw new Error(error.message)
}
export type VariantInput = Pick<Variant, 'sku' | 'color' | 'size' | 'material' | 'price' | 'stock_quantity' | 'is_active'>
export async function saveVariant(productId: string, v: VariantInput, id?: string) {
  const res = id ? await supabase.from('product_variants').update(v).eq('id', id) : await supabase.from('product_variants').insert({ ...v, product_id: productId })
  if (res.error) throw new Error(dupMsg(res.error))
}
export async function deleteVariant(id: string) {
  const { error } = await supabase.from('product_variants').delete().eq('id', id)
  if (error) throw new Error(error.message)
}
function dupMsg(e: { message: string; code?: string }): string {
  return e.code === '23505' ? 'That slug or SKU is already in use.' : e.message
}

/** Uploads to the public product-images bucket. Type and size are re-enforced by the bucket and storage policies. */
export async function uploadProductImage(productId: string, file: File, variantColor: string | null, alt: string, sortOrder: number) {
  const bad = validateProductImage(file)
  if (bad) throw new Error(bad)
  const ext = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/avif': 'avif' } as Record<string, string>)[file.type]
  const path = `${productId}/${crypto.randomUUID()}.${ext}`
  const up = await supabase.storage.from('product-images').upload(path, file, { contentType: file.type, upsert: false })
  if (up.error) throw new Error(`Upload failed: ${up.error.message}`)
  const url = supabase.storage.from('product-images').getPublicUrl(path).data.publicUrl
  const { error } = await supabase.from('product_images').insert({ product_id: productId, variant_color: variantColor, url, alt: alt || null, sort_order: sortOrder })
  if (error) throw new Error(error.message)
}
export async function updateImage(id: string, patch: { variant_color?: string | null; alt?: string | null; sort_order?: number }) {
  const { error } = await supabase.from('product_images').update(patch).eq('id', id)
  if (error) throw new Error(error.message)
}
export async function deleteImage(img: Pick<ProductImage, 'id' | 'url'>) {
  const { error } = await supabase.from('product_images').delete().eq('id', img.id)
  if (error) throw new Error(error.message)
  const marker = '/product-images/'
  const i = img.url.indexOf(marker)
  if (i >= 0) await supabase.storage.from('product-images').remove([decodeURIComponent(img.url.slice(i + marker.length))]) // best effort
}

export async function fetchAllCategories(): Promise<Category[]> {
  return unwrap<Category[]>(await supabase.from('categories').select('*').order('sort_order'))
}
export async function upsertRow(table: 'categories' | 'banners' | 'shipping_rates' | 'tax_rates', row: Record<string, unknown>, id?: string, idColumn = 'id') {
  const res = id ? await supabase.from(table).update(row).eq(idColumn, id) : await supabase.from(table).insert(row)
  if (res.error) throw new Error(dupMsg(res.error))
}
export async function deleteRow(table: 'categories' | 'banners' | 'shipping_rates' | 'tax_rates', id: string, idColumn = 'id') {
  const { error } = await supabase.from(table).delete().eq(idColumn, id)
  if (error) throw new Error(error.code === '23503' ? 'This item is still in use.' : error.message)
}
export interface BannerRow { id: string; title: string; subtitle: string | null; image_url: string | null; link_url: string | null; cta_label: string | null; sort_order: number; is_active: boolean }
export const fetchAllBanners = async () => unwrap<BannerRow[]>(await supabase.from('banners').select('*').order('sort_order'))

/* ------------------------------ coupons ------------------------------ */
export const fetchAllCoupons = async () => unwrap<Coupon[]>(await supabase.from('coupons').select('*').order('created_at', { ascending: false }))
export async function saveCoupon(row: Record<string, unknown>, id?: string) {
  const res = id ? await supabase.from('coupons').update(row).eq('id', id) : await supabase.from('coupons').insert(row)
  if (res.error) throw new Error(res.error.code === '23505' ? 'That code already exists. Choose another.' : res.error.message)
}
export async function deleteCoupon(id: string) {
  const { error } = await supabase.from('coupons').delete().eq('id', id)
  if (error) throw new Error(error.code === '23503' ? 'This coupon has been used on orders, so it cannot be deleted. Turn it off instead.' : error.message)
}
export const fetchAllShipping = async () => unwrap<ShippingRate[]>(await supabase.from('shipping_rates').select('*').order('created_at'))
export const fetchAllTax = async () => unwrap<TaxRate[]>(await supabase.from('tax_rates').select('*').order('country_code'))
export async function fetchSetting<T>(key: string): Promise<T | null> {
  const r = await supabase.from('store_settings').select('value').eq('key', key).maybeSingle()
  if (r.error) throw new Error(r.error.message)
  return (r.data?.value as T) ?? null
}
export async function saveSetting(key: string, value: unknown, isPublic: boolean) {
  const { error } = await supabase.from('store_settings').upsert({ key, value, is_public: isPublic })
  if (error) throw new Error(error.message)
}

/* ------------------------------ orders ------------------------------ */
export interface AdminOrderFilter { search: string; status: string }
export async function fetchAdminOrders(f: AdminOrderFilter): Promise<Order[]> {
  let q = supabase.from('orders').select('*').order('created_at', { ascending: false }).limit(200)
  if (f.status) q = q.eq('status', f.status)
  const term = f.search.replace(/[%,()*\\_]/g, ' ').trim().slice(0, 80)
  if (term) q = q.or(`order_number.ilike.%${term}%,email.ilike.%${term}%`)
  return unwrap<Order[]>(await q)
}
export interface AdminPayment { id: string; order_id: string; provider: string; provider_reference: string; provider_transaction_id: string | null; status: string; amount: number; currency: string; is_duplicate: boolean; created_at: string }
export async function fetchOrderPayments(orderId: string): Promise<AdminPayment[]> {
  return unwrap<AdminPayment[]>(await supabase.from('payments').select('id,order_id,provider,provider_reference,provider_transaction_id,status,amount,currency,is_duplicate,created_at').eq('order_id', orderId).order('created_at'))
}
export type AdminRefund = Refund & { payment_id: string | null; reason: string | null }
export async function fetchOrderRefunds(orderId: string): Promise<AdminRefund[]> {
  return unwrap<AdminRefund[]>(await supabase.from('refunds').select('id,order_id,payment_id,amount,currency,status,method,reason,failure_reason,created_at,completed_at').eq('order_id', orderId).order('created_at'))
}
export interface AdminRequest extends OrderRequest { order: { order_number: string; total: number; status: string; email: string } | null }
export async function fetchRequests(status: string): Promise<AdminRequest[]> {
  let q = supabase.from('order_requests').select('*, order:orders(order_number,total,status,email)').order('created_at', { ascending: false }).limit(200)
  if (status) q = q.eq('status', status)
  return unwrap<AdminRequest[]>(await q)
}
export async function signedEvidenceUrl(path: string): Promise<string> {
  const r = await supabase.storage.from('order-evidence').createSignedUrl(path, 300)
  if (r.error || !r.data) throw new Error('Could not open that file.')
  return r.data.signedUrl
}

export const adminAction = <T = unknown>(action: string, body: Record<string, unknown> = {}) => callFunction<T>('admin-actions', { action, ...body })

export interface PaymentStatus { paypal: { configured: boolean; mode: string; webhook: boolean }; esewa: { configured: boolean; mode: string }; khalti: { configured: boolean; mode: string }; email: { configured: boolean } }
export const fetchPaymentStatus = () => adminAction<PaymentStatus>('payment_status')

/* ------------------------------ reviews ------------------------------ */
export type AdminReview = Review & { product: { name: string } | null }
export async function fetchAdminReviews(filter: 'pending' | 'all'): Promise<AdminReview[]> {
  let q = supabase.from('reviews').select('*, product:products(name)').order('created_at', { ascending: false }).limit(200)
  if (filter === 'pending') q = q.eq('is_approved', false)
  return unwrap<AdminReview[]>(await q)
}
export async function moderateReview(id: string, approve: boolean) {
  const { error } = await supabase.from('reviews').update({ is_approved: approve }).eq('id', id)
  if (error) throw new Error(error.message)
}
export async function deleteReview(id: string) {
  const { error } = await supabase.from('reviews').delete().eq('id', id)
  if (error) throw new Error(error.message)
}

/* ------------------------------ transactions / reports ------------------------------ */
export interface TransactionRow extends AdminPayment { order: { order_number: string; email: string } | null }
export async function fetchTransactions(from: string, to: string): Promise<TransactionRow[]> {
  let q = supabase.from('payments').select('id,order_id,provider,provider_reference,provider_transaction_id,status,amount,currency,is_duplicate,created_at,order:orders(order_number,email)').order('created_at', { ascending: false }).limit(1000)
  if (from) q = q.gte('created_at', from)
  if (to) q = q.lte('created_at', `${to}T23:59:59.999Z`)
  // PostgREST returns the to-one `order` embed as an object; the untyped client infers an array, so cast.
  return unwrap<TransactionRow[]>((await q) as unknown as { data: TransactionRow[] | null; error: { message: string } | null })
}
/** CSV with formula-injection protection (cells starting with = + - @ are prefixed with a quote). */
export function toCsv(rows: (string | number | boolean | null)[][]): string {
  const cell = (v: string | number | boolean | null) => {
    let s = v === null ? '' : String(v)
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return rows.map((r) => r.map(cell).join(',')).join('\n')
}
