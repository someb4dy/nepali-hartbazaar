import { Link } from 'react-router-dom'
import { fetchBanners, fetchCategories, fetchHomeReviews, fetchHomeSections } from '@/lib/api'
import { useAsync } from '@/lib/useAsync'
import { ErrorState, SectionHeading, Spinner, Stars } from '@/components/ui'
import { ProductGrid } from '@/components/product/ProductCard'
import { NewsletterForm } from '@/components/layout/Footer'
import { BannerCarousel, type BannerItem } from '@/components/home/BannerCarousel'
import { CategoryStrip } from '@/components/home/CategoryStrip'
import { RecentlyViewed } from '@/components/home/RecentlyViewed'
import type { Category } from '@/lib/types'

/** Shown only when no banners have been added in Admin -> Settings yet. */
function Hero() {
  return (
    <section className="relative overflow-hidden bg-burgundy-900 text-ivory-50">
      <div aria-hidden className="absolute inset-0 opacity-20" style={{ backgroundImage: 'radial-gradient(circle at 20% 20%, #d6b36a 0, transparent 40%), radial-gradient(circle at 85% 80%, #b5654a 0, transparent 45%)' }} />
      <div className="container-page relative grid items-center gap-10 py-20 lg:grid-cols-2 lg:py-28">
        <div className="animate-fade-up">
          <p className="eyebrow !text-gold-300">Handmade in the Himalayas</p>
          <h1 className="mt-4 text-5xl font-semibold leading-[1.05] !text-ivory-50 sm:text-6xl">Crafted in Nepal.<br />Cherished Worldwide.</h1>
          <p className="mt-6 max-w-lg text-lg text-ivory-200">Pashmina, silver, terracotta and carved wood, made slowly by artisan families and sent to your door with a story attached.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/shop" className="btn-gold">Shop the collection</Link>
            <Link to="/about" className="btn border border-ivory-200/40 text-ivory-50 hover:bg-white/10">Meet the artisans</Link>
          </div>
        </div>
        <div className="relative mx-auto grid w-full max-w-md grid-cols-2 gap-3" aria-hidden>
          <img src="/images/sample/himalayan-pashmina-shawl-burgundy-1.svg" alt="" className="rounded-sm shadow-card" />
          <img src="/images/sample/bhaktapur-terracotta-vase-terracotta-1.svg" alt="" className="mt-8 rounded-sm shadow-card" />
          <img src="/images/sample/silver-filigree-necklace-turquoise-1.svg" alt="" className="-mt-8 rounded-sm shadow-card" />
          <img src="/images/sample/singing-bowl-seven-metal-bronze-1.svg" alt="" className="rounded-sm shadow-card" />
        </div>
      </div>
    </section>
  )
}

function Collections({ categories, loading, error, reload }: { categories: Category[] | null; loading: boolean; error: string | null; reload: () => void }) {
  return (
    <section className="container-page pt-20">
      <SectionHeading eyebrow="Collections" title="Explore by craft" />
      {loading ? <Spinner /> : error ? <ErrorState message={error} onRetry={reload} /> : (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {(categories ?? []).map((c, i) => (
            <Link key={c.id} to={`/category/${c.slug}`} className={`group relative overflow-hidden rounded-sm bg-ivory-200 ${i === 0 ? 'col-span-2 row-span-2' : ''}`}>
              <div className={i === 0 ? 'aspect-square sm:aspect-[4/3] md:aspect-auto md:h-full md:min-h-[24rem]' : 'aspect-square'}>
                {c.image_url && <img src={c.image_url} alt="" loading="lazy" className="h-full w-full object-cover transition duration-700 group-hover:scale-105" />}
              </div>
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-earth-900/80 to-transparent p-4 pt-12">
                <h3 className="font-serif text-xl !text-ivory-50">{c.name}</h3>
                <span className="text-xs tracking-wider text-gold-300 opacity-0 transition group-hover:opacity-100">Discover →</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  )
}

function Rail({ eyebrow, title, items, to }: { eyebrow: string; title: string; items: Awaited<ReturnType<typeof fetchHomeSections>>['featured']; to: string }) {
  if (!items.length) return null
  return (
    <section className="container-page pt-24">
      <SectionHeading eyebrow={eyebrow} title={title} />
      <ProductGrid items={items} />
      <div className="mt-10 text-center"><Link to={to} className="btn-secondary">View all</Link></div>
    </section>
  )
}

function ArtisanStory() {
  return (
    <section className="mt-24 bg-ivory-200 py-20">
      <div className="container-page grid items-center gap-12 lg:grid-cols-2">
        <div className="grid grid-cols-2 gap-3" aria-hidden>
          <img src="/images/sample/cat-pottery-ceramics.svg" alt="" className="rounded-sm" />
          <img src="/images/sample/cat-wood-carvings.svg" alt="" className="mt-10 rounded-sm" />
        </div>
        <div>
          <p className="eyebrow">Our artisans</p>
          <h2 className="mt-3 text-4xl">Every piece carries the hands that made it</h2>
          <div className="mt-4 h-px w-24 bg-gold-400" />
          <p className="mt-6 text-earth-700">From the potters' square of Bhaktapur to the weaving villages of Palpa, we work directly with family workshops whose techniques have been passed down for generations. Fair, upfront pricing means makers are paid for the time that real craft takes.</p>
          <ul className="mt-6 space-y-3 text-sm text-earth-700">
            <li className="flex gap-3"><span className="text-gold-500">✦</span> Made by hand, never mass-produced</li>
            <li className="flex gap-3"><span className="text-gold-500">✦</span> Direct relationships with workshops</li>
            <li className="flex gap-3"><span className="text-gold-500">✦</span> Tracked, insured worldwide delivery</li>
          </ul>
          <Link to="/about" className="btn-primary mt-8">Read our story</Link>
        </div>
      </div>
    </section>
  )
}

function Reviews() {
  const { data } = useAsync(fetchHomeReviews, [])
  if (!data?.length) return null
  const anySample = data.some((r) => r.is_sample)
  return (
    <section className="container-page pt-24">
      <SectionHeading eyebrow="Kind words" title="Loved around the world" />
      <div className="grid gap-6 md:grid-cols-3">
        {data.map((r) => (
          <figure key={r.id} className="card p-6">
            <Stars value={r.rating} />
            <blockquote className="mt-3 font-serif text-xl leading-snug text-earth-900">“{r.title ?? r.body.slice(0, 60)}”</blockquote>
            <p className="mt-2 text-sm text-earth-700">{r.body}</p>
            <figcaption className="mt-4 text-xs text-earth-500">{r.author_name} · {r.product_name}{r.verified_purchase ? ' · Verified buyer' : ''}</figcaption>
          </figure>
        ))}
      </div>
      {anySample && <p className="mt-4 text-center text-xs text-earth-500">Sample reviews shown for demonstration.</p>}
    </section>
  )
}

export default function Home() {
  const sections = useAsync(fetchHomeSections, [])
  const cats = useAsync(fetchCategories, [])
  const banners = useAsync(fetchBanners, [])
  const data = sections.data
  const anySample = [...(data?.featured ?? []), ...(data?.best ?? []), ...(data?.newest ?? [])].some((p) => p.is_sample)
  const bannerItems: BannerItem[] = banners.data ?? []
  return (
    <>
      {bannerItems.length > 0 ? <BannerCarousel items={bannerItems} /> : <Hero />}
      <CategoryStrip categories={cats.data ?? []} />
      {sections.loading ? <Spinner /> : sections.error ? <div className="container-page pt-16"><ErrorState message={sections.error} onRetry={sections.reload} /></div> : data && (
        <>
          <Rail eyebrow="Curated" title="Featured pieces" items={data.featured} to="/shop?sort=featured" />
          <Rail eyebrow="Most loved" title="Best sellers" items={data.best} to="/shop?sort=best_selling" />
          <Rail eyebrow="Just in" title="New arrivals" items={data.newest} to="/shop?sort=newest" />
          {anySample && <p className="container-page mt-8 text-center text-xs text-earth-500">Products labelled “Sample” are demo items with placeholder images, not real inventory.</p>}
        </>
      )}
      <RecentlyViewed />
      <Collections categories={cats.data} loading={cats.loading} error={cats.error} reload={cats.reload} />
      <ArtisanStory />
      <Reviews />
      <section className="container-page pt-24">
        <div className="mx-auto max-w-xl rounded-sm bg-burgundy-900 p-8 text-center text-ivory-100 sm:p-12">
          <h2 className="!text-ivory-50 text-3xl">Join the Hartbazaar circle</h2>
          <p className="mb-6 mt-3 text-sm text-ivory-200">Stories from the workshops and first access to new collections.</p>
          <NewsletterForm dark />
        </div>
      </section>
    </>
  )
}
