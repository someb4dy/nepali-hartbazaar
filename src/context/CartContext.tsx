import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { supabase } from '@/lib/supabase'
import { addLine, countItems, mergeCarts, parseStoredCart, removeLine, setLineQty } from '@/lib/cart'
import type { CartLine } from '@/lib/types'
import { useAuth } from './AuthContext'

const KEY = 'nhb.cart.v1'
interface CartState {
  lines: CartLine[]; count: number; ready: boolean
  add: (variantId: string, qty?: number, stock?: number) => void
  setQty: (variantId: string, qty: number, stock?: number) => void
  remove: (variantId: string) => void
  clear: () => void
}
const Ctx = createContext<CartState | null>(null)
export function useCart(): CartState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useCart must be used inside <CartProvider>')
  return v
}

function readLocal(): CartLine[] { try { return parseStoredCart(localStorage.getItem(KEY)) } catch { return [] } }
function writeLocal(lines: CartLine[]) { try { localStorage.setItem(KEY, JSON.stringify(lines)) } catch { /* storage unavailable */ } }

async function fetchServerCart(userId: string): Promise<CartLine[]> {
  const { data } = await supabase.from('carts').select('id, cart_items(variant_id, quantity)').eq('user_id', userId).maybeSingle()
  return ((data as { cart_items?: CartLine[] } | null)?.cart_items ?? []).map((i) => ({ variant_id: i.variant_id, quantity: i.quantity }))
}
async function pushServerCart(userId: string, lines: CartLine[]) {
  const { data: cart, error } = await supabase.from('carts').upsert({ user_id: userId }, { onConflict: 'user_id' }).select('id').single()
  if (error || !cart) return
  const keep = lines.map((l) => l.variant_id)
  const del = supabase.from('cart_items').delete().eq('cart_id', cart.id)
  await (keep.length ? del.not('variant_id', 'in', `(${keep.join(',')})`) : del)
  if (lines.length) await supabase.from('cart_items').upsert(lines.map((l) => ({ cart_id: cart.id, variant_id: l.variant_id, quantity: l.quantity })), { onConflict: 'cart_id,variant_id' })
}

export function CartProvider({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  const [lines, setLines] = useState<CartLine[]>(readLocal)
  const [ready, setReady] = useState(false)
  const userId = user?.id ?? null
  const syncedFor = useRef<string | null>(null)

  // on sign-in: merge the guest cart with the saved server cart
  useEffect(() => {
    if (loading) return
    if (!userId) { syncedFor.current = null; setReady(true); return }
    if (syncedFor.current === userId) return
    syncedFor.current = userId
    let alive = true
    ;(async () => {
      try {
        const server = await fetchServerCart(userId)
        const merged = mergeCarts(server, readLocal())
        if (!alive) return
        setLines(merged); writeLocal(merged)
        await pushServerCart(userId, merged)
      } catch { /* keep local cart */ }
      if (alive) setReady(true)
    })()
    return () => { alive = false }
  }, [userId, loading])

  const commit = useCallback((next: CartLine[]) => {
    setLines(next); writeLocal(next)
    if (userId) void pushServerCart(userId, next)
  }, [userId])

  const value = useMemo<CartState>(() => ({
    lines, count: countItems(lines), ready,
    add: (id, qty = 1, stock) => commit(addLine(lines, id, qty, stock)),
    setQty: (id, qty, stock) => commit(setLineQty(lines, id, qty, stock)),
    remove: (id) => commit(removeLine(lines, id)),
    clear: () => commit([]),
  }), [lines, ready, commit])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}
