import { z } from 'zod'

export const slugify = (s: string): string =>
  s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)

const money = z.coerce.number({ invalid_type_error: 'Enter a number' }).min(0, 'Must be 0 or more').max(1_000_000).transform((n) => Math.round(n * 100) / 100)
const text = (max: number) => z.string().trim().max(max)
const optional = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null))

export const productSchema = z.object({
  name: text(160).min(2, 'Name is required'),
  slug: z.string().trim().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Lowercase letters, numbers and dashes only'),
  sku: text(60).min(2, 'SKU is required'),
  category_id: z.string().uuid().nullish().transform((v) => v ?? null),
  base_price: money,
  description: text(5000),
  story: optional(5000),
  is_published: z.boolean(),
  is_featured: z.boolean(),
})
export type ProductForm = z.infer<typeof productSchema>

export const variantSchema = z.object({
  sku: text(60).min(2, 'SKU is required'),
  color: optional(40), size: optional(40), material: optional(60),
  price: z.union([z.literal(''), z.null(), z.undefined(), money]).transform((v) => (v === '' || v == null ? null : v)),
  stock_quantity: z.coerce.number().int('Whole number').min(0, 'Cannot be negative').max(100000),
  is_active: z.boolean(),
})
export type VariantForm = z.infer<typeof variantSchema>

/** Flash sale on a product. Empty percent = no sale; a sale always needs an end time. */
export const saleSchema = z.object({
  sale_percent: z.union([z.literal(''), z.null(), z.undefined(), z.coerce.number({ invalid_type_error: 'Enter a number' }).int('Whole percent only').min(1, 'At least 1%').max(90, 'At most 90%')])
    .transform((v) => (v === '' || v == null ? null : v)),
  sale_ends_at: z.string().trim().nullish().transform((v) => (v ? v : null))
    .refine((v) => v === null || !Number.isNaN(Date.parse(v)), 'Enter a valid date and time')
    .transform((v) => (v ? new Date(v).toISOString() : null)),
}).refine((s) => s.sale_percent === null || s.sale_ends_at !== null, { path: ['sale_ends_at'], message: 'Set when the sale ends' })

/** Local "YYYY-MM-DDTHH:mm" for <input type="datetime-local">. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

const optionalDate = z.string().trim().nullish().transform((v) => (v ? v : null))
  .refine((v) => v === null || !Number.isNaN(Date.parse(v)), 'Enter a valid date and time')

export const couponSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,32}$/, '3–32 letters or numbers. Dashes and underscores allowed, no spaces.'),
  kind: z.enum(['percent', 'amount']),
  value: z.coerce.number({ invalid_type_error: 'Enter a number' }).positive('Enter a value above 0').max(1_000_000),
  min_subtotal: money,
  max_uses: z.union([z.literal(''), z.null(), z.undefined(), z.coerce.number().int('Whole number').min(1, 'At least 1')])
    .transform((v) => (v === '' || v == null ? null : v)),
  starts_at: optionalDate,
  ends_at: optionalDate,
  is_active: z.boolean(),
}).refine((c) => c.kind !== 'percent' || c.value <= 100, { path: ['value'], message: 'A percentage must be 100 or less' })
  .refine((c) => !c.starts_at || !c.ends_at || Date.parse(c.ends_at) > Date.parse(c.starts_at), { path: ['ends_at'], message: 'Must be after the start time' })

export type CouponForm = z.infer<typeof couponSchema>
/** Maps the validated form onto the coupons table (exactly one of percent_off / amount_off is set). */
export function couponRow(c: CouponForm) {
  const iso = (v: string | null) => (v ? new Date(v).toISOString() : null)
  return {
    code: c.code,
    percent_off: c.kind === 'percent' ? c.value : null,
    amount_off: c.kind === 'amount' ? c.value : null,
    min_subtotal: c.min_subtotal, max_uses: c.max_uses,
    starts_at: iso(c.starts_at), ends_at: iso(c.ends_at), is_active: c.is_active,
  }
}

export const categorySchema = z.object({
  name: text(80).min(2, 'Name is required'),
  slug: z.string().trim().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Lowercase letters, numbers and dashes only'),
  description: optional(500), image_url: optional(500),
  sort_order: z.coerce.number().int().min(0).max(1000), is_active: z.boolean(),
})
export const bannerSchema = z.object({
  title: text(120).min(2, 'Title is required'), subtitle: optional(240), image_url: optional(500),
  link_url: optional(300).refine((v) => v === null || v.startsWith('/') || /^https?:\/\//i.test(v), 'Use a path like /shop or an http(s) link'),
  cta_label: optional(40), sort_order: z.coerce.number().int().min(0).max(1000), is_active: z.boolean(),
})
export const shippingRateSchema = z.object({
  name: text(80).min(2, 'Name is required'),
  country_codes: z.string().trim().transform((s) => s.split(/[\s,]+/).map((c) => c.toUpperCase()).filter(Boolean))
    .refine((a) => a.every((c) => /^[A-Z]{2}$/.test(c)), 'Use 2-letter country codes, e.g. US, GB (empty = everywhere else)'),
  base_price: money, per_additional_item: money,
  free_over: z.union([z.literal(''), z.null(), z.undefined(), money]).transform((v) => (v === '' || v == null ? null : v)),
  est_days_min: z.coerce.number().int().min(0).max(120).nullish(), est_days_max: z.coerce.number().int().min(0).max(120).nullish(),
  is_active: z.boolean(),
})
export const taxRateSchema = z.object({
  country_code: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code'),
  label: text(40).min(1, 'Label is required'),
  percent: z.coerce.number().min(0, 'Must be 0 or more').max(100, 'Must be 100 or less'),
  is_active: z.boolean(),
})
export const refundPolicySchema = z.object({
  pre_shipping_refund_pct: z.coerce.number().min(0).max(100),
  post_shipping_fee_pct: z.coerce.number().min(0).max(100),
  exchange_window_days: z.coerce.number().int().min(0).max(365),
  exclude_used_products: z.boolean(),
  notes: optional(500),
})
export const fxSchema = z.object({ usd_to_npr: z.coerce.number().min(0, 'Must be 0 or more').max(1000), note: optional(200) })

export const trackingSchema = z.object({
  carrier: text(80).min(2, 'Carrier is required'),
  tracking_number: text(80).min(3, 'Tracking number is required'),
  tracking_url: z.string().trim().max(500).optional().transform((v) => v || undefined)
    .refine((v) => v === undefined || /^https?:\/\//i.test(v), 'Must start with http:// or https://'),
})

const ALLOWED_IMG = ['image/jpeg', 'image/png', 'image/webp', 'image/avif']
export function validateProductImage(f: Pick<File, 'type' | 'size' | 'name'>): string | null {
  if (!ALLOWED_IMG.includes(f.type)) return `${f.name}: only JPG, PNG, WebP or AVIF images are allowed.`
  if (f.size > 5 * 1024 * 1024) return `${f.name}: images must be 5 MB or smaller.`
  return null
}
