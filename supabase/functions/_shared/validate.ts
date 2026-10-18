import { z } from 'zod'

const uuid = z.string().uuid()
export const addressSchema = z.object({
  label: z.string().trim().max(40).nullish().transform((v) => v || null),
  full_name: z.string().trim().min(2).max(120),
  phone: z.string().trim().regex(/^\+[1-9]\d{7,14}$/, 'phone must be E.164'),
  line1: z.string().trim().min(3).max(200),
  line2: z.string().trim().max(200).nullish().transform((v) => v || null),
  city: z.string().trim().min(1).max(100),
  state: z.string().trim().max(100).nullish().transform((v) => v || null),
  postal_code: z.string().trim().min(2).max(20),
  country_code: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
})

export const placeSchema = z.object({
  // prices are deliberately NOT accepted: the database prices every line itself
  items: z.array(z.object({ variant_id: uuid, quantity: z.number().int().min(1).max(20) })).min(1).max(50),
  address: addressSchema,
  email: z.string().trim().toLowerCase().email().max(254),
  phone: z.string().trim().regex(/^\+[1-9]\d{7,14}$/),
  idempotency_key: z.string().min(8).max(100),
  provider: z.enum(['paypal', 'esewa', 'khalti', 'cod']),
  // optional coupon code; validated and priced by the database
  coupon: z.string().trim().max(40).optional().transform((c) => (c ? c : undefined)),
})
export const retrySchema = z.object({ order_id: uuid, provider: z.enum(['paypal', 'esewa', 'khalti']) })
export const verifySchema = z.object({
  order_id: uuid,
  provider: z.enum(['paypal', 'esewa', 'khalti']),
  params: z.record(z.string().max(4000)).default({}),
})
