import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { safeLink, wrapIndex } from '@/lib/links'

export interface BannerItem {
  id: string
  title: string
  subtitle: string | null
  image_url: string | null
  link_url: string | null
  cta_label: string | null
}

const INTERVAL_MS = 6000

/** Rotating promotional banners (Daraz/Amazon-style hero). Pauses on hover or keyboard focus. */
export function BannerCarousel({ items }: { items: BannerItem[] }) {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const count = items.length
  const current = wrapIndex(index, count)

  useEffect(() => {
    if (count < 2 || paused) return
    const t = window.setInterval(() => setIndex((i) => wrapIndex(i + 1, count)), INTERVAL_MS)
    return () => window.clearInterval(t)
  }, [count, paused])

  if (!count) return null

  return (
    <section
      aria-label="Featured offers"
      className="relative overflow-hidden bg-burgundy-900 text-ivory-50"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className="relative h-[21rem] sm:h-[26rem] lg:h-[30rem]">
        {items.map((b, i) => {
          const link = safeLink(b.link_url)
          const cta = b.cta_label || 'Shop now'
          const active = i === current
          return (
            <div
              key={b.id}
              aria-hidden={!active}
              className={`absolute inset-0 transition-opacity duration-700 ${active ? 'opacity-100' : 'pointer-events-none opacity-0'}`}
            >
              {b.image_url && <img src={b.image_url} alt="" className="absolute inset-0 h-full w-full object-cover" loading={i === 0 ? 'eager' : 'lazy'} />}
              <div className="absolute inset-0 bg-gradient-to-r from-burgundy-900/90 via-burgundy-900/60 to-transparent" aria-hidden />
              <div className="container-page relative flex h-full items-center">
                <div className="max-w-xl animate-fade-up sm:pl-14">
                  <h2 className="!text-ivory-50 text-4xl sm:text-5xl">{b.title}</h2>
                  {b.subtitle && <p className="mt-4 text-base text-ivory-200 sm:text-lg">{b.subtitle}</p>}
                  {link && (
                    <div className="mt-7">
                      {link.external ? (
                        <a href={link.href} target="_blank" rel="noopener noreferrer" className="btn-gold" tabIndex={active ? 0 : -1}>{cta}</a>
                      ) : (
                        <Link to={link.href} className="btn-gold" tabIndex={active ? 0 : -1}>{cta}</Link>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {count > 1 && (
        <>
          <button
            type="button"
            aria-label="Previous offer"
            onClick={() => setIndex((i) => wrapIndex(i - 1, count))}
            className="absolute left-3 top-1/2 hidden -translate-y-1/2 rounded-full bg-white/15 p-2 hover:bg-white/30 sm:block"
          >
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M15 6l-6 6 6 6" /></svg>
          </button>
          <button
            type="button"
            aria-label="Next offer"
            onClick={() => setIndex((i) => wrapIndex(i + 1, count))}
            className="absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-full bg-white/15 p-2 hover:bg-white/30 sm:block"
          >
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden><path d="M9 6l6 6-6 6" /></svg>
          </button>
          <div className="absolute inset-x-0 bottom-4 flex justify-center gap-2">
            {items.map((b, i) => (
              <button
                key={b.id}
                type="button"
                aria-label={`Show offer ${i + 1} of ${count}`}
                aria-current={i === current}
                onClick={() => setIndex(i)}
                className={`h-2 rounded-full transition-all ${i === current ? 'w-8 bg-gold-400' : 'w-2 bg-white/50 hover:bg-white/80'}`}
              />
            ))}
          </div>
        </>
      )}
    </section>
  )
}
