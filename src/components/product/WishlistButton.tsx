import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { fetchWishlistIds, setWishlisted } from '@/lib/api'
import { useAuth } from '@/context/AuthContext'
import { useToast } from '@/context/ToastContext'
import { friendlyError } from '@/lib/supabase'

// one shared cache per signed-in user so a grid of cards makes a single request
let cache: { userId: string; ids: Set<string>; promise: Promise<Set<string>> } | null = null
const listeners = new Set<() => void>()
function load(userId: string) {
  if (!cache || cache.userId !== userId) {
    const ids = new Set<string>()
    cache = { userId, ids, promise: fetchWishlistIds(userId).then((r) => { r.forEach((x) => ids.add(x)); return ids }).catch(() => ids) }
  }
  return cache.promise
}

export function WishlistButton({ productId }: { productId: string }) {
  const { user } = useAuth()
  const nav = useNavigate(); const loc = useLocation(); const toast = useToast()
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (!user) { setOn(false); return }
    let alive = true
    const sync = () => cache && alive && setOn(cache.ids.has(productId))
    load(user.id).then(sync); listeners.add(sync)
    return () => { alive = false; listeners.delete(sync) }
  }, [user, productId])

  async function toggle(e: React.MouseEvent) {
    e.preventDefault(); e.stopPropagation()
    if (!user) { nav('/login', { state: { from: loc.pathname } }); return }
    const next = !on
    setOn(next)
    try {
      await setWishlisted(user.id, productId, next)
      if (cache) { next ? cache.ids.add(productId) : cache.ids.delete(productId); listeners.forEach((l) => l()) }
      toast.show(next ? 'Saved to your wishlist' : 'Removed from your wishlist', 'success')
    } catch (err) { setOn(!next); toast.show(friendlyError(err), 'error') }
  }
  return (
    <button onClick={toggle} aria-pressed={on} aria-label={on ? 'Remove from wishlist' : 'Add to wishlist'}
      className="flex h-9 w-9 items-center justify-center rounded-full bg-ivory-50/90 text-burgundy-700 shadow-card transition hover:scale-110">
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M12 21s-7-4.6-9.3-9A5.3 5.3 0 0 1 12 6.5 5.3 5.3 0 0 1 21.3 12C19 16.4 12 21 12 21Z" /></svg>
    </button>
  )
}
