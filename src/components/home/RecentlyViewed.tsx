import { useState } from 'react'
import { fetchProductsBySlugs, type ProductCardData } from '@/lib/api'
import { useAsync } from '@/lib/useAsync'
import { readRecent } from '@/lib/recent'
import { SectionHeading } from '@/components/ui'
import { ProductGrid } from '@/components/product/ProductCard'

/** Shows the products this browser has opened recently. Renders nothing when there are none. */
export function RecentlyViewed({ exclude, title = 'Pick up where you left off', bare = false }: { exclude?: string; title?: string; bare?: boolean }) {
  const [slugs] = useState(() => readRecent().filter((s) => s !== exclude).slice(0, 4))
  const { data } = useAsync<ProductCardData[]>(() => fetchProductsBySlugs(slugs), [slugs.join('|')])
  if (!slugs.length || !data?.length) return null
  return (
    <section className={bare ? 'pt-20' : 'container-page pt-24'} aria-label="Recently viewed">
      <SectionHeading eyebrow="Recently viewed" title={title} />
      <ProductGrid items={data} />
    </section>
  )
}
