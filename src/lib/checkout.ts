import type { AddressInput, CartLine } from './types'

const KEY = 'nhb.idem.v1'

/** Stable signature of what is being bought and where it is going. */
export function checkoutSignature(lines: CartLine[], a: Pick<AddressInput, 'country_code' | 'postal_code' | 'line1'>): string {
  const l = [...lines].sort((x, y) => x.variant_id.localeCompare(y.variant_id)).map((x) => `${x.variant_id}:${x.quantity}`).join(',')
  return `${l}|${a.country_code}|${a.postal_code}|${a.line1}`.toLowerCase()
}

interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

/**
 * Reuses the same idempotency key while the checkout contents are unchanged (so double clicks and refreshes
 * can never create two orders) and issues a new key as soon as the cart or address changes.
 */
export function getIdempotencyKey(signature: string, store: Store = sessionStorage, uuid: () => string = () => crypto.randomUUID()): string {
  try {
    const saved = store.getItem(KEY)
    if (saved) { const p = JSON.parse(saved) as { sig: string; key: string }; if (p.sig === signature && p.key) return p.key }
  } catch { /* ignore */ }
  const key = uuid()
  try { store.setItem(KEY, JSON.stringify({ sig: signature, key })) } catch { /* ignore */ }
  return key
}
export function clearIdempotencyKey(store: Store = sessionStorage) { try { store.removeItem(KEY) } catch { /* ignore */ } }
