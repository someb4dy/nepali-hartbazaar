import type { CartLine } from './types'

export const MAX_QTY = 20

/** Whole number between 1 and the per-line maximum; NaN and negatives become 1. */
export function clampQty(n: number, max: number = MAX_QTY): number {
  if (!Number.isFinite(n)) return 1
  return Math.max(1, Math.min(max, Math.floor(n)))
}
const cap = (stock?: number): number => (stock === undefined ? MAX_QTY : Math.max(0, Math.min(MAX_QTY, Math.floor(stock))))

export const countItems = (lines: CartLine[]): number => lines.reduce((n, l) => n + l.quantity, 0)

export function addLine(lines: CartLine[], variantId: string, qty = 1, stock?: number): CartLine[] {
  const max = cap(stock)
  if (max < 1) return lines
  const existing = lines.find((l) => l.variant_id === variantId)
  if (existing) return lines.map((l) => (l.variant_id === variantId ? { ...l, quantity: clampQty(l.quantity + qty, max) } : l))
  return [...lines, { variant_id: variantId, quantity: clampQty(qty, max) }]
}

export function setLineQty(lines: CartLine[], variantId: string, qty: number, stock?: number): CartLine[] {
  if (!Number.isFinite(qty) || qty < 1) return lines.filter((l) => l.variant_id !== variantId)
  return lines.map((l) => (l.variant_id === variantId ? { ...l, quantity: clampQty(qty, Math.max(1, cap(stock))) } : l))
}

export const removeLine = (lines: CartLine[], variantId: string): CartLine[] => lines.filter((l) => l.variant_id !== variantId)

/** Merge a guest cart (b) into a stored cart (a): quantities add and are capped. */
export function mergeCarts(a: CartLine[], b: CartLine[]): CartLine[] {
  return b.reduce((acc, l) => addLine(acc, l.variant_id, l.quantity), a)
}

/** Parse untrusted persisted data into valid lines; anything malformed is dropped. */
export function parseStoredCart(raw: string | null): CartLine[] {
  if (!raw) return []
  try {
    const data: unknown = JSON.parse(raw)
    if (!Array.isArray(data)) return []
    const out: CartLine[] = []
    for (const x of data as unknown[]) {
      if (!x || typeof x !== 'object') continue
      const { variant_id, quantity } = x as { variant_id?: unknown; quantity?: unknown }
      if (typeof variant_id !== 'string' || !variant_id || typeof quantity !== 'number' || !Number.isFinite(quantity)) continue
      out.push({ variant_id, quantity: clampQty(quantity) })
    }
    return out
  } catch {
    return []
  }
}
