import { describe, expect, it } from 'vitest'
import { addressSchema, identifierKind, loginSchema, passwordSchema, registerSchema } from './schemas'

describe('auth validation', () => {
  it('accepts email or E.164 phone identifiers', () => {
    expect(loginSchema.safeParse({ identifier: 'a@b.co', password: 'x' }).success).toBe(true)
    expect(loginSchema.safeParse({ identifier: '+9779812345678', password: 'x' }).success).toBe(true)
    expect(loginSchema.safeParse({ identifier: '9812345678', password: 'x' }).success).toBe(false)
    expect(identifierKind('+977981')).toBe('phone')
    expect(identifierKind('a@b.co')).toBe('email')
  })
  it('enforces password strength', () => {
    expect(passwordSchema.safeParse('short1A').success).toBe(false)
    expect(passwordSchema.safeParse('alllowercase123').success).toBe(false)
    expect(passwordSchema.safeParse('GoodPassw0rd!').success).toBe(true)
  })
  it('register requires matching passwords and accepted terms', () => {
    const base = { full_name: 'Anita K', identifier: 'a@b.co', password: 'GoodPassw0rd!', confirm: 'GoodPassw0rd!', accept_terms: true as const }
    expect(registerSchema.safeParse(base).success).toBe(true)
    expect(registerSchema.safeParse({ ...base, confirm: 'nope' }).success).toBe(false)
    expect(registerSchema.safeParse({ ...base, accept_terms: false }).success).toBe(false)
  })
})

describe('address validation', () => {
  const good = { full_name: 'Anita K', phone: '+14155550123', line1: '1 Main St', city: 'SF', postal_code: '94105', country_code: 'us' }
  it('normalises country code and optional fields', () => {
    const r = addressSchema.parse(good)
    expect(r.country_code).toBe('US')
    expect(r.line2).toBeNull()
  })
  it('rejects missing required fields', () => {
    expect(addressSchema.safeParse({ ...good, city: '' }).success).toBe(false)
    expect(addressSchema.safeParse({ ...good, phone: '555' }).success).toBe(false)
  })
})
