import { useEffect, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { fetchCategories, fetchProducts, PAGE_SIZE, type SortKey } from '@/lib/api'
import { useAsync } from '@/lib/useAsync'
import { EmptyState, ErrorState, Pagination, Spinner } from '@/components/ui'
import { ProductGrid } from '@/components/product/ProductCard'

const SORTS: { value: SortKey; label: string }[] = [
  { value: 'featured', label: 'Featured' }, { value: 'newest', label: 'Newest' }, { value: 'best_selling', label: 'Best selling' },
  { value: 'rating', label: 'Top rated' }, { value: 'price_asc', label: 'Price: low to high' }, { value: 'price_desc', label: 'Price: high to low' },
]
const num = (s: string | null) => { if (s === null || s === '') return undefined; const n = Number(s); return Number.isFinite(n) && n >= 0 ? n : undefined }

export default function Shop({ mode = 'shop' }: { mode?: 'shop' | 'category' | 'search' }) {
  const params = useParams()
  const [sp, setSp] = useSearchParams()
  const category = mode === 'category' ? params.slug : sp.get('category') ?? undefined
  const q = mode === 'search' ? sp.get('q') ?? '' : undefined
  const sort = (SORTS.some((s) => s.value === sp.get('sort')) ? sp.get('sort') : 'featured') as SortKey
  const page = Math.max(1, Number(sp.get('page')) || 1)
  const min = num(sp.get('min')); const max = num(sp.get('max'))
  const inStock = sp.get('stock') === '1'
  const [minIn, setMinIn] = useState(sp.get('min') ?? ''); const [maxIn, setMaxIn] = useState(sp.get('max') ?? '')
  useEffect(() => { setMinIn(sp.get('min') ?? ''); setMaxIn(sp.get('max') ?? '') }, [sp])

  const cats = useAsync(fetchCategories, [])
  const { data, loading, error, reload } = useAsync(
    () => fetchProducts({ category, q, minPrice: min, maxPrice: max, inStock, sort, page }),
    [category, q, min, max, inStock, sort, page])

  function update(patch: Record<string, string | null>) {
    const next = new URLSearchParams(sp)
    for (const [k, v] of Object.entries(patch)) { if (v === null || v === '') next.delete(k); else next.set(k, v) }
    if (!('page' in patch)) next.delete('page')
    setSp(next, { replace: true })
  }
  const activeCat = cats.data?.find((c) => c.slug === category)
  const title = mode === 'search' ? `Results for “${q}”` : activeCat?.name ?? 'All crafts'
  const hasFilters = min !== undefined || max !== undefined || inStock

  return (
    <div className="container-page py-12">
      <div className="mb-10 text-center">
        <p className="eyebrow mb-2">{mode === 'search' ? 'Search' : 'Shop'}</p>
        <h1 className="text-4xl sm:text-5xl">{title}</h1>
        {activeCat?.description && <p className="mx-auto mt-3 max-w-xl text-sm text-earth-700">{activeCat.description}</p>}
      </div>
      <div className="grid gap-10 lg:grid-cols-[14rem,1fr]">
        <aside aria-label="Filters" className="space-y-8 text-sm">
          <div>
            <h2 className="mb-3 font-sans text-xs font-semibold uppercase tracking-wider text-earth-700">Category</h2>
            <ul className="space-y-2">
              <li><Link className={!category ? 'font-medium text-burgundy-700' : 'text-earth-700 hover:text-burgundy-700'} to="/shop">All</Link></li>
              {(cats.data ?? []).map((c) => (
                <li key={c.id}><Link className={category === c.slug ? 'font-medium text-burgundy-700' : 'text-earth-700 hover:text-burgundy-700'} to={`/category/${c.slug}`}>{c.name}</Link></li>
              ))}
            </ul>
          </div>
          <form onSubmit={(e) => { e.preventDefault(); update({ min: minIn, max: maxIn }) }}>
            <h2 className="mb-3 font-sans text-xs font-semibold uppercase tracking-wider text-earth-700">Price (USD)</h2>
            <div className="flex items-center gap-2">
              <label className="sr-only" htmlFor="pmin">Minimum price</label>
              <input id="pmin" className="input" inputMode="decimal" placeholder="Min" value={minIn} onChange={(e) => setMinIn(e.target.value)} />
              <span>–</span>
              <label className="sr-only" htmlFor="pmax">Maximum price</label>
              <input id="pmax" className="input" inputMode="decimal" placeholder="Max" value={maxIn} onChange={(e) => setMaxIn(e.target.value)} />
            </div>
            <button className="btn-secondary mt-3 w-full">Apply</button>
          </form>
          <label className="flex items-center gap-2"><input type="checkbox" checked={inStock} onChange={(e) => update({ stock: e.target.checked ? '1' : null })} /> In stock only</label>
          {hasFilters && <button className="text-xs text-burgundy-700 underline" onClick={() => update({ min: null, max: null, stock: null })}>Clear filters</button>}
        </aside>
        <section aria-live="polite">
          <div className="mb-6 flex items-center justify-between border-b border-earth-100 pb-3 text-sm">
            <span className="text-earth-700">{loading ? 'Loading…' : `${data?.total ?? 0} item${data?.total === 1 ? '' : 's'}`}</span>
            <label className="flex items-center gap-2">
              <span className="text-earth-500">Sort</span>
              <select className="rounded-sm border border-earth-300 bg-white px-2 py-1.5" value={sort} onChange={(e) => update({ sort: e.target.value })}>
                {SORTS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
          </div>
          {loading ? <Spinner /> : error ? <ErrorState message={error} onRetry={reload} /> :
            !data?.items.length ? (
              <EmptyState title="Nothing found" text={mode === 'search' ? 'Try a different word, such as “shawl” or “silver”.' : 'Try adjusting your filters.'}
                action={<Link to="/shop" className="btn-primary">Browse all crafts</Link>} />
            ) : (
              <>
                <ProductGrid items={data.items} />
                <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onChange={(p) => { update({ page: String(p) }); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
              </>
            )}
        </section>
      </div>
    </div>
  )
}
