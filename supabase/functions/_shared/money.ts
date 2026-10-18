export const round2 = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100
export const toNpr = (usd: number, usdToNpr: number): number => round2(usd * usdToNpr)
/** Fixed 2-decimal string used for amounts sent to providers (and signed, for eSewa). */
export const fixed2 = (n: number): string => round2(n).toFixed(2)
export const toPaisa = (npr: number): number => Math.round(round2(npr) * 100)
export const usd = (n: number): string => `$${round2(n).toFixed(2)}`
