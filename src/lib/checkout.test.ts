import { describe, expect, it } from 'vitest'
import { checkoutSignature, clearIdempotencyKey, getIdempotencyKey } from './checkout'

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } }
const addr = { country_code: 'US', postal_code: '94105', line1: '1 Main St' }

describe('idempotency key', () => {
  it('is stable for identical checkouts and independent of line order', () => {
    const s = mem(); let n = 0
    const next = () => `key-${++n}`
    const a = getIdempotencyKey(checkoutSignature([{ variant_id: 'a', quantity: 1 }, { variant_id: 'b', quantity: 2 }], addr), s, next)
    const b = getIdempotencyKey(checkoutSignature([{ variant_id: 'b', quantity: 2 }, { variant_id: 'a', quantity: 1 }], addr), s, next)
    expect(a).toBe(b)
  })
  it('changes when quantities or destination change', () => {
    const s = mem(); let n = 0
    const next = () => `key-${++n}`
    const a = getIdempotencyKey(checkoutSignature([{ variant_id: 'a', quantity: 1 }], addr), s, next)
    const b = getIdempotencyKey(checkoutSignature([{ variant_id: 'a', quantity: 2 }], addr), s, next)
    const c = getIdempotencyKey(checkoutSignature([{ variant_id: 'a', quantity: 2 }], { ...addr, country_code: 'GB' }), s, next)
    expect(new Set([a, b, c]).size).toBe(3)
  })
  it('clears after a completed order', () => {
    const s = mem(); let n = 0
    const next = () => `key-${++n}`
    const sig = checkoutSignature([{ variant_id: 'a', quantity: 1 }], addr)
    const a = getIdempotencyKey(sig, s, next); clearIdempotencyKey(s)
    expect(getIdempotencyKey(sig, s, next)).not.toBe(a)
  })
  it('survives corrupt storage', () => {
    const s = mem(); s.setItem('nhb.idem.v1', '{bad')
    expect(getIdempotencyKey('x', s, () => 'fresh')).toBe('fresh')
  })
})
