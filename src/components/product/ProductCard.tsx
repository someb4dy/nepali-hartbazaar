import { Link } from 'react-router-dom'
import type { ProductCardData } from '@/lib/api'
import { SampleBadge, Stars } from '@/components/ui'
import { saleActive } from '@/lib/pricing'
import { SalePrice, SaleBadge } from './SalePrice'
import { WishlistButton } from './WishlistButton'

export function ProductCard({ p }: { p: ProductCardData }) {
  const out = p.total_stock <= 0
  const onSale = saleActive(p.sale_percent, p.sale_ends_at)
  return (
    <article className="group relative">
      <Link to={`/product/${p.slug}`} className="block">
        <div className="relative aspect-square overflow-hidden rounded-sm bg-ivory-200">
          {p.image_url && <img src={p.image_url} alt={p.name} loading="lazy" className={`h-full w-full object-cover transition duration-500 ${p.hover_image_url ? 'group-hover:opacity-0' : 'group-hover:scale-105'}`} />}
          {p.hover_image_url && <img src={p.hover_image_url} alt="" loading="lazy" aria-hidden className="absolute inset-0 h-full w-full object-cover opacity-0 transition duration-500 group-hover:opacity-100" />}
          {out && <span className="absolute left-2 top-2 rounded-sm bg-earth-900 px-2 py-1 text-[11px] uppercase tracking-wider text-ivory-50">Sold out</span>}
          {!out && p.total_stock <= 5 && <span className="absolute left-2 top-2 rounded-sm bg-terracotta-500 px-2 py-1 text-[11px] uppercase tracking-wider text-white">Only {p.total_stock} left</span>}
          {onSale && <SaleBadge percent={Number(p.sale_percent)} />}
        </div>
        <div className="mt-3 space-y-1">
          <h3 className="font-serif text-lg leading-snug text-earth-900 group-hover:text-burgundy-700">{p.name}</h3>
          <div className="flex items-center justify-between">
            <SalePrice amount={p.min_price} salePercent={p.sale_percent} saleEndsAt={p.sale_ends_at} className="text-sm font-medium text-earth-700" />
            {p.review_count > 0 && <Stars value={p.avg_rating} count={p.review_count} />}
          </div>
          {p.is_sample && <SampleBadge />}
        </div>
      </Link>
      <div className="absolute right-2 top-2"><WishlistButton productId={p.id} /></div>
    </article>
  )
}
export function ProductGrid({ items }: { items: ProductCardData[] }) {
  return <div className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4">{items.map((p) => <ProductCard key={p.id} p={p} />)}</div>
}
