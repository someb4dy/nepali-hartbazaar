export const formatMoney = (n: number | string | null | undefined, currency = 'USD'): string =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(Number(n ?? 0))

export const formatDate = (iso: string | null | undefined): string =>
  iso ? new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : '—'

export const formatDateTime = (iso: string | null | undefined): string =>
  iso ? new Date(iso).toLocaleString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'

const names = typeof Intl !== 'undefined' && 'DisplayNames' in Intl ? new Intl.DisplayNames(['en'], { type: 'region' }) : null
export function countryName(code: string): string {
  try { return names?.of(code.toUpperCase()) ?? code } catch { return code }
}

export const STATUS_LABEL: Record<string, string> = {
  pending_payment: 'Pending Payment', order_placed: 'Order Placed', processing: 'Processing', shipped: 'Shipped',
  out_for_delivery: 'Out for Delivery', delivered: 'Delivered', cancellation_requested: 'Cancellation Requested',
  canceled: 'Canceled', refund_pending: 'Refund Pending', partially_refunded: 'Partially Refunded', refunded: 'Refunded',
  exchange_requested: 'Exchange Requested', exchange_in_progress: 'Exchange in Progress', exchange_completed: 'Exchange Completed',
}
export const statusLabel = (s: string): string => STATUS_LABEL[s] ?? s
