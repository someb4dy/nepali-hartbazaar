import { z, type ZodError } from 'zod'

/** First message per field, keyed by dotted path, for inline form errors. */
export function fieldErrors(err: ZodError): Record<string, string> {
  const out: Record<string, string> = {}
  for (const i of err.issues) { const k = i.path.join('.') || '_'; if (!(k in out)) out[k] = i.message }
  return out
}

export const identifierKind = (v: string): 'email' | 'phone' => (v.includes('@') ? 'email' : 'phone')

const emailRe = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
// E.164: + followed by 8-15 digits (spaces and dashes are tolerated and stripped)
const e164 = /^\+[1-9]\d{7,14}$/

export const phoneSchema = z.string().trim().transform((v) => v.replace(/[\s-]/g, ''))
  .pipe(z.string().regex(e164, 'Use international format, e.g. +14155550123'))

export const emailSchema = z.string().trim().toLowerCase().max(254).regex(emailRe, 'Enter a valid email address')

/** Email or E.164 phone. Output is the normalised string. */
export const identifierSchema = z.string().trim().min(3, 'Enter your email or phone').superRefine((v, ctx) => {
  const ok = identifierKind(v) === 'email' ? emailRe.test(v) : e164.test(v.replace(/[\s-]/g, ''))
  if (!ok) ctx.addIssue({ code: 'custom', message: identifierKind(v) === 'email' ? 'Enter a valid email address' : 'Phone numbers need the country code, e.g. +9779812345678' })
}).transform((v) => (identifierKind(v) === 'email' ? v.toLowerCase() : v.replace(/[\s-]/g, '')))

export const passwordSchema = z.string()
  .min(10, 'Use at least 10 characters')
  .max(72, 'Use at most 72 characters')
  .refine((p) => /[a-z]/.test(p) && /[A-Z]/.test(p) && /\d/.test(p), 'Include upper-case, lower-case and a number')

export const otpSchema = z.string().trim().regex(/^\d{6,8}$/, 'Enter the numeric code you received')

export const loginSchema = z.object({ identifier: identifierSchema, password: z.string().min(1, 'Enter your password') })

export const registerSchema = z.object({
  full_name: z.string().trim().min(2, 'Enter your full name').max(120),
  identifier: identifierSchema,
  password: passwordSchema,
  confirm: z.string(),
  accept_terms: z.literal(true, { errorMap: () => ({ message: 'You must accept the Terms and Privacy Policy' }) }),
}).refine((d) => d.password === d.confirm, { path: ['confirm'], message: 'Passwords do not match' })

const optionalText = (max: number) => z.string().trim().max(max).nullish().transform((v) => (v ? v : null))

export const addressSchema = z.object({
  label: optionalText(40),
  full_name: z.string().trim().min(2, 'Full name is required').max(120),
  phone: phoneSchema,
  line1: z.string().trim().min(3, 'Address is required').max(160),
  line2: optionalText(160),
  city: z.string().trim().min(1, 'City is required').max(80),
  state: optionalText(80),
  postal_code: z.string().trim().min(2, 'Postal code is required').max(16),
  country_code: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Select a country'),
})
export type AddressForm = z.infer<typeof addressSchema>

export const contactSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  email: emailSchema,
  subject: z.string().trim().max(200).optional(),
  message: z.string().trim().min(10, 'Please write at least 10 characters').max(4000),
})

export const reviewSchema = z.object({
  rating: z.number().int().min(1, 'Choose a rating').max(5),
  title: z.string().trim().max(120).optional(),
  body: z.string().trim().min(10, 'Please write at least 10 characters').max(2000),
})

export const requestSchema = z.object({
  type: z.enum(['cancellation', 'exchange']),
  reason_code: z.enum(['changed_mind', 'incorrect_item', 'damaged', 'other']),
  reason: z.string().trim().min(10, 'Please explain in at least 10 characters').max(2000),
  item_used: z.boolean(),
})

export const newsletterSchema = z.object({ email: emailSchema })
