import { Link } from 'react-router-dom'
import type { Category } from '@/lib/types'

/** Round category tiles in one scrolling row, like the category bar on large marketplaces. */
export function CategoryStrip({ categories }: { categories: Category[] }) {
  if (!categories.length) return null
  return (
    <nav aria-label="Shop by category" className="container-page pt-8">
      <ul className="flex snap-x gap-5 overflow-x-auto pb-2 sm:justify-center sm:gap-8">
        {categories.map((c) => (
          <li key={c.id} className="shrink-0 snap-start">
            <Link to={`/category/${c.slug}`} className="group flex w-20 flex-col items-center gap-2 text-center sm:w-24">
              <span className="h-16 w-16 overflow-hidden rounded-full bg-ivory-200 ring-1 ring-earth-100 transition group-hover:ring-2 group-hover:ring-burgundy-600 sm:h-20 sm:w-20">
                {c.image_url ? (
                  <img src={c.image_url} alt="" loading="lazy" className="h-full w-full object-cover transition duration-500 group-hover:scale-110" />
                ) : (
                  <span className="flex h-full w-full items-center justify-center font-serif text-xl text-burgundy-700">{c.name.charAt(0)}</span>
                )}
              </span>
              <span className="text-xs leading-tight text-earth-900 group-hover:text-burgundy-700 sm:text-sm">{c.name}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
