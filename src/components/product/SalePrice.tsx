import { Price } from '@/components/ui'
import { effectiveUnitPrice, round2 } from '@/lib/pricing'

/** Shows the flash-sale price with the original struck through. Falls back to a plain price when no sale is running. */
export function SalePrice({ amount, salePercent, saleEndsAt, className = '' }: {
  amount: number; salePercent?: number | null; saleEndsAt?: string | null; className?: string
}) {
  const sale = effectiveUnitPrice(amount, salePercent, saleEndsAt)
  if (sale >= round2(amount)) return <Price amount={amount} className={className} />
  return (
    <span className="inline-flex flex-wrap items-baseline gap-2">
      <Price amount={sale} className={`${className} text-burgundy-700`} />
      <s className="text-xs text-earth-500"><Price amount={amount} /></s>
    </span>
  )
}

/** Small "Sale" badge for product images and cards. */
export function SaleBadge({ percent }: { percent: number }) {
  return <span className="absolute bottom-2 left-2 rounded-sm bg-burgundy-700 px-2 py-1 text-[11px] uppercase tracking-wider text-ivory-50">{percent}% off · Sale</span>
}
